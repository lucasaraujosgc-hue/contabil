// Cobrança automática de documentos do cliente (extrato, notas...).
//
// Fluxo:
//  1. No dia configurado (ex.: dia 1) cria uma cobrança por empresa para a
//     competência anterior, com prazo (ex.: dia 10).
//  2. A cada 5 min, no horário comercial, manda o lembrete do "estágio" do dia
//     (ex.: 5 e 2 dias antes e no vencimento) por WhatsApp e/ou e-mail.
//     No máximo 1 mensagem por empresa por dia; se a cobrança nasceu atrasada,
//     manda só o estágio mais recente (não dispara os anteriores de uma vez).
//  3. Para quando o cliente manda arquivo pelo WhatsApp (opcional) ou quando
//     alguém marca "Recebido".
import crypto from 'crypto';
import { log } from '../logger.js';
import { tenant } from '../config.js';
import { getDb } from '../db/index.js';
import { getConfig, setConfig } from './appConfig.js';
import { findCompanyByChat, companyChatId } from './companyMatch.js';
import { getWaClientWrapper, safeSendMessage, upsertContactCache, isClientHealthy } from './whatsappService.js';
import { emailTransporter, saveToImapSentFolder, buildEmailHtml, resolveFromAddress } from './emailService.js';
import { wasRecentlySent, markSent } from './sendLock.js';
import { broadcastWaEvent, inboundHooks } from '../state/waState.js';

export const DEFAULT_DOC_CONFIG = {
    enabled: false,
    items: ['Extrato bancário (PDF ou OFX) de todas as contas', 'Notas fiscais de entrada e saída'],
    dueDay: 10,            // prazo: dia do mês seguinte à competência
    generateDay: 1,        // dia em que as cobranças do mês anterior são criadas
    stages: [-5, -2, 0],   // dias em relação ao prazo (negativo = antes)
    sendHour: '09:00',
    businessDaysOnly: true,
    channels: { whatsapp: true, email: true },
    categories: [],        // ids das "Tags Empresas"; vazio = todas as empresas
    autoStopOnFile: true,
    templates: {
        first: '{saudacao}, {apelido}! Tudo bem?\n\nPara fecharmos a competência *{competencia}*, precisamos de:\n{itens}\n\nO prazo é *{vencimento}*. Pode enviar por aqui mesmo. Obrigado!',
        reminder: '{saudacao}, {apelido}! Passando para lembrar dos documentos da competência *{competencia}*:\n{itens}\n\nO prazo é *{vencimento}* (faltam {dias} dias).',
        today: '{saudacao}, {apelido}! O prazo para envio dos documentos da competência *{competencia}* é *hoje*:\n{itens}\n\nSe já enviou por outro canal, pode desconsiderar.',
        late: '{saudacao}, {apelido}! Ainda não recebemos os documentos da competência *{competencia}* (o prazo era {vencimento}):\n{itens}\n\nSem eles não conseguimos concluir o fechamento.',
        emailSubject: 'Documentos da competência {competencia} — {empresa}',
    },
};

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MAX_PER_TICK = 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a));
const parseJson = (s, fb) => { try { const v = JSON.parse(s); return v ?? fb; } catch { return fb; } };

// ── datas no horário de Brasília (getUTC* devolve a hora local de BR) ────────
export const brNow = () => new Date(Date.now() - 3 * 3600e3);
const ymd = (d) => d.toISOString().slice(0, 10);
const ymdBR = (ts) => (ts ? ymd(new Date(new Date(ts).getTime() - 3 * 3600e3)) : null);
export const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
export const diffDays = (a, b) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400e3);
const fmtBR = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');

export const prevCompetence = (now = brNow()) => {
    const m = now.getUTCMonth() + 1, y = now.getUTCFullYear();
    return m === 1 ? `12/${y - 1}` : `${String(m - 1).padStart(2, '0')}/${y}`;
};

export const isValidCompetence = (c) => /^(0[1-9]|1[0-2])\/\d{4}$/.test(String(c || ''));

/** Prazo da competência: dia `dueDay` do mês seguinte (fim de semana → segunda). */
export const dueDateFor = (competence, cfg) => {
    const [mm, yyyy] = competence.split('/').map(Number);
    const y = mm === 12 ? yyyy + 1 : yyyy;
    const m = mm === 12 ? 1 : mm + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let s = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(Math.max(1, cfg.dueDay || 10), last)).padStart(2, '0')}`;
    if (cfg.businessDaysOnly) {
        const dow = new Date(`${s}T12:00:00Z`).getUTCDay();
        if (dow === 6) s = addDays(s, 2); else if (dow === 0) s = addDays(s, 1);
    }
    return s;
};

// ── config ───────────────────────────────────────────────────────────────────
export async function getDocConfig(db) {
    const saved = await getConfig(db, 'doc_requests', {});
    return {
        ...DEFAULT_DOC_CONFIG,
        ...saved,
        channels: { ...DEFAULT_DOC_CONFIG.channels, ...(saved?.channels || {}) },
        templates: { ...DEFAULT_DOC_CONFIG.templates, ...(saved?.templates || {}) },
    };
}

export function sanitizeDocConfig(input) {
    const c = input || {};
    const int = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    const stages = [...new Set((Array.isArray(c.stages) ? c.stages : DEFAULT_DOC_CONFIG.stages).map((s) => int(s, -20, 30, null)).filter((s) => s !== null))].sort((a, b) => a - b);
    const tpl = { ...DEFAULT_DOC_CONFIG.templates };
    for (const k of Object.keys(tpl)) if (typeof c.templates?.[k] === 'string' && c.templates[k].trim()) tpl[k] = c.templates[k].slice(0, 3000);
    return {
        enabled: !!c.enabled,
        items: (Array.isArray(c.items) ? c.items : DEFAULT_DOC_CONFIG.items).map((s) => String(s).trim()).filter(Boolean).slice(0, 20),
        dueDay: int(c.dueDay, 1, 28, 10),
        generateDay: int(c.generateDay, 1, 28, 1),
        stages: stages.length ? stages : DEFAULT_DOC_CONFIG.stages,
        sendHour: /^\d{2}:\d{2}$/.test(c.sendHour || '') ? c.sendHour : '09:00',
        businessDaysOnly: c.businessDaysOnly !== false,
        channels: { whatsapp: c.channels?.whatsapp !== false, email: c.channels?.email !== false },
        categories: Array.isArray(c.categories) ? c.categories.map(String) : [],
        autoStopOnFile: c.autoStopOnFile !== false,
        templates: tpl,
    };
}

// ── mensagens ────────────────────────────────────────────────────────────────
const stageLabel = (s) => (s === 0 ? 'no prazo' : s < 0 ? `${-s} dia(s) antes` : `${s} dia(s) após o prazo`);

export function renderTemplate(tpl, { company, request, today = ymd(brNow()) }) {
    const h = brNow().getUTCHours();
    const [mm] = String(request.competence).split('/');
    const items = parseJson(request.items, []);
    const vars = {
        saudacao: h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite',
        apelido: company.nickname || company.name || '',
        empresa: company.name || '',
        cnpj: company.docNumber || '',
        competencia: request.competence,
        mes: MONTHS[Number(mm) - 1] || '',
        vencimento: fmtBR(request.due_date),
        dias: String(Math.max(0, diffDays(request.due_date, today))),
        itens: items.map((i) => `• ${i}`).join('\n'),
    };
    return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

const templateKind = (request, stage) =>
    stage > 0 ? 'late' : stage === 0 ? 'today' : (request.last_sent_at ? 'reminder' : 'first');

async function logEvent(db, requestId, kind, detail, agentName = null) {
    try {
        await db.prepare('INSERT INTO doc_request_events (request_id, kind, detail, agent_name) VALUES (?, ?, ?, ?)').run(requestId, kind, detail, agentName);
    } catch (e) { log('[Cobrança] falha ao registrar evento', e); }
}

const notifyChanged = (payload) => { try { broadcastWaEvent(tenant(), 'doc_request_update', payload); } catch (e) { /* sem SSE */ } };

const serializeId = (v) => (typeof v === 'string' ? v : v?._serialized || null);

/**
 * Envia a mensagem de cobrança. stage = dia relativo ao prazo (null = envio manual).
 * Devolve { sent: [...canais], errors: [...] } ou 'defer' (esperar o WhatsApp voltar).
 */
export async function sendDocRequest(db, cfg, r, stage, { force = false } = {}) {
    const company = { name: r.company_name, nickname: r.nickname, email: r.email, whatsapp: r.whatsapp, docNumber: r.docNumber };
    const today = ymd(brNow());
    const effStage = stage ?? Math.min(diffDays(today, r.due_date), 1) ;
    const kind = templateKind(r, effStage);
    const text = renderTemplate(cfg.templates[kind], { company, request: r, today });
    const wantWa = cfg.channels.whatsapp && !!companyChatId(company);
    const wantEmail = cfg.channels.email && !!(company.email || '').trim();
    const sent = [], errors = [];

    if (!wantWa && !wantEmail) {
        errors.push('empresa sem WhatsApp/e-mail cadastrado para os canais ligados');
    }

    const wrapper = getWaClientWrapper(tenant());
    const waReady = !!wrapper && wrapper.status === 'connected' && isClientHealthy(wrapper.client);
    const hhmm = brNow().toISOString().slice(11, 16);
    if (wantWa && !waReady && !force && hhmm < '16:00') return 'defer';

    let chatIds = parseJson(r.chat_ids, []);
    if (wantWa) {
        if (!waReady) errors.push('WhatsApp desconectado');
        else {
            const chatId = companyChatId(company);
            const key = `${chatId}|cobranca|${crypto.createHash('sha1').update(text).digest('hex')}`;
            if (wasRecentlySent(key)) { sent.push('WhatsApp'); }
            else {
                try {
                    const msg = await safeSendMessage(wrapper.client, chatId, text);
                    markSent(key);
                    sent.push('WhatsApp');
                    // guarda o chat real (pode ser @lid) para reconhecer a resposta do cliente
                    const real = [chatId, serializeId(msg?.to), serializeId(msg?.id?.remote)].filter(Boolean);
                    chatIds = [...new Set([...chatIds, ...real])];
                    for (const id of real) {
                        if (id.endsWith('@lid')) await upsertContactCache(db, id, company.name, chatId.split('@')[0]);
                    }
                } catch (e) { errors.push(`WhatsApp: ${String(e?.message || e).split('\n')[0]}`); }
            }
        }
    }

    if (wantEmail) {
        try {
            const settingsRow = await db.prepare('SELECT settings FROM user_settings WHERE id = 1').get();
            const settings = settingsRow ? parseJson(settingsRow.settings, {}) : {};
            const list = company.email.split(/[,;]/).map((e) => e.trim()).filter(Boolean);
            const mail = {
                from: resolveFromAddress(null),
                to: list[0],
                cc: list.slice(1).join(', '),
                subject: renderTemplate(cfg.templates.emailSubject, { company, request: r, today }),
                html: buildEmailHtml(text, [], settings?.emailSignature),
            };
            await emailTransporter.sendMail(mail);
            sent.push('e-mail');
            saveToImapSentFolder(mail).catch(() => {});
        } catch (e) { errors.push(`e-mail: ${String(e?.message || e).split('\n')[0]}`); }
    }

    await db.prepare(
        `UPDATE doc_requests SET last_sent_at = CASE WHEN ? THEN now() ELSE last_sent_at END,
                                 last_error = ?, chat_ids = ? WHERE id = ?`
    ).run(sent.length > 0, errors.join(' | ') || null, JSON.stringify(chatIds), r.id);
    const label = stage === null ? 'envio manual' : stageLabel(stage);
    if (sent.length) await logEvent(db, r.id, 'sent', `${label} — ${sent.join(' e ')}`);
    if (errors.length) await logEvent(db, r.id, 'failed', `${label} — ${errors.join(' | ')}`);
    return { sent, errors };
}

// ── geração ──────────────────────────────────────────────────────────────────
export async function eligibleCompanies(db, cfg, companyIds = null) {
    let rows;
    if (companyIds?.length) {
        const ids = companyIds.map(Number).filter(Boolean);
        rows = ids.length ? await db.prepare(`SELECT * FROM companies WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
    } else {
        rows = await db.prepare('SELECT * FROM companies ORDER BY name ASC').all();
        if (cfg.categories.length) {
            rows = rows.filter((c) => parseJson(c.categories, []).some((cat) => cfg.categories.includes(String(cat))));
        }
    }
    const reachable = (c) => (cfg.channels.whatsapp && companyChatId(c)) || (cfg.channels.email && (c.email || '').trim());
    return { all: rows, reachable: rows.filter(reachable), unreachable: rows.filter((c) => !reachable(c)) };
}

export async function generateDocRequests(db, cfg, { competence, companyIds = null, items = null, dueDate = null, agent = null, dryRun = false } = {}) {
    const comp = competence || prevCompetence();
    if (!isValidCompetence(comp)) throw new Error('Competência inválida (use MM/AAAA).');
    const due = dueDate || dueDateFor(comp, cfg);
    const { reachable, unreachable } = await eligibleCompanies(db, cfg, companyIds);
    if (dryRun) return { competence: comp, dueDate: due, eligible: reachable.length, unreachable: unreachable.map((c) => c.name) };
    let created = 0;
    const itemList = JSON.stringify(items?.length ? items : cfg.items);
    for (const c of reachable) {
        // checa antes: alguns drivers devolvem o id mesmo quando o ON CONFLICT ignora
        const exists = await db.prepare('SELECT id FROM doc_requests WHERE company_id = ? AND competence = ?').get(c.id, comp);
        if (exists) continue;
        const row = await db.prepare(
            `INSERT INTO doc_requests (company_id, competence, items, due_date, created_by)
             VALUES (?, ?, ?, ?, ?) ON CONFLICT (company_id, competence) DO NOTHING RETURNING id`
        ).get(c.id, comp, itemList, due, agent?.id ?? null);
        if (row?.id) { created++; await logEvent(db, row.id, 'created', `prazo ${fmtBR(due)}`, agent?.name || 'automático'); }
    }
    log(`[Cobrança] ${comp}: ${created} cobrança(s) criada(s) (${reachable.length} empresas elegíveis, ${unreachable.length} sem contato).`);
    notifyChanged({ competence: comp, created });
    return { competence: comp, dueDate: due, created, eligible: reachable.length, unreachable: unreachable.map((c) => c.name) };
}

async function maybeGenerate(db, cfg, now) {
    const comp = prevCompetence(now);
    if (now.getUTCDate() < cfg.generateDay) return;
    if ((await getConfig(db, 'doc_requests_generated', null)) === comp) return;
    await setConfig(db, 'doc_requests_generated', comp);
    // ligou a automação depois do prazo do mês: não sai cobrando "atrasado" de todo mundo
    if (ymd(now) >= dueDateFor(comp, cfg)) {
        log(`[Cobrança] ${comp}: prazo já passou — geração automática pulada (use "Gerar cobranças" na tela).`);
        return;
    }
    await generateDocRequests(db, cfg, { competence: comp });
}

// ── ciclo (cron) ─────────────────────────────────────────────────────────────
const SELECT_FULL = `SELECT r.*, c.name AS company_name, c.nickname, c.email, c.whatsapp, c.docNumber
                       FROM doc_requests r JOIN companies c ON c.id = r.company_id`;

let running = false;
export async function tickDocRequests() {
    if (running) return;
    running = true;
    try {
        const db = getDb();
        const cfg = await getDocConfig(db);
        if (!cfg.enabled) return;
        const now = brNow();
        const today = ymd(now);
        const hhmm = now.toISOString().slice(11, 16);
        if (hhmm < cfg.sendHour || hhmm >= '19:00') return;
        const dow = now.getUTCDay();
        if (cfg.businessDaysOnly && (dow === 0 || dow === 6)) return;

        await maybeGenerate(db, cfg, now);

        const pending = await db.prepare(`${SELECT_FULL} WHERE r.status = 'pending' ORDER BY r.due_date ASC, r.id ASC`).all();
        let count = 0;
        for (const r of pending) {
            if (count >= MAX_PER_TICK) break;
            const handled = parseJson(r.stages_sent, []);
            const applicable = cfg.stages.filter((s) => addDays(r.due_date, s) <= today);
            if (!applicable.length) continue;
            const latest = Math.max(...applicable);
            if (handled.includes(latest)) continue;
            if (ymdBR(r.last_sent_at) === today) continue; // no máximo 1 por dia

            const res = await sendDocRequest(db, cfg, r, latest);
            if (res === 'defer') continue;
            const newHandled = [...new Set([...handled, ...applicable])].sort((a, b) => a - b);
            await db.prepare('UPDATE doc_requests SET stages_sent = ? WHERE id = ?').run(JSON.stringify(newHandled), r.id);
            count++;
            notifyChanged({ id: r.id, competence: r.competence });
            if (res.sent.includes('WhatsApp')) await sleep(rand(8000, 20000)); // espaça envios (evita bloqueio)
        }
        if (count) log(`[Cobrança] ${count} lembrete(s) enviado(s).`);
    } catch (e) {
        log('[Cobrança] erro no ciclo', e);
    } finally {
        running = false;
    }
}

// ── cliente mandou arquivo pelo WhatsApp → encerra a cobrança ────────────────
const FILE_TYPES = new Set(['document', 'image']);

export async function onInboundForDocRequests(username, msg, chatId) {
    if (!msg?.hasMedia || !FILE_TYPES.has(msg.type)) return;
    const db = getDb();
    const cfg = await getDocConfig(db);
    if (!cfg.autoStopOnFile) return;
    const pending = await db.prepare(`${SELECT_FULL} WHERE r.status = 'pending' ORDER BY r.due_date DESC`).all();
    if (!pending.length) return;
    let match = pending.find((r) => parseJson(r.chat_ids, []).includes(chatId));
    if (!match) {
        const company = await findCompanyByChat(db, chatId);
        if (company) match = pending.find((r) => r.company_id === company.id);
    }
    if (!match) return;
    const what = msg.type === 'image' ? 'uma imagem' : 'um documento';
    const note = `Cliente enviou ${what} pelo WhatsApp — confira se está completo.`;
    await db.prepare(`UPDATE doc_requests SET status = 'received', received_at = now(), received_via = 'whatsapp', received_note = ? WHERE id = ? AND status = 'pending'`).run(note, match.id);
    await logEvent(db, match.id, 'received', note);
    log(`[Cobrança] ${match.company_name} ${match.competence}: arquivo recebido pelo WhatsApp — cobrança encerrada.`);
    broadcastWaEvent(username, 'doc_request_update', {
        id: match.id, status: 'received', via: 'whatsapp', competence: match.competence,
        companyName: match.nickname || match.company_name, chatId,
    });
}

inboundHooks.push((username, msg, chatId) => {
    onInboundForDocRequests(username, msg, chatId).catch((e) => log('[Cobrança] falha ao tratar arquivo recebido', e));
});

export function startDocRequestsCron() {
    setTimeout(() => tickDocRequests(), 90_000);
    setInterval(() => tickDocRequests(), 5 * 60_000);
}

export { SELECT_FULL, logEvent as logDocRequestEvent, ymd as ymdDate };

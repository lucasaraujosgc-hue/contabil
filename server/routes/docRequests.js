// Cobrança de documentos — tela "Cobranças".
//  - ver: permissão documents.view
//  - marcar recebido / reabrir / cobrar agora / cancelar / criar avulsa: documents.edit
//  - configurar automação e gerar em lote: administrador
import express from 'express';
import { getDb } from '../db/index.js';
import { requireAdmin, requirePermission } from '../middleware/auth.js';
import { getConfig, setConfig } from '../services/appConfig.js';
import {
    getDocConfig, sanitizeDocConfig, generateDocRequests, sendDocRequest, prevCompetence, dueDateFor,
    isValidCompetence, renderTemplate, SELECT_FULL, logDocRequestEvent, brNow, ymdDate, DEFAULT_DOC_CONFIG,
} from '../services/docRequests.js';
import { broadcastWaEvent } from '../state/waState.js';
import { tenant } from '../config.js';

const router = express.Router();
const parseJson = (s, fb) => { try { return JSON.parse(s) ?? fb; } catch { return fb; } };
const changed = (payload) => { try { broadcastWaEvent(tenant(), 'doc_request_update', payload); } catch (e) { /* */ } };

const toDto = (r) => ({
    id: r.id,
    companyId: r.company_id,
    companyName: r.company_name,
    nickname: r.nickname || '',
    email: r.email || '',
    whatsapp: r.whatsapp || '',
    competence: r.competence,
    items: parseJson(r.items, []),
    dueDate: r.due_date,
    status: r.status,
    stagesSent: parseJson(r.stages_sent, []),
    lastSentAt: r.last_sent_at,
    lastError: r.last_error,
    chatIds: parseJson(r.chat_ids, []),
    receivedAt: r.received_at,
    receivedVia: r.received_via,
    receivedNote: r.received_note,
    createdAt: r.created_at,
});

const getOne = async (db, id) => db.prepare(`${SELECT_FULL} WHERE r.id = ?`).get(Number(id));

router.get('/doc-requests', requirePermission('documents', 'view'), async (req, res) => {
    try {
        const db = getDb();
        const competence = isValidCompetence(req.query.competence) ? req.query.competence : prevCompetence();
        const rows = await db.prepare(`${SELECT_FULL} WHERE r.competence = ? ORDER BY c.name ASC`).all(competence);
        const cfg = await getDocConfig(db);
        res.json({
            competence,
            today: ymdDate(brNow()),
            dueDate: dueDateFor(competence, cfg),
            requests: rows.map(toDto),
            automation: { enabled: cfg.enabled, sendHour: cfg.sendHour, stages: cfg.stages, generateDay: cfg.generateDay },
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/doc-requests/config', requirePermission('documents', 'view'), async (req, res) => {
    try { res.json({ config: await getDocConfig(getDb()), defaults: DEFAULT_DOC_CONFIG }); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/doc-requests/config', requireAdmin, async (req, res) => {
    try {
        const db = getDb();
        const before = await getDocConfig(db);
        const cfg = sanitizeDocConfig(req.body || {});
        await setConfig(db, 'doc_requests', cfg);
        // ligou agora: a geração automática deste mês ainda pode acontecer
        if (cfg.enabled && !before.enabled) {
            const gen = await getConfig(db, 'doc_requests_generated', null);
            if (gen === prevCompetence()) await setConfig(db, 'doc_requests_generated', null);
        }
        res.json({ config: cfg });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// prévia de uma mensagem com a config enviada (sem salvar)
router.post('/doc-requests/preview', requirePermission('documents', 'view'), async (req, res) => {
    try {
        const cfg = sanitizeDocConfig({ ...(await getDocConfig(getDb())), ...(req.body?.config || {}) });
        const comp = prevCompetence();
        const due = dueDateFor(comp, cfg);
        const request = { competence: comp, due_date: due, items: JSON.stringify(cfg.items) };
        const company = { name: 'Padaria Sol Nascente LTDA', nickname: 'Padaria Sol', docNumber: '12.345.678/0001-90' };
        const out = {};
        for (const k of ['first', 'reminder', 'today', 'late', 'emailSubject']) {
            out[k] = renderTemplate(cfg.templates[k], { company, request, today: ymdDate(brNow()) });
        }
        res.json({ competence: comp, dueDate: due, messages: out });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// gera cobranças da competência (todas as empresas elegíveis ou as escolhidas)
router.post('/doc-requests/generate', requireAdmin, async (req, res) => {
    try {
        const db = getDb();
        const cfg = await getDocConfig(db);
        const { competence, companyIds, dryRun } = req.body || {};
        const out = await generateDocRequests(db, cfg, { competence, companyIds, agent: req.agent, dryRun: !!dryRun });
        res.json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
});

// cobrança avulsa para uma empresa
router.post('/doc-requests', requirePermission('documents', 'edit'), async (req, res) => {
    try {
        const db = getDb();
        const cfg = await getDocConfig(db);
        const { companyId, competence, items, dueDate } = req.body || {};
        if (!companyId) return res.status(400).json({ error: 'Escolha a empresa.' });
        if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return res.status(400).json({ error: 'Prazo inválido.' });
        const out = await generateDocRequests(db, cfg, {
            competence: competence || prevCompetence(), companyIds: [companyId],
            items: Array.isArray(items) ? items.map(String).filter(Boolean) : null, dueDate: dueDate || null, agent: req.agent,
        });
        if (!out.created) return res.status(409).json({ error: out.eligible ? 'Já existe cobrança dessa empresa nessa competência.' : 'A empresa não tem WhatsApp nem e-mail cadastrado.' });
        res.json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
});

router.get('/doc-requests/:id/events', requirePermission('documents', 'view'), async (req, res) => {
    try {
        const rows = await getDb().prepare('SELECT id, kind, detail, agent_name, created_at FROM doc_request_events WHERE request_id = ? ORDER BY created_at DESC, id DESC').all(Number(req.params.id));
        res.json(rows.map((r) => ({ id: r.id, kind: r.kind, detail: r.detail, agentName: r.agent_name, createdAt: r.created_at })));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

const setStatus = (status, kind, label) => async (req, res) => {
    try {
        const db = getDb();
        const r = await getOne(db, req.params.id);
        if (!r) return res.status(404).json({ error: 'Cobrança não encontrada.' });
        const note = String(req.body?.note || '').slice(0, 500) || null;
        if (status === 'received') {
            await db.prepare(`UPDATE doc_requests SET status = 'received', received_at = now(), received_via = 'manual', received_note = ? WHERE id = ?`).run(note, r.id);
        } else if (status === 'pending') {
            await db.prepare(`UPDATE doc_requests SET status = 'pending', received_at = NULL, received_via = NULL, received_note = NULL WHERE id = ?`).run(r.id);
        } else {
            await db.prepare(`UPDATE doc_requests SET status = ? WHERE id = ?`).run(status, r.id);
        }
        await logDocRequestEvent(db, r.id, kind, note ? `${label}: ${note}` : label, req.agent?.name || null);
        changed({ id: r.id, competence: r.competence });
        res.json(toDto(await getOne(db, r.id)));
    } catch (e) { res.status(500).json({ error: e.message }); }
};

router.post('/doc-requests/:id/received', requirePermission('documents', 'edit'), setStatus('received', 'received', 'marcado como recebido'));
router.post('/doc-requests/:id/reopen', requirePermission('documents', 'edit'), setStatus('pending', 'reopened', 'reaberta'));
router.post('/doc-requests/:id/cancel', requirePermission('documents', 'edit'), setStatus('cancelled', 'cancelled', 'cancelada'));

router.post('/doc-requests/:id/send-now', requirePermission('documents', 'edit'), async (req, res) => {
    try {
        const db = getDb();
        const r = await getOne(db, req.params.id);
        if (!r) return res.status(404).json({ error: 'Cobrança não encontrada.' });
        if (r.status !== 'pending') return res.status(400).json({ error: 'A cobrança não está pendente.' });
        const out = await sendDocRequest(db, await getDocConfig(db), r, null, { force: true });
        changed({ id: r.id, competence: r.competence });
        if (!out.sent.length) return res.status(502).json({ error: out.errors.join(' | ') || 'Nada foi enviado.' });
        res.json({ ...out, request: toDto(await getOne(db, r.id)) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;

// Respostas prontas do chat: digite "/atalho" no campo de mensagem do Kanban.
//  - do escritório (owner_id null): todos usam; só administrador cria/edita
//  - pessoais: cada colaborador cria as suas
// As variáveis ({primeiro_nome}, {competencia}...) são trocadas no navegador;
// GET /quick-replies/context devolve a empresa ligada à conversa (pelo número).
import express from 'express';
import { getDb } from '../db/index.js';
import { log } from '../logger.js';
import { getConfig, setConfig } from '../services/appConfig.js';
import { findCompanyByChat } from '../services/companyMatch.js';

const router = express.Router();

const DEFAULTS = [
    ['ola', 'Saudação', '{saudacao}, {primeiro_nome}! Tudo bem? Como posso ajudar?'],
    ['aguarde', 'Só um instante', 'Só um instante, {primeiro_nome}, já verifico para você.'],
    ['recebido', 'Recebido', 'Recebido, {primeiro_nome}! Obrigado. Vamos analisar e retornamos em breve.'],
    ['das', 'Envio do DAS', '{saudacao}, {primeiro_nome}! Segue a guia do DAS da competência {competencia}. Qualquer dúvida estou à disposição.'],
    ['extrato', 'Pedir extrato', '{saudacao}, {primeiro_nome}! Para fecharmos a competência {competencia}, pode nos enviar o extrato bancário (PDF ou OFX) de todas as contas da empresa?'],
    ['notas', 'Pedir notas fiscais', '{saudacao}, {primeiro_nome}! Pode nos enviar as notas fiscais de entrada e saída de {mes}? Assim conseguimos fechar a competência {competencia}.'],
    ['obrigado', 'Encerramento', 'Por nada, {primeiro_nome}! Qualquer coisa é só chamar. Tenha um ótimo dia!'],
];

// cria os modelos iniciais uma única vez (se apagar, não voltam)
export async function seedQuickReplies(db) {
    try {
        if (await getConfig(db, 'quick_replies_seeded', false)) return;
        const row = await db.prepare('SELECT COUNT(*) AS n FROM quick_replies').get();
        if (Number(row?.n || 0) === 0) {
            for (const [shortcut, title, body] of DEFAULTS) {
                await db.prepare('INSERT INTO quick_replies (shortcut, title, body, owner_id) VALUES (?, ?, ?, NULL)').run(shortcut, title, body);
            }
            log(`[QuickReplies] ${DEFAULTS.length} respostas prontas iniciais criadas.`);
        }
        await setConfig(db, 'quick_replies_seeded', true);
    } catch (e) { log('[QuickReplies] falha ao criar modelos iniciais', e); }
}

const toDto = (r, me) => ({
    id: r.id,
    shortcut: r.shortcut,
    title: r.title || '',
    body: r.body,
    shared: r.owner_id == null,
    mine: r.owner_id === me?.id,
    uses: r.uses || 0,
});

const normShortcut = (s) => String(s || '')
    .trim().replace(/^\/+/, '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '-');

const isAdmin = (agent) => agent?.role === 'admin';

const canEdit = (row, agent) => (row.owner_id == null ? isAdmin(agent) : row.owner_id === agent?.id);

const visible = async (db, agent) =>
    db.prepare('SELECT * FROM quick_replies WHERE owner_id IS NULL OR owner_id = ? ORDER BY uses DESC, shortcut ASC').all(agent?.id ?? -1);

router.get('/quick-replies', async (req, res) => {
    try {
        res.json((await visible(getDb(), req.agent)).map((r) => toDto(r, req.agent)));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// empresa ligada à conversa (pelo número) — para as variáveis {empresa}, {apelido}, {cnpj}
router.get('/quick-replies/context', async (req, res) => {
    try {
        const chatId = String(req.query.chatId || '');
        const c = chatId ? await findCompanyByChat(getDb(), chatId) : null;
        res.json({ company: c ? { id: c.id, name: c.name, nickname: c.nickname || '', docNumber: c.docNumber || '' } : null });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

const validate = async (db, agent, body, ignoreId = null) => {
    const shortcut = normShortcut(body.shortcut);
    const text = String(body.body || '').trim();
    if (!/^[a-z0-9_-]{1,30}$/.test(shortcut)) return { error: 'Atalho inválido: use letras, números, "-" ou "_" (até 30).' };
    if (!text) return { error: 'O texto da resposta é obrigatório.' };
    if (text.length > 4000) return { error: 'Texto longo demais (máx. 4000 caracteres).' };
    const clash = (await visible(db, agent)).find((r) => r.shortcut === shortcut && r.id !== ignoreId);
    if (clash) return { error: `Já existe uma resposta com o atalho /${shortcut}.` };
    return { shortcut, text, title: String(body.title || '').trim().slice(0, 80) };
};

router.post('/quick-replies', async (req, res) => {
    try {
        const db = getDb();
        const shared = !!req.body?.shared;
        if (shared && !isAdmin(req.agent)) return res.status(403).json({ error: 'Só o administrador cria respostas do escritório.' });
        const v = await validate(db, req.agent, req.body || {});
        if (v.error) return res.status(400).json({ error: v.error });
        const r = await db.prepare(
            'INSERT INTO quick_replies (shortcut, title, body, owner_id, created_by) VALUES (?, ?, ?, ?, ?)'
        ).run(v.shortcut, v.title, v.text, shared ? null : req.agent?.id, req.agent?.id);
        const row = await db.prepare('SELECT * FROM quick_replies WHERE id = ?').get(r.lastInsertRowid);
        res.json(toDto(row, req.agent));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/quick-replies/:id', async (req, res) => {
    try {
        const db = getDb();
        const id = Number(req.params.id);
        const row = await db.prepare('SELECT * FROM quick_replies WHERE id = ?').get(id);
        if (!row) return res.status(404).json({ error: 'Resposta não encontrada.' });
        if (!canEdit(row, req.agent)) return res.status(403).json({ error: 'Sem permissão para editar esta resposta.' });
        const v = await validate(db, req.agent, req.body || {}, id);
        if (v.error) return res.status(400).json({ error: v.error });
        await db.prepare('UPDATE quick_replies SET shortcut = ?, title = ?, body = ?, updated_at = now() WHERE id = ?').run(v.shortcut, v.title, v.text, id);
        res.json(toDto({ ...row, shortcut: v.shortcut, title: v.title, body: v.text }, req.agent));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/quick-replies/:id', async (req, res) => {
    try {
        const db = getDb();
        const row = await db.prepare('SELECT * FROM quick_replies WHERE id = ?').get(Number(req.params.id));
        if (!row) return res.json({ success: true });
        if (!canEdit(row, req.agent)) return res.status(403).json({ error: 'Sem permissão para apagar esta resposta.' });
        await db.prepare('DELETE FROM quick_replies WHERE id = ?').run(row.id);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// contador de uso (as mais usadas aparecem primeiro)
router.post('/quick-replies/:id/use', async (req, res) => {
    try {
        await getDb().prepare('UPDATE quick_replies SET uses = uses + 1 WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)').run(Number(req.params.id), req.agent?.id ?? -1);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;

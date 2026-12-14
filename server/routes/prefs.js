// Preferências do colaborador logado (JSON por chave). Só lê/grava as próprias.
import express from 'express';
import { getDb } from '../db/index.js';
import { getPref, setPref } from '../services/appConfig.js';

const router = express.Router();
const ALLOWED = new Set(['todo_closing', 'todo_closing_done']);

router.get('/prefs/:key', async (req, res) => {
    if (!ALLOWED.has(req.params.key)) return res.status(404).json({ error: 'Preferência desconhecida.' });
    if (!req.agent?.id) return res.json({ value: null });
    try { res.json({ value: await getPref(getDb(), req.agent.id, req.params.key, null) }); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/prefs/:key', async (req, res) => {
    if (!ALLOWED.has(req.params.key)) return res.status(404).json({ error: 'Preferência desconhecida.' });
    if (!req.agent?.id) return res.status(400).json({ error: 'Sessão sem colaborador.' });
    try {
        const value = req.body?.value ?? null;
        if (JSON.stringify(value).length > 50_000) return res.status(413).json({ error: 'Grande demais.' });
        await setPref(getDb(), req.agent.id, req.params.key, value);
        res.json({ value });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;

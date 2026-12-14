import 'dotenv/config';
import express from 'express';
import path from 'path';
import cors from 'cors';

import { ROOT_DIR, DATA_DIR, PORT } from './server/config.js';
import { log } from './server/logger.js';
import { initDb, getDb } from './server/db/index.js';
import { assertAuthConfigured } from './server/middleware/auth.js';
import { seedAdminIfEmpty } from './server/services/agents.js';
import { migrateConversations } from './server/services/conversations.js';
import { setupRoutes } from './server/routes/index.js';
import { UPLOAD_MAX_MB } from './server/middleware/upload.js';
import { startCron } from './server/services/cronService.js';
import { startDocRequestsCron } from './server/services/docRequests.js';
import { seedQuickReplies } from './server/routes/quickReplies.js';
import { recoverAllWaClients, startInstanceHeartbeat, shutdownWaClients } from './server/services/whatsappService.js';

log("Servidor iniciando...");
log(`Diretório de dados: ${DATA_DIR}`);

assertAuthConfigured();
await initDb();
await seedAdminIfEmpty(getDb());
await migrateConversations(getDb());
await seedQuickReplies(getDb());

const app = express();
app.set('trust proxy', Number(process.env.TRUST_PROXY || 1));

// --- CONFIGURAÇÃO DO EXPRESS ---
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Servir arquivos estáticos do frontend (pasta dist criada pelo Vite)
app.use(express.static(path.join(ROOT_DIR, 'dist')));

// --- ROUTES ---
// setupRoutes registra, na ordem original:
//   /api/ai/chat -> /api/login -> /api/pendencies (auth) -> gate global -> demais rotas
setupRoutes(app);

// Upload acima do limite (multer) -> resposta clara em vez de 500 genérico.
app.use((err, req, res, next) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: `Arquivo grande demais (máximo ${UPLOAD_MAX_MB} MB).` });
    }
    next(err);
});

// --- Rota Catch-All para servir o React corretamente ---
app.get(/.*/, (req, res) => {
    if (!req.path.startsWith('/api')) res.sendFile(path.join(ROOT_DIR, 'dist', 'index.html'));
});

// --- CRON JOB ---
startCron();
startDocRequestsCron(); // cobrança automática de documentos (a cada 5 min, se ligada)

// Rejeições não tratadas vindas do whatsapp-web.js / Puppeteer (ex.: timeout ao
// reinjetar depois que a página do WhatsApp recarrega) derrubavam o processo
// inteiro — API, cron e envios em andamento junto. Loga, mantém o servidor de pé
// e manda o cliente de WhatsApp se recuperar sozinho.
process.on('unhandledRejection', (reason) => {
    const text = String(reason?.stack || reason || '');
    log('[FATAL evitado] unhandledRejection', reason);
    if (/whatsapp-web\.js|puppeteer|auth timeout/i.test(text)) {
        recoverAllWaClients(`unhandledRejection: ${text.split('\n')[0].slice(0, 120)}`);
    }
});

// Redeploy/parada do container manda SIGTERM. Sem tratar, o Docker espera 10s e
// mata tudo com SIGKILL — o Chromium morre no meio da gravação da sessão do
// WhatsApp. Fecha o cliente direito e libera a sessão para a próxima instância.
let shuttingDown = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, async () => {
        if (shuttingDown) return;
        shuttingDown = true;
        log(`[Shutdown] ${sig} recebido — fechando o WhatsApp antes de sair.`);
        try { await shutdownWaClients(); } catch (e) {}
        process.exit(0);
    });
}

startInstanceHeartbeat();

app.listen(PORT, () => log(`Server running at http://localhost:${PORT}`));

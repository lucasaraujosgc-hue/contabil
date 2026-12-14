import { authenticateToken } from '../middleware/auth.js';
import pendenciesRouter from '../../api/pendencies.js';
import aiRouter from './ai.js';
import authRouter from './auth.js';
import settingsRouter from './settings.js';
import companiesRouter from './companies.js';
import scheduledRouter from './scheduledMessages.js';
import documentsRouter from './documents.js';
import whatsappRouter from './whatsapp.js';
import agentsRouter from './agents.js';
import kanbanRouter from './kanban.js';
import inboxRouter from './inbox.js';
import adminRouter from './admin.js';
import quickRepliesRouter from './quickReplies.js';
import docRequestsRouter from './docRequests.js';
import prefsRouter from './prefs.js';

// Registra as rotas na MESMA ordem do server.js original:
//   /api/ai/chat  ->  /api/login  ->  /api/pendencies (auth)  ->  gate global  ->  demais
export function setupRoutes(app) {
    app.use('/api', aiRouter);            // /api/ai/chat (authenticateToken próprio)
    app.use('/api', authRouter);          // /api/login (público)
    app.use('/api/pendencies', authenticateToken, pendenciesRouter);
    app.use('/api', authenticateToken);   // gate global — tudo abaixo exige token

    app.use('/api/agents', agentsRouter); // gestão de colaboradores (admin)
    app.use('/api', documentsRouter);     // /upload, /notify-webhook, /documents/status, /send-documents, /recent-sends, /file-gallery/*
    app.use('/api', settingsRouter);      // /settings, /trigger-daily-summary
    app.use('/api', companiesRouter);
    app.use('/api', scheduledRouter);
    app.use('/api', whatsappRouter);
    app.use('/api', kanbanRouter);        // PUT /kanban — colunas/tags/setores (admin)
    app.use('/api', inboxRouter);         // /inbox — conversas / atendimento
    app.use('/api', adminRouter);         // /admin/* — só o admin do .env
    app.use('/api', quickRepliesRouter);  // /quick-replies — respostas prontas do chat
    app.use('/api', docRequestsRouter);   // /doc-requests — cobrança automática de documentos
    app.use('/api', prefsRouter);         // /prefs/:key — preferências do colaborador
}

// --- MULTI-TENANCY: WhatsApp shared state ---
// Estado mutável compartilhado entre whatsappService, rotas /api/whatsapp/* e o cron.
// Precisa viver num módulo único para não haver duplicação de instância.
export const waClients = {};

// Ganchos chamados a cada mensagem RECEBIDA (fora de grupo): (username, msg, chatId).
// Ficam aqui para outros serviços (ex.: cobrança de documentos) reagirem sem
// import circular com o whatsappService.
export const inboundHooks = [];

export const broadcastWaEvent = (username, eventType, data) => {
    if (waClients[username] && waClients[username].sseClients) {
        waClients[username].sseClients.forEach(res => {
            try {
                res.write(`data: ${JSON.stringify({ type: eventType, payload: data })}\n\n`);
            } catch (e) {}
        });
    }
};

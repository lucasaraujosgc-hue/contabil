// Uma única conexão SSE (/api/whatsapp/events) por aba, compartilhada entre o
// Kanban e a central de notificações. Reconecta sozinha (inclusive quando o
// token mudou) e avisa os assinantes com '__reconnected' para recarregarem o
// que pode ter sido perdido enquanto a conexão estava fora.
import { auth } from './api';

export type LiveEvent = { type: string; payload: any };
type Handler = (ev: LiveEvent) => void;

const handlers = new Set<Handler>();
let es: EventSource | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let lostConnection = false;
let attempts = 0;

const emit = (ev: LiveEvent) => {
  handlers.forEach((h) => {
    try { h(ev); } catch (e) { console.error('[live] handler falhou', e); }
  });
};

const open = () => {
  const token = auth.getToken();
  if (!token || es) return;
  es = new EventSource(`/api/whatsapp/events?token=${encodeURIComponent(token)}`);
  es.onopen = () => {
    attempts = 0;
    if (lostConnection) { lostConnection = false; emit({ type: '__reconnected', payload: null }); }
  };
  es.onmessage = (e) => {
    let data: LiveEvent | null = null;
    try { data = JSON.parse(e.data); } catch { return; }
    if (data && data.type) emit(data);
  };
  es.onerror = () => {
    lostConnection = true;
    // CONNECTING = o próprio navegador já está tentando de novo
    if (es && es.readyState === EventSource.CLOSED) {
      es = null;
      if (retryTimer) clearTimeout(retryTimer);
      const delay = Math.min(30000, 3000 * ++attempts);
      retryTimer = setTimeout(() => { retryTimer = null; if (handlers.size) open(); }, delay);
    }
  };
};

export const subscribeLive = (h: Handler) => {
  handlers.add(h);
  open();
  return () => {
    handlers.delete(h);
    if (!handlers.size) closeLive();
  };
};

export const closeLive = () => {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  es?.close();
  es = null;
  lostConnection = false;
};

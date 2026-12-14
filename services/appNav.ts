// Navegação entre telas disparada de qualquer lugar (notificações, links do
// To Do). O App escuta 'app:navigate'; o Kanban abre a conversa pedida.
const NAV = 'app:navigate';
const OPEN_CHAT = 'app:open-chat';
let pendingChat: { chatId: string; name?: string } | null = null;

export const navigateTo = (page: string) => window.dispatchEvent(new CustomEvent(NAV, { detail: page }));
export const onNavigate = (fn: (page: string) => void) => {
  const h = (e: Event) => fn((e as CustomEvent).detail);
  window.addEventListener(NAV, h);
  return () => window.removeEventListener(NAV, h);
};

/** Vai pro Kanban e abre a conversa (mesmo que o Kanban ainda não esteja montado). */
export const openChat = (chatId: string, name?: string) => {
  pendingChat = { chatId, name };
  navigateTo('kanban');
  window.dispatchEvent(new CustomEvent(OPEN_CHAT, { detail: chatId }));
};
export const takePendingChat = () => { const c = pendingChat; pendingChat = null; return c; };
export const onOpenChat = (fn: (chatId: string, name?: string) => void) => {
  const h = () => { const c = takePendingChat(); if (c) fn(c.chatId, c.name); };
  window.addEventListener(OPEN_CHAT, h);
  return () => window.removeEventListener(OPEN_CHAT, h);
};

// Conversa aberta agora no Kanban — a central não notifica mensagem dela.
let viewingChat: string | null = null;
export const setViewingChat = (chatId: string | null) => { viewingChat = chatId; };
export const getViewingChat = () => viewingChat;

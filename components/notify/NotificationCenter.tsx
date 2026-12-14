// Central de notificações do sistema inteiro.
//
// Escuta a conexão ao vivo (SSE) e o Microsoft To Do e mostra, em qualquer tela:
//  - aviso flutuante (toast) com ações: Abrir, Atender, Responder ali mesmo,
//    Criar tarefa no To Do, Concluir/Adiar lembrete…
//  - sino com a lista (fica salva neste navegador), contador no título da aba,
//    som opcional e alerta do Windows/navegador quando a aba está em segundo plano.
//
// Regras para não virar ruído:
//  - mensagem de conversa com OUTRO responsável não notifica;
//  - conversa aberta na tela não notifica;
//  - se alguém responde / assume a conversa, o aviso some sozinho;
//  - várias mensagens da mesma conversa viram um aviso só (com contador).
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell, BellRing, X, MessageCircle, UserCheck, Reply, ListTodo, CheckCheck, Volume2, VolumeX,
  WifiOff, Wifi, QrCode, AlarmClock, Loader2, Send, Trash2, MonitorSmartphone, FileCheck,
} from 'lucide-react';
import { api } from '../../services/api';
import { subscribeLive } from '../../services/liveEvents';
import { openChat, navigateTo, getViewingChat } from '../../services/appNav';
import { Agent, canSeePage } from '../../utils/perms';
import {
  isTodoConfigured, getTodoAccount, listTodoLists, listTodoTasks, completeTodoTask, updateTodoTask,
  dueDateOf, reminderOf, chatLinkOf, todayStr, chatDeepLink, onTodoChanged, TodoLoginRequired,
} from '../../services/msTodo';
import TodoTaskModal, { TodoDraft } from '../todo/TodoTaskModal';
import { maybeRunClosingAuto } from '../../services/todoClosing';

// ── tipos ────────────────────────────────────────────────────────────────────
export type NotifKind = 'message' | 'assign' | 'whatsapp' | 'todo-digest' | 'todo-reminder' | 'docs' | 'info' | 'error';
export interface Notif {
  id: string;
  key?: string;            // mesma key = substitui/agrupa
  kind: NotifKind;
  title: string;
  body?: string;
  ts: number;
  read: boolean;
  sticky?: boolean;        // não some sozinho
  count?: number;
  tone?: 'info' | 'warn' | 'error' | 'ok';
  data?: any;              // chatId, listId/taskId…
}

interface Ctx {
  items: Notif[];
  unread: number;
  panelOpen: boolean;
  setPanelOpen: (v: boolean) => void;
}
const NotifyContext = createContext<Ctx>({ items: [], unread: 0, panelOpen: false, setPanelOpen: () => {} });
export const useNotifications = () => useContext(NotifyContext);

// ── API de módulo (para qualquer tela disparar) ──────────────────────────────
const PUSH = 'app:notify';
const CREATE_TODO = 'app:create-todo';
export const pushNotification = (n: Partial<Notif> & { title: string }) =>
  window.dispatchEvent(new CustomEvent(PUSH, { detail: n }));
/** Abre o modal de nova tarefa no To Do (de qualquer tela). */
export const requestCreateTodo = (draft: TodoDraft) =>
  window.dispatchEvent(new CustomEvent(CREATE_TODO, { detail: draft }));

// ── utilidades ───────────────────────────────────────────────────────────────
const MAX_ITEMS = 60;
const storeKey = (agentId?: number) => `notifs_${agentId ?? 'anon'}`;
const muteKey = 'notif_muted';
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

const MEDIA_LABEL: Record<string, string> = {
  image: '📷 Imagem', video: '🎥 Vídeo', audio: '🎤 Áudio', ptt: '🎤 Áudio', document: '📄 Documento', sticker: 'Figurinha', location: '📍 Localização', vcard: '👤 Contato',
};
const previewOf = (m: any) => (m?.body && String(m.body).trim()) || MEDIA_LABEL[m?.type] || (m?.hasMedia ? '📎 Arquivo' : 'Nova mensagem');

const ago = (ts: number) => {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
};

let audioCtx: AudioContext | null = null;
const beep = () => {
  try {
    audioCtx = audioCtx || new (window.AudioContext || (window as any).webkitAudioContext)();
    const ctx = audioCtx!;
    [0, 0.14].forEach((t, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = i ? 1046 : 784;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2);
    });
  } catch { /* navegador sem áudio */ }
};

const ICON: Record<NotifKind, React.ReactNode> = {
  message: <MessageCircle className="w-4 h-4" />,
  assign: <UserCheck className="w-4 h-4" />,
  whatsapp: <WifiOff className="w-4 h-4" />,
  'todo-digest': <ListTodo className="w-4 h-4" />,
  'todo-reminder': <AlarmClock className="w-4 h-4" />,
  docs: <FileCheck className="w-4 h-4" />,
  info: <Bell className="w-4 h-4" />,
  error: <Bell className="w-4 h-4" />,
};
const TONE: Record<string, string> = {
  info: 'bg-blue-100 text-blue-700', warn: 'bg-amber-100 text-amber-700', error: 'bg-red-100 text-red-700', ok: 'bg-green-100 text-green-700',
};

// ── provider ─────────────────────────────────────────────────────────────────
interface ProviderProps { agent: Agent | null; children: React.ReactNode }

export const NotificationProvider: React.FC<ProviderProps> = ({ agent, children }) => {
  const [items, setItems] = useState<Notif[]>(() => {
    try { return JSON.parse(localStorage.getItem(storeKey(agent?.id)) || '[]'); } catch { return []; }
  });
  const [toasts, setToasts] = useState<string[]>([]);       // ids visíveis como toast
  const [panelOpen, setPanelOpen] = useState(false);
  const [muted, setMuted] = useState(() => localStorage.getItem(muteKey) === '1');
  const [todoDraft, setTodoDraft] = useState<TodoDraft | null>(null);
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() => ('Notification' in window ? Notification.permission : 'unsupported'));

  const itemsRef = useRef(items); itemsRef.current = items;
  const mutedRef = useRef(muted); mutedRef.current = muted;
  const convs = useRef<Record<string, any>>({});
  const pendingMsg = useRef<Record<string, { timer: any; msgs: any[] }>>({});
  const waStatusRef = useRef<string | null>(null);

  const canKanban = canSeePage(agent, 'kanban');
  const canWa = canSeePage(agent, 'whatsapp');

  // persiste e atualiza o título da aba
  useEffect(() => {
    try { localStorage.setItem(storeKey(agent?.id), JSON.stringify(items.slice(0, MAX_ITEMS))); } catch { /* cheio */ }
  }, [items, agent?.id]);
  const unread = items.filter((n) => !n.read).length;
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = unread ? `(${unread}) ${base}` : base;
  }, [unread]);

  // ── operações ──────────────────────────────────────────────────────────────
  const dismissToast = useCallback((id: string) => setToasts((t) => t.filter((x) => x !== id)), []);
  const markRead = useCallback((id: string) => setItems((p) => p.map((n) => (n.id === id ? { ...n, read: true } : n))), []);
  const remove = useCallback((id: string) => { setItems((p) => p.filter((n) => n.id !== id)); dismissToast(id); }, [dismissToast]);
  const removeByKey = useCallback((key: string) => {
    const ids = itemsRef.current.filter((n) => n.key === key).map((n) => n.id);
    if (!ids.length) return;
    setItems((p) => p.filter((n) => n.key !== key));
    setToasts((t) => t.filter((x) => !ids.includes(x)));
  }, []);

  const systemAlert = (n: Notif) => {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    try {
      const sys = new Notification(n.title, { body: n.body || '', tag: n.key || n.id, icon: '/favicon.ico' });
      sys.onclick = () => { window.focus(); runPrimary(n); sys.close(); };
    } catch { /* alguns navegadores só permitem via service worker */ }
  };

  const push = useCallback((partial: Partial<Notif> & { title: string }, opts: { toast?: boolean; sound?: boolean; system?: boolean } = {}) => {
    const now = Date.now();
    // id decidido fora do updater (o updater do React pode rodar depois)
    const known = partial.key ? itemsRef.current.find((n) => n.key === partial.key) : undefined;
    const id = known?.id || uid();
    const build = (same?: Notif): Notif => ({
      kind: 'info',
      ...same,
      ...partial,
      id: same?.id || id,
      ts: now,
      read: false,
      // mensagens da mesma conversa somam enquanto não forem lidas
      count: partial.kind === 'message' ? ((same && !same.read ? same.count || 0 : 0) + (partial.count || 1)) : partial.count,
    } as Notif);
    setItems((prev) => {
      const same = partial.key ? prev.find((n) => n.key === partial.key) : undefined;
      const n = build(same);
      return [n, ...prev.filter((x) => x.id !== n.id)].slice(0, MAX_ITEMS);
    });
    const n = build(known);
    if (opts.toast !== false) setToasts((t) => [n.id, ...t.filter((x) => x !== n.id)].slice(0, 4));
    if (opts.sound && !mutedRef.current) beep();
    if (opts.system !== false) systemAlert(n);
  }, []);

  // ── ação principal (clique na notificação) ─────────────────────────────────
  const runPrimary = (n: Notif) => {
    markRead(n.id); dismissToast(n.id); setPanelOpen(false);
    if ((n.kind === 'message' || n.kind === 'assign') && n.data?.chatId) openChat(n.data.chatId, n.data.name);
    else if (n.kind === 'whatsapp') navigateTo('whatsapp');
    else if (n.kind === 'todo-digest') navigateTo('tarefas');
    else if (n.kind === 'docs') navigateTo('cobrancas');
    else if (n.kind === 'todo-reminder') { if (n.data?.chatId) openChat(n.data.chatId); else navigateTo('tarefas'); }
  };

  // ── eventos ao vivo ────────────────────────────────────────────────────────
  const loadConvs = async () => {
    if (!canKanban) return;
    try {
      const list = await api.getInbox({});
      const map: Record<string, any> = {};
      for (const c of list || []) map[c.chatId] = c;
      convs.current = map;
    } catch { /* sem inbox ainda */ }
  };

  const flushMessages = (chatId: string) => {
    const entry = pendingMsg.current[chatId];
    delete pendingMsg.current[chatId];
    if (!entry || !entry.msgs.length) return;
    const conv = convs.current[chatId];
    const meId = agent?.id;
    if (conv?.assignedAgentId && conv.assignedAgentId !== meId) return;          // é de outra pessoa
    if (chatId.endsWith('@g.us') && conv?.assignedAgentId !== meId) return;      // grupo só se for meu
    if (getViewingChat() === chatId && document.visibilityState === 'visible') return; // já está vendo
    const last = entry.msgs[entry.msgs.length - 1];
    const name = last.contactName || conv?.name || chatId.split('@')[0];
    push({
      key: `msg:${chatId}`, kind: 'message', tone: conv?.assignedAgentId === meId ? 'ok' : 'info',
      title: name, body: previewOf(last), count: entry.msgs.length,
      data: { chatId, name, assigned: conv?.assignedAgentId || null },
    }, { sound: true });
  };

  useEffect(() => {
    if (!agent) return;
    loadConvs();
    const off = subscribeLive(({ type, payload }) => {
      if (type === '__reconnected') { loadConvs(); return; }

      if (type === 'whatsapp_message' && canKanban) {
        if (!payload || payload.fromMe) return;
        const chatId = payload.chatId || payload.from;
        if (!chatId || chatId === 'status@broadcast') return;
        // espera o conversation_update (que vem logo depois) para saber de quem é
        const e = pendingMsg.current[chatId] || (pendingMsg.current[chatId] = { timer: null, msgs: [] });
        e.msgs.push(payload);
        clearTimeout(e.timer);
        e.timer = setTimeout(() => flushMessages(chatId), 1200);
        return;
      }

      if (type === 'conversation_update' && canKanban && payload?.chatId) {
        const prev = convs.current[payload.chatId];
        convs.current[payload.chatId] = { ...prev, ...payload };
        const meId = agent.id;
        // passou a ser minha (por outra pessoa)
        if (payload.assignedAgentId === meId && prev?.assignedAgentId !== meId && payload.updatedBy && payload.updatedBy !== meId) {
          push({
            key: `assign:${payload.chatId}`, kind: 'assign', tone: 'ok',
            title: 'Conversa atribuída a você', body: payload.name || payload.chatId.split('@')[0],
            data: { chatId: payload.chatId, name: payload.name },
          }, { sound: true });
        }
        // alguém respondeu ou assumiu → aviso de mensagem perde o sentido
        if (payload.waiting === false || (payload.assignedAgentId && payload.assignedAgentId !== meId) || payload.status === 'resolved') {
          const k = `msg:${payload.chatId}`;
          const n = itemsRef.current.find((x) => x.key === k && !x.read);
          if (n) { setItems((p) => p.map((x) => (x.key === k ? { ...x, read: true } : x))); dismissToast(n.id); }
        }
        return;
      }

      if (type === 'conversation_deleted' && payload?.chatId) {
        delete convs.current[payload.chatId];
        removeByKey(`msg:${payload.chatId}`); removeByKey(`assign:${payload.chatId}`);
        return;
      }

      // cliente mandou arquivo e a cobrança foi encerrada sozinha
      if (type === 'doc_request_update' && payload?.via === 'whatsapp' && payload?.status === 'received' && canSeePage(agent, 'cobrancas')) {
        push({
          key: `docs:${payload.id}`, kind: 'docs', tone: 'ok',
          title: `${payload.companyName || 'Cliente'} enviou documentos`,
          body: `Cobrança de ${payload.competence} encerrada. Confira se veio tudo.`,
          data: { chatId: payload.chatId, name: payload.companyName },
        }, { sound: true });
        return;
      }

      if (type === 'whatsapp_status' && canWa) {
        const st = payload?.status;
        const prev = waStatusRef.current;
        waStatusRef.current = st;
        if (st === prev) return;
        if (st === 'connected') {
          removeByKey('wa-status');
          if (prev) push({ key: 'wa-ok', kind: 'info', tone: 'ok', title: 'WhatsApp conectado', body: 'Envio e recebimento normalizados.' }, { system: false });
        } else if (st === 'disconnected' && payload?.willRetry) {
          push({ key: 'wa-status', kind: 'whatsapp', tone: 'warn', title: 'WhatsApp caiu — reconectando sozinho…', body: `Motivo: ${payload?.reason || 'desconhecido'}` }, { system: false });
        } else if (st === 'disconnected' || st === 'error') {
          push({ key: 'wa-status', kind: 'whatsapp', tone: 'error', sticky: true,
            title: st === 'error' ? 'WhatsApp com erro' : 'WhatsApp desconectado',
            body: payload?.reason === 'LOGOUT' ? 'A sessão foi encerrada. Leia o QR Code de novo.' : (payload?.reason || 'Abra a tela do WhatsApp para reconectar.') }, { sound: true });
        } else if (st === 'generating_qr') {
          push({ key: 'wa-status', kind: 'whatsapp', tone: 'warn', sticky: true, title: 'WhatsApp aguardando o QR Code', body: 'Abra a tela do WhatsApp e leia o código com o celular.' });
        }
      }
    });
    return off;
  }, [agent?.id]);

  // ── To Do: resumo do dia + lembretes ───────────────────────────────────────
  useEffect(() => {
    if (!agent) return;
    let stopped = false;
    let timer: any;
    const seenKey = `todo_seen_${agent.id}`;
    const check = async () => {
      if (stopped || !isTodoConfigured() || !(await getTodoAccount())) return;
      try {
        const lists = (await listTodoLists()).filter((l) => l.wellknownListName !== 'flaggedEmails').slice(0, 10);
        const today = todayStr();
        const now = Date.now();
        let late = 0, dueToday = 0;
        const seen: Record<string, number> = JSON.parse(localStorage.getItem(seenKey) || '{}');
        for (const l of lists) {
          const ts = await listTodoTasks(l.id, { max: 300 });
          for (const t of ts) {
            const d = dueDateOf(t);
            if (d && d < today) late++; else if (d === today) dueToday++;
            const rem = reminderOf(t);
            // lembrete vencido nas últimas 12h e ainda não avisado
            if (rem && +rem <= now && now - +rem < 12 * 3600e3 && seen[t.id] !== +rem) {
              seen[t.id] = +rem;
              const chatId = chatLinkOf(t);
              push({ key: `todo-rem:${t.id}`, kind: 'todo-reminder', tone: 'warn', sticky: true,
                title: `Lembrete: ${t.title}`, body: d ? `Prazo: ${d.split('-').reverse().join('/')}` : l.displayName,
                data: { listId: l.id, taskId: t.id, chatId } }, { sound: true });
            }
          }
        }
        // limpa marcas antigas
        for (const k of Object.keys(seen)) if (now - seen[k] > 3 * 86400e3) delete seen[k];
        localStorage.setItem(seenKey, JSON.stringify(seen));
        // resumo: uma vez por dia
        const digestKey = `todo_digest_${agent.id}`;
        if ((late || dueToday) && localStorage.getItem(digestKey) !== today) {
          localStorage.setItem(digestKey, today);
          const parts = [dueToday && `${dueToday} para hoje`, late && `${late} atrasada(s)`].filter(Boolean).join(' · ');
          push({ key: 'todo-digest', kind: 'todo-digest', tone: late ? 'warn' : 'info', title: 'Suas tarefas de hoje', body: parts }, { system: false });
        }
        // fechamento mensal: cria a lista do mês no dia configurado (se ligado)
        if (canSeePage(agent, 'companies')) {
          await maybeRunClosingAuto((r) => push({
            key: `closing:${r.competence}`, kind: 'todo-digest', tone: r.failed.length ? 'warn' : 'ok',
            title: `Fechamento ${r.competence} criado no To Do`,
            body: `${r.created} empresa(s) na lista "${r.list.displayName}"${r.failed.length ? ` · ${r.failed.length} falharam (tento de novo depois)` : ''}`,
          }, { system: false }));
        }
      } catch (e) {
        if (!(e instanceof TodoLoginRequired)) console.warn('[todo] verificação falhou', e);
      }
    };
    const first = setTimeout(check, 4000);
    timer = setInterval(check, 5 * 60 * 1000);
    let deb: any;
    const off = onTodoChanged(() => { clearTimeout(deb); deb = setTimeout(check, 1500); });
    return () => { stopped = true; clearTimeout(first); clearInterval(timer); clearTimeout(deb); off(); };
  }, [agent?.id]);

  // ── API de módulo ──────────────────────────────────────────────────────────
  useEffect(() => {
    const onPush = (e: Event) => push((e as CustomEvent).detail);
    const onTodo = (e: Event) => setTodoDraft((e as CustomEvent).detail || {});
    window.addEventListener(PUSH, onPush);
    window.addEventListener(CREATE_TODO, onTodo);
    return () => { window.removeEventListener(PUSH, onPush); window.removeEventListener(CREATE_TODO, onTodo); };
  }, [push]);

  const ctx = useMemo(() => ({ items, unread, panelOpen, setPanelOpen }), [items, unread, panelOpen]);

  const helpers = { runPrimary, markRead, remove, dismissToast, setTodoDraft };

  return (
    <NotifyContext.Provider value={ctx}>
      {children}

      {/* toasts */}
      <div className="fixed top-3 right-3 z-[80] flex flex-col gap-2 w-[360px] max-w-[calc(100vw-24px)] pointer-events-none">
        {toasts.map((id) => {
          const n = items.find((x) => x.id === id);
          return n ? <Toast key={id} n={n} h={helpers} /> : null;
        })}
      </div>

      {/* painel do sino */}
      {panelOpen && (
        <div className="fixed inset-0 z-[75]" onClick={() => setPanelOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}
            className="absolute top-14 md:top-3 left-2 right-2 md:left-[16.5rem] md:right-auto md:w-[400px] max-h-[80vh] bg-white rounded-xl shadow-2xl border flex flex-col">
            <div className="flex items-center gap-2 px-4 py-3 border-b">
              <BellRing className="w-4 h-4 text-blue-600" />
              <span className="font-semibold text-gray-800 text-sm flex-1">Notificações</span>
              <button onClick={() => { const v = !muted; setMuted(v); localStorage.setItem(muteKey, v ? '1' : '0'); }}
                title={muted ? 'Som desligado' : 'Som ligado'} className="p-1.5 text-gray-500 hover:bg-gray-100 rounded-md">
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button onClick={() => setItems((p) => p.map((n) => ({ ...n, read: true })))} title="Marcar todas como lidas" className="p-1.5 text-gray-500 hover:bg-gray-100 rounded-md"><CheckCheck className="w-4 h-4" /></button>
              <button onClick={() => { setItems([]); setToasts([]); }} title="Limpar tudo" className="p-1.5 text-gray-500 hover:bg-gray-100 rounded-md"><Trash2 className="w-4 h-4" /></button>
              <button onClick={() => setPanelOpen(false)} className="p-1.5 text-gray-400 hover:text-gray-600"><X className="w-4 h-4" /></button>
            </div>
            {perm === 'default' && (
              <button onClick={async () => setPerm(await Notification.requestPermission())}
                className="mx-3 mt-3 text-xs bg-blue-50 border border-blue-200 text-blue-800 rounded-lg px-3 py-2 flex items-center gap-2 hover:bg-blue-100 text-left">
                <MonitorSmartphone className="w-4 h-4 shrink-0" /> Ativar alertas do Windows — avisa mesmo com o sistema minimizado.
              </button>
            )}
            <div className="flex-1 overflow-y-auto p-2">
              {items.length === 0 && <div className="text-center text-sm text-gray-400 py-10">Nenhuma notificação.</div>}
              {items.map((n) => <Item key={n.id} n={n} h={helpers} />)}
            </div>
          </div>
        </div>
      )}

      {todoDraft && <TodoTaskModal draft={todoDraft} onClose={() => setTodoDraft(null)}
        onSaved={() => push({ kind: 'info', tone: 'ok', title: 'Tarefa criada no To Do', body: todoDraft.title }, { system: false })} />}
    </NotifyContext.Provider>
  );
};

// ── ações por tipo ───────────────────────────────────────────────────────────
type Helpers = {
  runPrimary: (n: Notif) => void;
  markRead: (id: string) => void;
  remove: (id: string) => void;
  dismissToast: (id: string) => void;
  setTodoDraft: (d: TodoDraft | null) => void;
};

const btn = 'text-xs font-semibold px-2.5 py-1 rounded-md transition flex items-center gap-1';

const Actions: React.FC<{ n: Notif; h: Helpers; onReply: () => void }> = ({ n, h, onReply }) => {
  const [busy, setBusy] = useState('');
  const run = async (label: string, fn: () => Promise<any>) => {
    setBusy(label);
    try { await fn(); h.markRead(n.id); h.dismissToast(n.id); }
    catch (e: any) { pushNotification({ kind: 'error', tone: 'error', title: 'Não deu certo', body: e?.message || String(e) }); }
    finally { setBusy(''); }
  };
  const chatId = n.data?.chatId;
  const todoOk = isTodoConfigured();
  const spin = (l: string) => (busy === l ? <Loader2 className="w-3 h-3 animate-spin" /> : null);

  if (n.kind === 'message' || n.kind === 'assign') return (
    <div className="flex flex-wrap gap-1.5 mt-2">
      <button className={`${btn} bg-blue-600 text-white hover:bg-blue-700`} onClick={() => h.runPrimary(n)}>Abrir</button>
      {n.kind === 'message' && !n.data?.assigned && (
        <button className={`${btn} bg-green-600 text-white hover:bg-green-700`} disabled={!!busy}
          onClick={() => run('claim', async () => { const r = await api.claimConversation(chatId); if (r.conflict) throw new Error(`Já está com ${r.current?.name || 'outra pessoa'}.`); openChat(chatId, n.data?.name); })}>
          {spin('claim')} Atender
        </button>
      )}
      {n.kind === 'message' && <button className={`${btn} bg-white border text-gray-700 hover:bg-gray-50`} onClick={onReply}><Reply className="w-3 h-3" /> Responder</button>}
      {todoOk && (
        <button className={`${btn} bg-white border text-gray-700 hover:bg-gray-50`}
          onClick={() => { h.markRead(n.id); h.dismissToast(n.id); h.setTodoDraft({ title: `Retornar ${n.data?.name || ''}`.trim(), notes: n.body ? `Última mensagem: "${n.body}"` : '', link: { url: chatDeepLink(chatId), label: 'Conversa no sistema' } }); }}>
          <ListTodo className="w-3 h-3" /> Tarefa
        </button>
      )}
    </div>
  );

  if (n.kind === 'whatsapp') return (
    <div className="flex gap-1.5 mt-2">
      <button className={`${btn} bg-blue-600 text-white hover:bg-blue-700`} onClick={() => h.runPrimary(n)}>
        {n.title.includes('QR') ? <QrCode className="w-3 h-3" /> : <Wifi className="w-3 h-3" />} Abrir WhatsApp
      </button>
    </div>
  );

  if (n.kind === 'docs') return (
    <div className="flex flex-wrap gap-1.5 mt-2">
      {chatId && <button className={`${btn} bg-blue-600 text-white hover:bg-blue-700`} onClick={() => { h.markRead(n.id); h.dismissToast(n.id); openChat(chatId, n.data?.name); }}><MessageCircle className="w-3 h-3" /> Ver arquivos</button>}
      <button className={`${btn} bg-white border text-gray-700 hover:bg-gray-50`} onClick={() => h.runPrimary(n)}>Cobranças</button>
    </div>
  );

  if (n.kind === 'todo-digest') return (
    <div className="flex gap-1.5 mt-2"><button className={`${btn} bg-blue-600 text-white hover:bg-blue-700`} onClick={() => h.runPrimary(n)}>Ver tarefas</button></div>
  );

  if (n.kind === 'todo-reminder') return (
    <div className="flex flex-wrap gap-1.5 mt-2">
      <button className={`${btn} bg-green-600 text-white hover:bg-green-700`} disabled={!!busy}
        onClick={() => run('done', () => completeTodoTask(n.data.listId, n.data.taskId))}>{spin('done')} Concluir</button>
      <button className={`${btn} bg-white border text-gray-700 hover:bg-gray-50`} disabled={!!busy}
        onClick={() => run('snooze', () => {
          const d = new Date(Date.now() + 3600e3);
          const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          return updateTodoTask(n.data.listId, n.data.taskId, { reminder: local });
        })}>{spin('snooze')} Adiar 1h</button>
      {n.data?.chatId && <button className={`${btn} bg-white border text-gray-700 hover:bg-gray-50`} onClick={() => h.runPrimary(n)}><MessageCircle className="w-3 h-3" /> Conversa</button>}
    </div>
  );
  return null;
};

const QuickReply: React.FC<{ n: Notif; h: Helpers; onDone: () => void }> = ({ n, h, onDone }) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true); setErr('');
    try {
      await api.sendWhatsAppChat({ chatId: n.data.chatId, message: text });
      h.markRead(n.id); h.dismissToast(n.id); onDone();
      pushNotification({ kind: 'info', tone: 'ok', title: 'Resposta enviada', body: `${n.data?.name || ''}: ${text.slice(0, 80)}` });
    } catch (e: any) { setErr(e?.message || 'Falha ao enviar.'); }
    finally { setSending(false); }
  };
  return (
    <form onSubmit={send} className="mt-2">
      <div className="flex gap-1.5">
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Digite a resposta…"
          onKeyDown={(e) => { if (e.key === 'Escape') onDone(); }}
          className="flex-1 min-w-0 text-sm border rounded-md px-2 py-1.5 outline-none focus:border-blue-500" />
        <button disabled={sending || !text.trim()} className="bg-blue-600 text-white rounded-md px-2.5 disabled:opacity-40">
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </div>
      {err && <p className="text-xs text-red-600 mt-1">{err}</p>}
    </form>
  );
};

const Toast: React.FC<{ n: Notif; h: Helpers }> = ({ n, h }) => {
  const [hover, setHover] = useState(false);
  const [replying, setReplying] = useState(false);
  useEffect(() => {
    if (hover || replying) return;
    // "fixo" = fica mais tempo; depois recolhe para o sino (continua lá, não lido)
    const ms = n.sticky ? 30000 : (n.kind === 'message' || n.kind === 'assign' ? 15000 : 6000);
    const t = setTimeout(() => h.dismissToast(n.id), ms);
    return () => clearTimeout(t);
  }, [n.id, n.ts, hover, replying, n.sticky]);
  return (
    <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      className="pointer-events-auto bg-white rounded-xl shadow-xl border border-gray-200 p-3 animate-in slide-in-from-right duration-200">
      <div className="flex items-start gap-2.5">
        <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${TONE[n.tone || 'info']}`}>{ICON[n.kind]}</div>
        <div className="flex-1 min-w-0 cursor-pointer" onClick={() => !replying && h.runPrimary(n)}>
          <p className="text-sm font-semibold text-gray-800 truncate">
            {n.title} {n.count && n.count > 1 ? <span className="text-xs font-normal text-gray-400">· {n.count} mensagens</span> : null}
          </p>
          {n.body && <p className="text-xs text-gray-600 line-clamp-2 break-words">{n.body}</p>}
        </div>
        <button onClick={() => h.dismissToast(n.id)} className="text-gray-300 hover:text-gray-500 shrink-0"><X className="w-4 h-4" /></button>
      </div>
      {replying ? <QuickReply n={n} h={h} onDone={() => setReplying(false)} /> : <Actions n={n} h={h} onReply={() => setReplying(true)} />}
    </div>
  );
};

const Item: React.FC<{ n: Notif; h: Helpers }> = ({ n, h }) => {
  const [replying, setReplying] = useState(false);
  return (
    <div className={`group rounded-lg px-3 py-2.5 mb-1 ${n.read ? 'bg-white' : 'bg-blue-50/60'} hover:bg-gray-50`}>
      <div className="flex items-start gap-2.5">
        <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${TONE[n.tone || 'info']}`}>{ICON[n.kind]}</div>
        <div className="flex-1 min-w-0 cursor-pointer" onClick={() => !replying && h.runPrimary(n)}>
          <div className="flex items-baseline gap-2">
            <p className={`text-sm truncate flex-1 ${n.read ? 'text-gray-700' : 'font-semibold text-gray-900'}`}>{n.title}</p>
            <span className="text-[10px] text-gray-400 shrink-0">{ago(n.ts)}</span>
          </div>
          {n.body && <p className="text-xs text-gray-600 line-clamp-2 break-words">{n.body}{n.count && n.count > 1 ? ` (${n.count})` : ''}</p>}
        </div>
        <button onClick={() => h.remove(n.id)} title="Remover" className="opacity-0 group-hover:opacity-100 text-gray-300 hover:text-gray-500 shrink-0"><X className="w-3.5 h-3.5" /></button>
      </div>
      {!n.read && (replying ? <QuickReply n={n} h={h} onDone={() => setReplying(false)} /> : <Actions n={n} h={h} onReply={() => setReplying(true)} />)}
    </div>
  );
};

/** Botão do sino (vai na barra lateral). */
export const NotificationBell: React.FC<{ className?: string }> = ({ className }) => {
  const { unread, panelOpen, setPanelOpen } = useNotifications();
  return (
    <button onClick={() => setPanelOpen(!panelOpen)} title="Notificações"
      className={`relative p-1.5 rounded-lg transition ${className || 'text-slate-300 hover:text-white hover:bg-slate-800'}`}>
      {unread ? <BellRing className="w-5 h-5" /> : <Bell className="w-5 h-5" />}
      {unread > 0 && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  );
};

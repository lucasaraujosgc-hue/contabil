// Microsoft To Do direto do navegador (MSAL + Microsoft Graph).
//
// Nada passa pelo nosso servidor: cada colaborador entra com a PRÓPRIA conta
// Microsoft no navegador dele e o token fica no localStorage desse navegador.
// O administrador só informa o "Client ID" do app registrado no Azure
// (Configurações → Microsoft To Do). Ver o passo a passo naquela tela.
import {
  PublicClientApplication,
  InteractionRequiredAuthError,
  type AccountInfo,
} from '@azure/msal-browser';
import { auth } from './api';

export type MsTenant = 'common' | 'consumers' | 'organizations';
export interface MsTodoConfig { clientId: string; tenant: MsTenant }

export interface TodoList {
  id: string;
  displayName: string;
  wellknownListName?: 'none' | 'defaultList' | 'flaggedEmails' | 'unknownFutureValue';
  isShared?: boolean;
}
export interface TodoTask {
  id: string;
  title: string;
  status: 'notStarted' | 'inProgress' | 'completed' | 'waitingOnOthers' | 'deferred';
  importance: 'low' | 'normal' | 'high';
  body?: { content: string; contentType: 'text' | 'html' };
  dueDateTime?: { dateTime: string; timeZone: string } | null;
  reminderDateTime?: { dateTime: string; timeZone: string } | null;
  isReminderOn?: boolean;
  completedDateTime?: { dateTime: string; timeZone: string } | null;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
}
export interface NewTask {
  title: string;
  notes?: string;
  due?: string | null;        // YYYY-MM-DD
  reminder?: string | null;   // YYYY-MM-DDTHH:mm (horário local)
  importance?: 'low' | 'normal' | 'high';
  link?: { url: string; label: string } | null;
}

export const MS_REDIRECT_PATH = '/ms-auth.html';
const SCOPES = ['Tasks.ReadWrite', 'User.Read'];
const GRAPH = 'https://graph.microsoft.com/v1.0';
const CHANGED = 'ms-todo-changed';

let config: MsTodoConfig = { clientId: '', tenant: 'common' };
let pca: PublicClientApplication | null = null;
let pcaKey = '';
let ready: Promise<PublicClientApplication> | null = null;

// conta Microsoft escolhida — por colaborador (o mesmo navegador pode ser usado por mais de um)
const accountKey = () => `ms_todo_account_${auth.getAgent()?.id ?? 'anon'}`;
const notifyChanged = () => window.dispatchEvent(new Event(CHANGED));

export const onTodoChanged = (fn: () => void) => {
  window.addEventListener(CHANGED, fn);
  return () => window.removeEventListener(CHANGED, fn);
};

export const configureTodo = (c: Partial<MsTodoConfig> | null | undefined) => {
  const next: MsTodoConfig = {
    clientId: (c?.clientId || '').trim(),
    tenant: (c?.tenant as MsTenant) || 'common',
  };
  if (next.clientId === config.clientId && next.tenant === config.tenant) return;
  config = next;
  notifyChanged();
};

export const isTodoConfigured = () => !!config.clientId;

const getPca = (): Promise<PublicClientApplication> => {
  if (!config.clientId) return Promise.reject(new Error('Microsoft To Do ainda não foi configurado (Usuário → Microsoft To Do).'));
  const key = `${config.clientId}|${config.tenant}`;
  if (pca && pcaKey === key && ready) return ready;
  pca = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://login.microsoftonline.com/${config.tenant}`,
      redirectUri: window.location.origin + MS_REDIRECT_PATH,
    },
    cache: { cacheLocation: 'localStorage' },
  });
  pcaKey = key;
  const inst = pca;
  ready = inst.initialize().then(() => inst);
  return ready;
};

const currentAccount = async (): Promise<AccountInfo | null> => {
  const id = localStorage.getItem(accountKey());
  if (!id || !config.clientId) return null;
  const p = await getPca();
  return p.getAccount({ homeAccountId: id }) || null;
};

export const getTodoAccount = async (): Promise<{ name: string; username: string } | null> => {
  try {
    const a = await currentAccount();
    return a ? { name: a.name || a.username, username: a.username } : null;
  } catch { return null; }
};

/** Mensagem legível para os erros mais comuns do login da Microsoft. */
export const friendlyMsError = (e: any): string => {
  const code = e?.errorCode || '';
  const msg = String(e?.errorMessage || e?.message || e || '');
  if (code === 'popup_window_error' || code === 'empty_window_error')
    return 'O navegador bloqueou a janela de login da Microsoft. Permita pop-ups para este site (ícone na barra de endereço) e tente de novo.';
  if (code === 'user_cancelled') return 'Login cancelado.';
  if (code === 'interaction_in_progress') return 'Já existe uma janela de login aberta — termine nela.';
  if (code === 'timed_out' || code === 'monitor_window_timeout') return 'O login demorou demais. Tente de novo.';
  if (/AADSTS700016/.test(msg)) return 'Client ID não encontrado na Microsoft. Confira o "ID do aplicativo (cliente)" em Usuário → Microsoft To Do.';
  if (/AADSTS50011/.test(msg)) return `O endereço de retorno não está cadastrado no app da Microsoft. Adicione ${window.location.origin + MS_REDIRECT_PATH} como URI de redirecionamento (SPA).`;
  if (/AADSTS50194|AADSTS9002346|userAudience/i.test(msg)) return 'O "Tipo de conta" configurado não bate com o registro do app na Microsoft.';
  if (/AADSTS65001|consent/i.test(msg)) return 'A permissão Tasks.ReadWrite precisa ser autorizada. Tente de novo e aceite a permissão.';
  return msg || 'Falha ao entrar na Microsoft.';
};

export class TodoLoginRequired extends Error {
  constructor() { super('Conecte sua conta Microsoft para usar o To Do.'); }
}

/** Abre o login da Microsoft (popup). Precisa ser chamado num clique. */
export const connectTodo = async () => {
  const p = await getPca();
  const r = await p.loginPopup({ scopes: SCOPES, prompt: 'select_account' });
  if (r.account) localStorage.setItem(accountKey(), r.account.homeAccountId);
  notifyChanged();
  return r.account;
};

export const disconnectTodo = async () => {
  try {
    const a = await currentAccount();
    if (a && pca) await pca.clearCache({ account: a });
  } catch { /* só desvincula */ }
  localStorage.removeItem(accountKey());
  notifyChanged();
};

/**
 * Token do Graph. interactive=false (padrão) nunca abre popup — usado nas
 * verificações em segundo plano; interactive=true só em resposta a clique.
 */
const getToken = async (interactive = false, forceRefresh = false): Promise<string> => {
  const p = await getPca();
  const account = await currentAccount();
  if (!account) throw new TodoLoginRequired();
  try {
    return (await p.acquireTokenSilent({ scopes: SCOPES, account, forceRefresh })).accessToken;
  } catch (e) {
    if (e instanceof InteractionRequiredAuthError && interactive) {
      return (await p.acquireTokenPopup({ scopes: SCOPES, account })).accessToken;
    }
    if (e instanceof InteractionRequiredAuthError) throw new TodoLoginRequired();
    throw e;
  }
};

const graph = async (path: string, init: RequestInit = {}, interactive = false): Promise<any> => {
  const url = path.startsWith('http') ? path : GRAPH + path;
  const call = async (token: string) => fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  let res = await call(await getToken(interactive));
  if (res.status === 401) res = await call(await getToken(interactive, true));
  for (let i = 0; res.status === 429 && i < 4; i++) {
    const wait = Math.min(30, Number(res.headers.get('Retry-After')) || 3 * (i + 1));
    await new Promise((r) => setTimeout(r, wait * 1000));
    res = await call(await getToken(interactive));
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 429) throw new Error('A Microsoft pediu para aguardar um pouco (muitas requisições). Tente de novo em instantes.');
    throw new Error(data?.error?.message || `Microsoft Graph respondeu ${res.status}`);
  }
  return data;
};

// ── Listas e tarefas ─────────────────────────────────────────────────────────
export const listTodoLists = async (interactive = false): Promise<TodoList[]> => {
  const r = await graph('/me/todo/lists?$top=100', {}, interactive);
  return (r?.value || []) as TodoList[];
};

export const defaultList = (lists: TodoList[]) =>
  lists.find((l) => l.wellknownListName === 'defaultList') || lists[0] || null;

const OPEN_FILTER = `$filter=${encodeURIComponent("status ne 'completed'")}`;

export const listTodoTasks = async (
  listId: string,
  opts: { completed?: boolean; all?: boolean; max?: number; interactive?: boolean } = {},
): Promise<TodoTask[]> => {
  const max = opts.max ?? 500;
  const base = `/me/todo/lists/${encodeURIComponent(listId)}/tasks?$top=100`;
  const collect = async (first: string) => {
    const out: TodoTask[] = [];
    let next: string | null = first;
    while (next && out.length < max) {
      const r: any = await graph(next, {}, !!opts.interactive);
      out.push(...((r?.value || []) as TodoTask[]));
      next = r?.['@odata.nextLink'] || null;
    }
    return out;
  };
  if (opts.all) return collect(base);
  if (opts.completed) {
    const all = await collect(base);
    return all.filter((t) => t.status === 'completed');
  }
  try {
    return await collect(`${base}&${OPEN_FILTER}`);
  } catch {
    // se o filtro não for aceito, filtra aqui
    return (await collect(base)).filter((t) => t.status !== 'completed');
  }
};

/** Converte "YYYY-MM-DDTHH:mm" (hora local) no formato do Graph em UTC. */
const localToGraphUtc = (local: string) => ({
  dateTime: new Date(local).toISOString().slice(0, 19),
  timeZone: 'UTC',
});

const taskBody = (t: NewTask) => {
  const lines = [t.notes?.trim() || ''];
  if (t.link) lines.push('', `${t.link.label}: ${t.link.url}`);
  const content = lines.join('\n').trim();
  return content ? { content, contentType: 'text' } : undefined;
};

export const createTodoTask = async (listId: string, t: NewTask): Promise<TodoTask> => {
  const payload: any = { title: t.title.trim(), importance: t.importance || 'normal' };
  const body = taskBody(t);
  if (body) payload.body = body;
  // data de vencimento no To Do é só a data — meia-noite UTC é como o app grava
  if (t.due) payload.dueDateTime = { dateTime: `${t.due}T00:00:00`, timeZone: 'UTC' };
  if (t.reminder) { payload.reminderDateTime = localToGraphUtc(t.reminder); payload.isReminderOn = true; }
  if (t.link) payload.linkedResources = [{ webUrl: t.link.url, applicationName: 'Contábil Manager Pro', displayName: t.link.label }];
  const r = await graph(`/me/todo/lists/${encodeURIComponent(listId)}/tasks`, { method: 'POST', body: JSON.stringify(payload) }, true);
  notifyChanged();
  return r as TodoTask;
};

export const updateTodoTask = async (listId: string, taskId: string, patch: Partial<NewTask> & { status?: TodoTask['status'] }) => {
  const payload: any = {};
  if (patch.title !== undefined) payload.title = patch.title.trim();
  if (patch.notes !== undefined) payload.body = { content: patch.notes, contentType: 'text' };
  if (patch.importance) payload.importance = patch.importance;
  if (patch.status) payload.status = patch.status;
  if (patch.due !== undefined) payload.dueDateTime = patch.due ? { dateTime: `${patch.due}T00:00:00`, timeZone: 'UTC' } : null;
  if (patch.reminder !== undefined) {
    payload.reminderDateTime = patch.reminder ? localToGraphUtc(patch.reminder) : null;
    payload.isReminderOn = !!patch.reminder;
  }
  const r = await graph(`/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', body: JSON.stringify(payload) });
  notifyChanged();
  return r as TodoTask;
};

export const completeTodoTask = (listId: string, taskId: string, done = true) =>
  updateTodoTask(listId, taskId, { status: done ? 'completed' : 'notStarted' });

export const deleteTodoTask = async (listId: string, taskId: string) => {
  await graph(`/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
  notifyChanged();
};

export const createTodoList = async (displayName: string): Promise<TodoList> => {
  const r = await graph('/me/todo/lists', { method: 'POST', body: JSON.stringify({ displayName }) });
  notifyChanged();
  return r as TodoList;
};

// ── Passos (checklist) de uma tarefa ─────────────────────────────────────────
export interface ChecklistItem { id: string; displayName: string; isChecked: boolean }

const checklistPath = (listId: string, taskId: string) =>
  `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}/checklistItems`;

export const listChecklist = async (listId: string, taskId: string): Promise<ChecklistItem[]> =>
  ((await graph(checklistPath(listId, taskId)))?.value || []) as ChecklistItem[];

export const addChecklistItem = (listId: string, taskId: string, displayName: string, isChecked = false): Promise<ChecklistItem> =>
  graph(checklistPath(listId, taskId), { method: 'POST', body: JSON.stringify({ displayName, isChecked }) });

export const setChecklistItem = (listId: string, taskId: string, itemId: string, isChecked: boolean): Promise<ChecklistItem> =>
  graph(`${checklistPath(listId, taskId)}/${encodeURIComponent(itemId)}`, { method: 'PATCH', body: JSON.stringify({ isChecked }) });

// ── Helpers de exibição ──────────────────────────────────────────────────────
/** Data de vencimento como YYYY-MM-DD (ou null). */
export const dueDateOf = (t: TodoTask): string | null => {
  const d = t.dueDateTime?.dateTime;
  if (!d) return null;
  // gravado como meia-noite UTC = a própria data. Se veio com hora (outro
  // fuso), converte pro dia local.
  if (t.dueDateTime?.timeZone === 'UTC' && /T00:00:00/.test(d)) return d.slice(0, 10);
  const dt = new Date(t.dueDateTime!.timeZone === 'UTC' ? d.replace(/(\.\d+)?$/, 'Z') : d);
  return isNaN(+dt) ? d.slice(0, 10) : toLocalDate(dt);
};

export const reminderOf = (t: TodoTask): Date | null => {
  if (!t.isReminderOn || !t.reminderDateTime?.dateTime) return null;
  const raw = t.reminderDateTime.dateTime;
  const dt = new Date(t.reminderDateTime.timeZone === 'UTC' ? raw.replace(/(\.\d+)?$/, 'Z') : raw);
  return isNaN(+dt) ? null : dt;
};

export const toLocalDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const todayStr = () => toLocalDate(new Date());

/** Link de conversa do Kanban guardado na nota da tarefa (…/?chat=<id>). */
export const chatLinkOf = (t: TodoTask): string | null => {
  const m = (t.body?.content || '').match(/[?&]chat=([^\s&<"]+)/);
  return m ? decodeURIComponent(m[1]) : null;
};

export const notesOf = (t: TodoTask): string => {
  const c = t.body?.content || '';
  if (t.body?.contentType === 'html') {
    const div = document.createElement('div');
    div.innerHTML = c;
    return (div.textContent || '').trim();
  }
  return c.trim();
};

/** Link para uma conversa do Kanban — abre o app direto nela. */
export const chatDeepLink = (chatId: string) => `${window.location.origin}/?chat=${encodeURIComponent(chatId)}`;

/** Abre o Microsoft To Do na web (conta pessoal ou corporativa). */
export const todoWebUrl = (username?: string) =>
  username && /@(outlook|hotmail|live|msn)\./i.test(username) ? 'https://to-do.live.com/tasks/' : 'https://to-do.office.com/tasks/';

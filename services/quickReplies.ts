// Respostas prontas do chat ("/atalho") — API + troca de variáveis.
import { apiRequest } from './api';

export interface QuickReply {
  id: number;
  shortcut: string;
  title: string;
  body: string;
  shared: boolean;   // do escritório
  mine: boolean;
  uses: number;
}

let cache: QuickReply[] | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
export const onQuickRepliesChanged = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export const loadQuickReplies = async (force = false): Promise<QuickReply[]> => {
  if (cache && !force) return cache;
  cache = await apiRequest('/quick-replies');
  return cache!;
};
export const getCachedQuickReplies = () => cache;

export const saveQuickReply = async (q: Partial<QuickReply> & { shortcut: string; body: string }) => {
  const r = q.id
    ? await apiRequest(`/quick-replies/${q.id}`, { method: 'PUT', body: q })
    : await apiRequest('/quick-replies', { method: 'POST', body: q });
  await loadQuickReplies(true); emit();
  return r as QuickReply;
};
export const deleteQuickReply = async (id: number) => {
  await apiRequest(`/quick-replies/${id}`, { method: 'DELETE' });
  await loadQuickReplies(true); emit();
};
export const markQuickReplyUsed = (id: number) => {
  apiRequest(`/quick-replies/${id}/use`, { method: 'POST' }).catch(() => {});
  if (cache) cache = cache.map((q) => (q.id === id ? { ...q, uses: q.uses + 1 } : q));
};

// ── variáveis ────────────────────────────────────────────────────────────────
export interface ReplyContext {
  contactName?: string;
  company?: { name: string; nickname?: string; docNumber?: string } | null;
  agentName?: string;
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export const VARIABLES: { key: string; help: string }[] = [
  { key: 'saudacao', help: 'Bom dia / Boa tarde / Boa noite' },
  { key: 'primeiro_nome', help: 'primeiro nome do contato' },
  { key: 'nome', help: 'nome do contato' },
  { key: 'empresa', help: 'empresa ligada ao número' },
  { key: 'apelido', help: 'apelido da empresa (ou o nome)' },
  { key: 'cnpj', help: 'CNPJ/CPF da empresa' },
  { key: 'competencia', help: 'mês anterior (MM/AAAA)' },
  { key: 'mes', help: 'nome do mês da competência' },
  { key: 'mes_atual', help: 'nome do mês atual' },
  { key: 'data', help: 'data de hoje' },
  { key: 'atendente', help: 'seu nome' },
];

// nome "de verdade"? (não é número, nem id)
const looksLikeName = (s?: string) => !!s && /[a-zA-ZÀ-ú]/.test(s) && !/@(c\.us|lid)$/.test(s);
const cap = (w: string) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w);

export const renderQuickReply = (body: string, ctx: ReplyContext): string => {
  const now = new Date();
  const h = now.getHours();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const rawName = looksLikeName(ctx.contactName) ? ctx.contactName!.replace(/[~*_]/g, '').trim() : '';
  const companyShort = ctx.company ? (ctx.company.nickname || ctx.company.name) : '';
  const first = rawName ? cap(rawName.split(/\s+/)[0]) : '';
  const vars: Record<string, string> = {
    saudacao: h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite',
    nome: rawName || companyShort,
    primeiro_nome: first || companyShort,
    empresa: ctx.company?.name || '',
    apelido: companyShort,
    cnpj: ctx.company?.docNumber || '',
    competencia: `${String(prev.getMonth() + 1).padStart(2, '0')}/${prev.getFullYear()}`,
    mes: MONTHS[prev.getMonth()],
    mes_atual: MONTHS[now.getMonth()],
    data: now.toLocaleDateString('pt-BR'),
    atendente: ctx.agentName || '',
  };
  return body
    .replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m))
    // variável vazia não deixa "Bom dia, !" para trás
    .replace(/,\s*([!?.])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
};

const ctxCache = new Map<string, Promise<ReplyContext['company']>>();
/** Empresa ligada à conversa (pelo número) — buscada uma vez por conversa. */
export const companyForChat = (chatId: string) => {
  if (!ctxCache.has(chatId)) {
    ctxCache.set(chatId, apiRequest(`/quick-replies/context?chatId=${encodeURIComponent(chatId)}`).then((r) => r.company).catch(() => null));
  }
  return ctxCache.get(chatId)!;
};

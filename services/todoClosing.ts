// Fechamento mensal no Microsoft To Do: todo mês cria a lista "Fechamento MM/AAAA"
// com uma tarefa por empresa e os passos do checklist (extrato, notas, folha…).
// Roda no navegador do colaborador (o token da Microsoft só existe lá): no dia
// configurado, a primeira vez que o sistema estiver aberto e conectado ao To Do.
// É idempotente: se a lista já existe, só cria as empresas que faltam.
import { api, apiRequest } from './api';
import {
  listTodoLists, createTodoList, listTodoTasks, createTodoTask, addChecklistItem, TodoList,
} from './msTodo';
import { Company } from '../types';

export interface ClosingConfig {
  enabled: boolean;
  day: number;            // dia do mês em que a lista é criada
  dueDay: number;         // prazo das tarefas (dia do mês)
  items: string[];        // passos de cada empresa
  categories: string[];   // "Tags Empresas"; vazio = todas
  listPattern: string;    // nome da lista
}

export const DEFAULT_CLOSING: ClosingConfig = {
  enabled: false,
  day: 1,
  dueDay: 20,
  items: [
    'Extrato bancário recebido',
    'Notas fiscais (entrada e saída) recebidas',
    'Lançamentos e conciliação bancária',
    'Folha de pagamento / pró-labore',
    'Apuração dos impostos',
    'Guias enviadas ao cliente',
  ],
  categories: [],
  listPattern: 'Fechamento {competencia}',
};

export const loadClosingConfig = async (): Promise<ClosingConfig> => {
  const r = await apiRequest('/prefs/todo_closing');
  return { ...DEFAULT_CLOSING, ...(r?.value || {}) };
};
export const saveClosingConfig = (c: ClosingConfig) => apiRequest('/prefs/todo_closing', { method: 'PUT', body: { value: c } });
export const loadClosingDone = async (): Promise<string | null> => (await apiRequest('/prefs/todo_closing_done'))?.value || null;
export const saveClosingDone = (competence: string) => apiRequest('/prefs/todo_closing_done', { method: 'PUT', body: { value: competence } });

export const previousCompetence = (d = new Date()) => {
  const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${String(p.getMonth() + 1).padStart(2, '0')}/${p.getFullYear()}`;
};

/** Prazo: dia `dueDay` do mês seguinte à competência. */
const dueFor = (competence: string, dueDay: number) => {
  const [m, y] = competence.split('/').map(Number);
  const next = new Date(y, m, 1); // mês seguinte (m já é 1-based)
  const last = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  const day = Math.min(Math.max(1, dueDay), last);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

export const listNameFor = (cfg: ClosingConfig, competence: string) =>
  (cfg.listPattern || DEFAULT_CLOSING.listPattern).replace('{competencia}', competence);

const parseCats = (c: any): string[] => (Array.isArray(c) ? c : (() => { try { return JSON.parse(c || '[]'); } catch { return []; } })()).map(String);

export const companiesFor = (all: Company[], cfg: ClosingConfig) =>
  cfg.categories.length ? all.filter((c) => parseCats(c.categories).some((id) => cfg.categories.includes(id))) : all;

const taskTitle = (c: Company) => (c.nickname || c.name).trim();

export interface ClosingResult {
  competence: string;
  list: TodoList;
  created: number;
  skipped: number;
  failed: { name: string; error: string }[];
}

export async function runClosing(
  cfg: ClosingConfig,
  competence: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ClosingResult> {
  const companies = companiesFor(await api.getCompanies(), cfg);
  const name = listNameFor(cfg, competence);
  const lists = await listTodoLists();
  const list = lists.find((l) => l.displayName.trim().toLowerCase() === name.toLowerCase()) || await createTodoList(name);
  const existing = new Set((await listTodoTasks(list.id, { all: true, max: 2000 })).map((t) => t.title.trim().toLowerCase()));
  const todo = companies.filter((c) => !existing.has(taskTitle(c).toLowerCase()));
  // o To Do mostra as mais novas em cima: cria de Z para A para a lista ficar em ordem
  todo.sort((a, b) => taskTitle(b).localeCompare(taskTitle(a), 'pt-BR'));
  const due = dueFor(competence, cfg.dueDay);
  const failed: ClosingResult['failed'] = [];
  const total = todo.length;
  let done = 0;
  onProgress?.(0, total);

  const worker = async () => {
    while (todo.length) {
      const c = todo.shift()!;
      try {
        const notes = [c.name, c.docNumber ? `CNPJ/CPF: ${c.docNumber}` : '', `Fechamento da competência ${competence}`].filter(Boolean).join('\n');
        const task = await createTodoTask(list.id, { title: taskTitle(c), notes, due });
        for (const step of cfg.items) await addChecklistItem(list.id, task.id, step);
      } catch (e: any) {
        failed.push({ name: taskTitle(c), error: e?.message || String(e) });
      }
      onProgress?.(++done, total);
    }
  };
  // poucos em paralelo: a Microsoft limita requisições por minuto
  await Promise.all([worker(), worker(), worker()]);
  return { competence, list, created: total - failed.length, skipped: companies.length - total, failed };
}

/** Rodada automática: só uma aba por vez (Web Locks) e uma vez por competência. */
export async function maybeRunClosingAuto(onResult: (r: ClosingResult) => void) {
  const cfg = await loadClosingConfig();
  if (!cfg.enabled) return;
  const now = new Date();
  if (now.getDate() < cfg.day) return;
  const comp = previousCompetence(now);
  if ((await loadClosingDone()) === comp) return;
  const run = async () => {
    if ((await loadClosingDone()) === comp) return; // outra aba acabou de fazer
    const r = await runClosing(cfg, comp);
    if (!r.failed.length) await saveClosingDone(comp);
    onResult(r);
  };
  const locks = (navigator as any).locks;
  if (locks?.request) await locks.request('todo-closing', { ifAvailable: true }, async (lock: any) => { if (lock) await run(); });
  else await run();
}

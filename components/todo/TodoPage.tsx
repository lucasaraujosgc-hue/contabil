import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ListTodo, Loader2, RefreshCw, ExternalLink, LogOut, Plus, Star, Trash2, Pencil, Bell,
  CheckCircle2, Circle, MessageCircle, Search, ChevronDown, ChevronRight, X, Settings as SettingsIcon,
  ListChecks, CalendarCheck,
} from 'lucide-react';
import {
  TodoList, TodoTask, listTodoLists, listTodoTasks, defaultList, createTodoTask, completeTodoTask,
  updateTodoTask, deleteTodoTask, connectTodo, disconnectTodo, dueDateOf, reminderOf, notesOf,
  chatLinkOf, todayStr, toLocalDate, todoWebUrl, TodoLoginRequired, onTodoChanged, friendlyMsError,
  ChecklistItem, listChecklist, setChecklistItem,
} from '../../services/msTodo';
import ClosingModal from './ClosingModal';
import { openChat, navigateTo } from '../../services/appNav';
import { auth } from '../../services/api';
import TodoTaskModal, { rememberList, rememberedList } from './TodoTaskModal';
import { useTodoStatus } from './useTodoStatus';

interface Props {
  compact?: boolean;     // versão gaveta (Kanban)
  onClose?: () => void;
}

const fmtDate = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(y, m - 1, day);
  const wk = dt.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  return `${wk}, ${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
};

type Section = { key: string; label: string; cls: string; tasks: TodoTask[] };

const TodoPage: React.FC<Props> = ({ compact, onClose }) => {
  const { configured, account, connected, checking } = useTodoStatus();
  const isAdmin = auth.getAgent()?.role === 'admin';

  const [lists, setLists] = useState<TodoList[]>([]);
  const [listId, setListId] = useState<string>('');
  const [tasks, setTasks] = useState<TodoTask[]>([]);
  const [done, setDone] = useState<TodoTask[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [needLogin, setNeedLogin] = useState(false);
  const [q, setQ] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDue, setNewDue] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<TodoTask | null>(null);
  const [creating, setCreating] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [steps, setSteps] = useState<Record<string, ChecklistItem[] | null>>({});   // null = carregando
  const [closingOpen, setClosingOpen] = useState(false);

  const toggleSteps = async (t: TodoTask) => {
    if (t.id in steps) { setSteps((s) => { const n = { ...s }; delete n[t.id]; return n; }); return; }
    setSteps((s) => ({ ...s, [t.id]: null }));
    try { const items = await listChecklist(listId, t.id); setSteps((s) => (t.id in s ? { ...s, [t.id]: items } : s)); }
    catch (e) { handleErr(e); setSteps((s) => { const n = { ...s }; delete n[t.id]; return n; }); }
  };
  const checkStep = async (t: TodoTask, it: ChecklistItem) => {
    const v = !it.isChecked;
    setSteps((s) => ({ ...s, [t.id]: (s[t.id] || []).map((x) => (x.id === it.id ? { ...x, isChecked: v } : x)) }));
    try { await setChecklistItem(listId, t.id, it.id, v); }
    catch (e) { handleErr(e); setSteps((s) => ({ ...s, [t.id]: (s[t.id] || []).map((x) => (x.id === it.id ? { ...x, isChecked: !v } : x)) })); }
  };
  const busy = useRef(false);

  const handleErr = (e: any) => {
    if (e instanceof TodoLoginRequired) { setNeedLogin(true); return; }
    setError(e?.message || 'Falha ao falar com o Microsoft To Do.');
  };

  const loadLists = async () => {
    try {
      const ls = await listTodoLists();
      setLists(ls);
      setNeedLogin(false);
      const remembered = rememberedList();
      const pick = (listId && ls.some((l) => l.id === listId)) ? listId
        : (remembered && ls.some((l) => l.id === remembered)) ? remembered
        : (defaultList(ls)?.id || '');
      setListId(pick);
      return pick;
    } catch (e) { handleErr(e); return ''; }
  };

  const loadTasks = async (id = listId) => {
    if (!id || busy.current) return;
    busy.current = true; setLoading(true); setError('');
    try {
      setTasks(await listTodoTasks(id));
      setDone(null);
      if (showDone) setDone(await listTodoTasks(id, { completed: true, max: 100 }));
    } catch (e) { handleErr(e); }
    finally { busy.current = false; setLoading(false); }
  };

  useEffect(() => {
    if (!connected) return;
    (async () => { setLoading(true); const id = await loadLists(); setLoading(false); if (id) loadTasks(id); })();
  }, [connected]);

  useEffect(() => { if (listId && connected) { rememberList(listId); loadTasks(listId); } }, [listId]);

  // outra parte do sistema criou/alterou tarefa (ex.: pelo Kanban) → recarrega
  useEffect(() => {
    let t: any;
    const off = onTodoChanged(() => { clearTimeout(t); t = setTimeout(() => loadTasks(), 600); });
    return () => { off(); clearTimeout(t); };
  }, [listId, showDone]);

  // recarrega ao voltar para a aba (tarefas feitas no celular aparecem)
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && connected) loadTasks(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [connected, listId, showDone]);

  const toggleDone = async () => {
    const next = !showDone;
    setShowDone(next);
    if (next && done === null && listId) {
      try { setDone(await listTodoTasks(listId, { completed: true, max: 100 })); } catch (e) { handleErr(e); }
    }
  };

  const quickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !listId) return;
    setAdding(true);
    try {
      const t = await createTodoTask(listId, { title: newTitle, due: newDue || null });
      setTasks((p) => [t, ...p]);
      setNewTitle(''); setNewDue('');
    } catch (err) { handleErr(err); }
    finally { setAdding(false); }
  };

  const setDoneState = async (t: TodoTask, value: boolean) => {
    // otimista: some da lista na hora; volta se falhar
    if (value) { setTasks((p) => p.filter((x) => x.id !== t.id)); setDone((p) => (p ? [{ ...t, status: 'completed' }, ...p] : p)); }
    else { setDone((p) => (p ? p.filter((x) => x.id !== t.id) : p)); setTasks((p) => [{ ...t, status: 'notStarted' }, ...p]); }
    try { await completeTodoTask(listId, t.id, value); }
    catch (e) { handleErr(e); loadTasks(); }
  };

  const toggleStar = async (t: TodoTask) => {
    const importance = t.importance === 'high' ? 'normal' : 'high';
    setTasks((p) => p.map((x) => (x.id === t.id ? { ...x, importance } : x)));
    try { await updateTodoTask(listId, t.id, { importance }); } catch (e) { handleErr(e); loadTasks(); }
  };

  const remove = async (t: TodoTask) => {
    if (!confirm(`Excluir a tarefa "${t.title}"?`)) return;
    setTasks((p) => p.filter((x) => x.id !== t.id));
    setDone((p) => (p ? p.filter((x) => x.id !== t.id) : p));
    try { await deleteTodoTask(listId, t.id); } catch (e) { handleErr(e); loadTasks(); }
  };

  const postpone = async (t: TodoTask) => {
    const d = new Date(); d.setDate(d.getDate() + 1);
    const due = toLocalDate(d);
    setTasks((p) => p.map((x) => (x.id === t.id ? { ...x, dueDateTime: { dateTime: `${due}T00:00:00`, timeZone: 'UTC' } } : x)));
    try { await updateTodoTask(listId, t.id, { due }); } catch (e) { handleErr(e); loadTasks(); }
  };

  const sections: Section[] = useMemo(() => {
    const today = todayStr();
    const in7 = (() => { const d = new Date(); d.setDate(d.getDate() + 7); return toLocalDate(d); })();
    const term = q.trim().toLowerCase();
    const visible = tasks.filter((t) => !term || t.title.toLowerCase().includes(term) || notesOf(t).toLowerCase().includes(term));
    const byDue = (a: TodoTask, b: TodoTask) => (dueDateOf(a) || '9999').localeCompare(dueDateOf(b) || '9999')
      || (b.importance === 'high' ? 1 : 0) - (a.importance === 'high' ? 1 : 0);
    const pick = (fn: (d: string | null) => boolean) => visible.filter((t) => fn(dueDateOf(t))).sort(byDue);
    return [
      { key: 'late', label: 'Atrasadas', cls: 'text-red-600', tasks: pick((d) => !!d && d < today) },
      { key: 'today', label: 'Hoje', cls: 'text-blue-600', tasks: pick((d) => d === today) },
      { key: 'week', label: 'Próximos 7 dias', cls: 'text-gray-700', tasks: pick((d) => !!d && d > today && d <= in7) },
      { key: 'later', label: 'Depois', cls: 'text-gray-500', tasks: pick((d) => !!d && d > in7) },
      { key: 'none', label: 'Sem prazo', cls: 'text-gray-500', tasks: visible.filter((t) => !dueDateOf(t)).sort((a, b) => (b.importance === 'high' ? 1 : 0) - (a.importance === 'high' ? 1 : 0)) },
    ];
  }, [tasks, q]);

  const today = todayStr();

  // função (não componente) para as linhas não remontarem a cada render
  const renderRow = (t: TodoTask, isDone = false) => {
    const due = dueDateOf(t);
    const rem = reminderOf(t);
    const chatId = chatLinkOf(t);
    const notes = notesOf(t).replace(/\n?Conversa no sistema:.*$/s, '').trim();
    return (
      <div key={t.id} className="group flex items-start gap-3 px-3 py-2.5 hover:bg-slate-50 rounded-lg">
        <button onClick={() => setDoneState(t, !isDone)} title={isDone ? 'Reabrir' : 'Concluir'}
          className={`mt-0.5 shrink-0 ${isDone ? 'text-green-600' : 'text-gray-300 hover:text-green-600'}`}>
          {isDone ? <CheckCircle2 className="w-5 h-5" /> : <Circle className="w-5 h-5" />}
        </button>
        <div className="flex-1 min-w-0 cursor-pointer" onClick={() => !isDone && setEditing(t)}>
          <p className={`text-sm ${isDone ? 'line-through text-gray-400' : 'text-gray-800'} ${t.importance === 'high' && !isDone ? 'font-semibold' : ''}`}>{t.title}</p>
          {notes && !compact && <p className="text-xs text-gray-500 truncate">{notes}</p>}
          <div className="flex flex-wrap items-center gap-1.5 mt-1 empty:hidden">
            {due && !isDone && (
              <span className={`text-[11px] px-1.5 py-0.5 rounded ${due < today ? 'bg-red-50 text-red-700' : due === today ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                {due === today ? 'Hoje' : fmtDate(due)}
              </span>
            )}
            {rem && !isDone && (
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 flex items-center gap-1">
                <Bell className="w-3 h-3" /> {rem.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
            {chatId && (
              <button onClick={(e) => { e.stopPropagation(); onClose?.(); openChat(chatId); }}
                className="text-[11px] px-1.5 py-0.5 rounded bg-green-50 text-green-700 hover:bg-green-100 flex items-center gap-1">
                <MessageCircle className="w-3 h-3" /> Abrir conversa
              </button>
            )}
          </div>
          {t.id in steps && (
            <div className="mt-2 space-y-1" onClick={(e) => e.stopPropagation()}>
              {steps[t.id] === null ? <Loader2 className="w-3.5 h-3.5 animate-spin text-gray-400" />
                : !steps[t.id]!.length ? <p className="text-xs text-gray-400">Sem passos.</p>
                : steps[t.id]!.map((it) => (
                  <label key={it.id} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                    <input type="checkbox" checked={it.isChecked} onChange={() => checkStep(t, it)} />
                    <span className={it.isChecked ? 'line-through text-gray-400' : ''}>{it.displayName}</span>
                  </label>
                ))}
              {steps[t.id] && steps[t.id]!.length > 0 && (
                <p className="text-[11px] text-gray-400">{steps[t.id]!.filter((x) => x.isChecked).length}/{steps[t.id]!.length} feitos</p>
              )}
            </div>
          )}
        </div>
        {!isDone && (
          <div className="flex items-center gap-0.5 shrink-0">
            {due && due <= today && (
              <button onClick={() => postpone(t)} title="Adiar para amanhã"
                className="opacity-0 group-hover:opacity-100 text-[11px] px-1.5 py-0.5 rounded text-gray-500 hover:bg-gray-200">+1 dia</button>
            )}
            <button onClick={() => toggleSteps(t)} title="Passos (checklist)" className={`p-1 ${t.id in steps ? 'text-blue-600' : 'opacity-0 group-hover:opacity-100 text-gray-400 hover:text-blue-600'}`}><ListChecks className="w-3.5 h-3.5" /></button>
            <button onClick={() => setEditing(t)} title="Editar" className="opacity-0 group-hover:opacity-100 p-1 text-gray-400 hover:text-blue-600"><Pencil className="w-3.5 h-3.5" /></button>
            <button onClick={() => remove(t)} title="Excluir" className="opacity-0 group-hover:opacity-100 p-1 text-gray-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
            <button onClick={() => toggleStar(t)} title="Importante" className={`p-1 ${t.importance === 'high' ? 'text-amber-500' : 'text-gray-300 hover:text-amber-400'}`}>
              <Star className="w-4 h-4" fill={t.importance === 'high' ? 'currentColor' : 'none'} />
            </button>
          </div>
        )}
      </div>
    );
  };

  // ── estados sem lista ──────────────────────────────────────────────────────
  const shell = (children: React.ReactNode) => (
    <div className={compact ? 'p-4' : 'max-w-3xl mx-auto'}>
      {compact && onClose && (
        <div className="flex items-center justify-between mb-3">
          <span className="font-semibold text-gray-800 flex items-center gap-2"><ListTodo className="w-5 h-5 text-blue-600" /> Tarefas</span>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
      )}
      {!compact && (
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2 mb-6"><ListTodo className="w-6 h-6 text-blue-600" /> Tarefas <span className="text-sm font-normal text-gray-400">Microsoft To Do</span></h1>
      )}
      {children}
    </div>
  );

  if (checking) return shell(<div className="flex justify-center p-10"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>);

  if (!configured) return shell(
    <div className="bg-white border rounded-xl p-6 text-sm text-gray-600 space-y-3">
      <p className="font-semibold text-gray-800">A integração com o Microsoft To Do ainda não foi configurada.</p>
      <p>As tarefas agora ficam no seu Microsoft To Do (celular, Outlook e Windows sincronizados). Para ligar, o administrador registra o sistema na Microsoft uma única vez e cola o <b>Client ID</b> nas configurações.</p>
      {isAdmin
        ? <button onClick={() => { onClose?.(); navigateTo('settings'); }} className="inline-flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700"><SettingsIcon className="w-4 h-4" /> Configurar agora</button>
        : <p className="text-gray-500">Peça ao administrador para configurar em <b>Usuário → Microsoft To Do</b>.</p>}
    </div>
  );

  if (!connected || needLogin) return shell(
    <div className="bg-white border rounded-xl p-8 text-center space-y-4">
      <ListTodo className="w-12 h-12 mx-auto text-blue-500" />
      <div>
        <p className="font-semibold text-gray-800">{needLogin ? 'Sua conexão com a Microsoft expirou' : 'Conecte seu Microsoft To Do'}</p>
        <p className="text-sm text-gray-500 mt-1">Cada pessoa usa a própria conta Microsoft. Nada fica salvo no servidor do sistema.</p>
      </div>
      <button onClick={async () => { setError(''); try { await connectTodo(); setNeedLogin(false); } catch (e: any) { setError(friendlyMsError(e)); } }}
        className="inline-flex items-center gap-2 bg-blue-600 text-white px-5 py-2.5 rounded-lg hover:bg-blue-700 font-medium">
        Entrar com a Microsoft
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );

  const current = lists.find((l) => l.id === listId);
  const openCount = tasks.length;

  return (
    <div className={compact ? 'flex flex-col h-full' : 'max-w-3xl mx-auto'}>
      {/* topo */}
      <div className={`flex flex-wrap items-center gap-2 ${compact ? 'px-4 py-3 border-b' : 'mb-4'}`}>
        {!compact && <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2 mr-2"><ListTodo className="w-6 h-6 text-blue-600" /> Tarefas</h1>}
        <select value={listId} onChange={(e) => setListId(e.target.value)} className="text-sm border rounded-lg px-2 py-1.5 bg-white outline-none focus:border-blue-500 max-w-[200px]">
          {lists.map((l) => <option key={l.id} value={l.id}>{l.displayName}</option>)}
        </select>
        <span className="text-xs text-gray-400">{openCount} aberta(s)</span>
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => loadTasks()} title="Atualizar" className="p-2 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {!compact && (
            <button onClick={() => setClosingOpen(true)} title="Fechamento mensal: lista do mês com uma tarefa por empresa"
              className="flex items-center gap-1.5 text-sm px-3 py-1.5 border rounded-lg bg-white text-gray-700 hover:border-blue-400 hover:text-blue-700"><CalendarCheck className="w-4 h-4" /> Fechamento</button>
          )}
          <a href={todoWebUrl(account?.username)} target="_blank" rel="noreferrer" title="Abrir o Microsoft To Do" className="p-2 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg"><ExternalLink className="w-4 h-4" /></a>
          {!compact && (
            <button onClick={() => { if (confirm('Desconectar sua conta Microsoft deste navegador?')) disconnectTodo(); }} title={`Conectado como ${account?.username}. Clique para desconectar.`}
              className="p-2 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-lg"><LogOut className="w-4 h-4" /></button>
          )}
          {compact && onClose && <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>}
        </div>
      </div>

      <div className={compact ? 'flex-1 overflow-y-auto px-2 pb-4' : ''}>
        {/* adicionar rápido */}
        <form onSubmit={quickAdd} className={`flex items-center gap-2 bg-white border rounded-xl px-3 py-2 shadow-sm ${compact ? 'mx-2 my-3' : 'mb-4'}`}>
          <Plus className="w-5 h-5 text-blue-600 shrink-0" />
          <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder={`Adicionar em "${current?.displayName || 'Tarefas'}" — Enter para salvar`}
            className="flex-1 text-sm outline-none py-1 min-w-0" />
          <input type="date" value={newDue} onChange={(e) => setNewDue(e.target.value)} title="Prazo" className="text-xs border rounded px-1.5 py-1 text-gray-600 outline-none w-[120px]" />
          <button type="button" onClick={() => setCreating(true)} title="Mais opções (lembrete, observações)" className="text-xs text-gray-500 hover:text-blue-600 px-1">mais…</button>
          <button type="submit" disabled={adding || !newTitle.trim()} className="bg-blue-600 text-white text-xs font-semibold px-3 py-1.5 rounded-md disabled:opacity-40">
            {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Adicionar'}
          </button>
        </form>

        {!compact && (
          <div className="relative mb-3">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar tarefa…" className="w-full pl-9 pr-3 py-2 text-sm border rounded-lg outline-none focus:border-blue-500 bg-white" />
          </div>
        )}

        {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3 mx-2">{error}</p>}

        {loading && !tasks.length ? (
          <div className="flex justify-center p-10"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>
        ) : (
          <div className="space-y-3">
            {sections.filter((s) => s.tasks.length).map((s) => (
              <div key={s.key} className="bg-white border rounded-xl">
                <button onClick={() => setCollapsed((c) => ({ ...c, [s.key]: !c[s.key] }))} className="w-full flex items-center gap-2 px-3 py-2 text-xs font-bold uppercase tracking-wide">
                  {collapsed[s.key] ? <ChevronRight className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                  <span className={s.cls}>{s.label}</span>
                  <span className="text-gray-400 font-normal">{s.tasks.length}</span>
                </button>
                {!collapsed[s.key] && <div className="pb-1">{s.tasks.map((t) => renderRow(t))}</div>}
              </div>
            ))}
            {!sections.some((s) => s.tasks.length) && (
              <div className="text-center text-sm text-gray-400 py-10">{q ? 'Nenhuma tarefa encontrada.' : 'Nada pendente nesta lista. 🎉'}</div>
            )}

            <div className="bg-white border rounded-xl">
              <button onClick={toggleDone} className="w-full flex items-center gap-2 px-3 py-2 text-xs font-bold uppercase tracking-wide text-gray-500">
                {showDone ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronRight className="w-4 h-4 text-gray-400" />}
                Concluídas {done && <span className="font-normal text-gray-400">{done.length}</span>}
              </button>
              {showDone && (done === null
                ? <div className="flex justify-center p-4"><Loader2 className="w-4 h-4 animate-spin text-gray-400" /></div>
                : <div className="pb-1">{done.slice(0, 50).map((t) => renderRow(t, true))}</div>)}
            </div>
          </div>
        )}
      </div>

      {closingOpen && <ClosingModal onClose={() => setClosingOpen(false)} onDone={async (r) => { const ls = await listTodoLists().catch(() => lists); setLists(ls); setListId(r.list.id); }} />}
      {editing && (
        <TodoTaskModal editing={{ listId, task: editing }} onClose={() => setEditing(null)}
          onSaved={(t) => setTasks((p) => p.map((x) => (x.id === t.id ? t : x)))} />
      )}
      {creating && (
        <TodoTaskModal draft={{ listId, title: newTitle, due: newDue || null }} onClose={() => setCreating(false)}
          onSaved={(t, lid) => { setNewTitle(''); setNewDue(''); if (lid === listId) setTasks((p) => [t, ...p]); }} />
      )}
    </div>
  );
};

export default TodoPage;

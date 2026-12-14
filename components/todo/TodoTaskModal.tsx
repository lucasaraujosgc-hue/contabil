import React, { useEffect, useState } from 'react';
import { X, Loader2, Star, ListTodo, Bell, MessageCircle } from 'lucide-react';
import {
  TodoList, TodoTask, NewTask, listTodoLists, defaultList, createTodoTask, updateTodoTask,
  dueDateOf, reminderOf, notesOf, toLocalDate, connectTodo, TodoLoginRequired, isTodoConfigured, friendlyMsError,
} from '../../services/msTodo';
import { auth } from '../../services/api';

export interface TodoDraft extends Partial<NewTask> {
  listId?: string;
}

interface Props {
  draft?: TodoDraft | null;                       // criar
  editing?: { listId: string; task: TodoTask } | null; // editar
  onClose: () => void;
  onSaved?: (t: TodoTask, listId: string) => void;
}

const lastListKey = () => `ms_todo_list_${auth.getAgent()?.id ?? 'anon'}`;
export const rememberList = (id: string) => localStorage.setItem(lastListKey(), id);
export const rememberedList = () => localStorage.getItem(lastListKey());

const addDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return toLocalDate(d); };
const nextMonday = () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return toLocalDate(d); };
const localDateTime = (d: Date) => `${toLocalDate(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

const TodoTaskModal: React.FC<Props> = ({ draft, editing, onClose, onSaved }) => {
  const isEdit = !!editing;
  const [lists, setLists] = useState<TodoList[]>([]);
  const [listId, setListId] = useState(editing?.listId || draft?.listId || '');
  const [title, setTitle] = useState(editing?.task.title || draft?.title || '');
  const [notes, setNotes] = useState(editing ? notesOf(editing.task) : (draft?.notes || ''));
  const [due, setDue] = useState(editing ? (dueDateOf(editing.task) || '') : (draft?.due || ''));
  const [reminder, setReminder] = useState(() => {
    if (editing) { const r = reminderOf(editing.task); return r ? localDateTime(r) : ''; }
    return draft?.reminder || '';
  });
  const [important, setImportant] = useState((editing?.task.importance || draft?.importance) === 'high');
  const [loadingLists, setLoadingLists] = useState(!isEdit);
  const [needLogin, setNeedLogin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadLists = async () => {
    setLoadingLists(true); setError('');
    try {
      const ls = await listTodoLists();
      setLists(ls);
      setNeedLogin(false);
      if (!listId) {
        const remembered = rememberedList();
        setListId((remembered && ls.some((l) => l.id === remembered)) ? remembered : (defaultList(ls)?.id || ''));
      }
    } catch (e: any) {
      if (e instanceof TodoLoginRequired) setNeedLogin(true);
      else setError(e.message || 'Falha ao carregar as listas.');
    } finally { setLoadingLists(false); }
  };

  useEffect(() => { if (!isEdit) loadLists(); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!title.trim() || !listId) return;
    setSaving(true); setError('');
    try {
      let t: TodoTask;
      if (editing) {
        t = await updateTodoTask(editing.listId, editing.task.id, {
          title, notes, due: due || null, reminder: reminder || null, importance: important ? 'high' : 'normal',
        });
      } else {
        t = await createTodoTask(listId, {
          title, notes, due: due || null, reminder: reminder || null,
          importance: important ? 'high' : 'normal', link: draft?.link || null,
        });
        rememberList(listId);
      }
      onSaved?.(t, editing?.listId || listId);
      onClose();
    } catch (err: any) {
      setError(err instanceof TodoLoginRequired ? 'Sua conexão com a Microsoft expirou — clique em "Conectar" e tente de novo.' : (err.message || 'Falha ao salvar.'));
      if (err instanceof TodoLoginRequired) setNeedLogin(true);
    } finally { setSaving(false); }
  };

  const chip = (active: boolean) =>
    `text-xs px-2 py-1 rounded-md border transition ${active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 hover:border-blue-400'}`;

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-xl shadow-2xl w-full max-w-lg flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-gray-800 flex items-center gap-2">
            <ListTodo className="w-5 h-5 text-blue-600" /> {isEdit ? 'Editar tarefa' : 'Nova tarefa no Microsoft To Do'}
          </h3>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {!isTodoConfigured() ? (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
              O Microsoft To Do ainda não foi configurado. O administrador precisa informar o Client ID em <b>Usuário → Microsoft To Do</b>.
            </p>
          ) : needLogin ? (
            <div className="text-sm bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-center justify-between gap-3">
              <span className="text-blue-800">Conecte sua conta Microsoft para criar tarefas.</span>
              <button type="button" onClick={async () => { try { await connectTodo(); await loadLists(); } catch (e: any) { setError(friendlyMsError(e)); } }}
                className="bg-blue-600 text-white text-xs font-semibold px-3 py-1.5 rounded-md hover:bg-blue-700 shrink-0">Conectar</button>
            </div>
          ) : null}

          <div>
            <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="O que precisa ser feito?"
              className="w-full text-base font-medium border-b-2 border-gray-200 focus:border-blue-500 outline-none py-1.5" />
          </div>

          {!isEdit && (
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-gray-500 w-16">Lista</label>
              {loadingLists ? <Loader2 className="w-4 h-4 animate-spin text-gray-400" /> : (
                <select value={listId} onChange={(e) => setListId(e.target.value)} disabled={!lists.length}
                  className="flex-1 text-sm border rounded-md px-2 py-1.5 bg-white outline-none focus:border-blue-500">
                  {!lists.length && <option value="">—</option>}
                  {lists.map((l) => <option key={l.id} value={l.id}>{l.displayName}</option>)}
                </select>
              )}
            </div>
          )}

          <div className="flex items-start gap-2">
            <label className="text-xs font-semibold text-gray-500 w-16 pt-1.5">Prazo</label>
            <div className="flex-1 flex flex-wrap items-center gap-1.5">
              <button type="button" className={chip(due === addDays(0))} onClick={() => setDue(addDays(0))}>Hoje</button>
              <button type="button" className={chip(due === addDays(1))} onClick={() => setDue(addDays(1))}>Amanhã</button>
              <button type="button" className={chip(due === nextMonday())} onClick={() => setDue(nextMonday())}>Próx. segunda</button>
              <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="text-xs border rounded-md px-2 py-1 outline-none focus:border-blue-500" />
              {due && <button type="button" onClick={() => setDue('')} className="text-xs text-gray-400 hover:text-red-500">limpar</button>}
            </div>
          </div>

          <div className="flex items-start gap-2">
            <label className="text-xs font-semibold text-gray-500 w-16 pt-1.5 flex items-center gap-1"><Bell className="w-3 h-3" />Lembrar</label>
            <div className="flex-1 flex flex-wrap items-center gap-1.5">
              <button type="button" className={chip(false)} onClick={() => setReminder(localDateTime(new Date(Date.now() + 3600e3)))}>Em 1h</button>
              <button type="button" className={chip(false)} onClick={() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); setReminder(localDateTime(d)); }}>Amanhã 9h</button>
              <input type="datetime-local" value={reminder} onChange={(e) => setReminder(e.target.value)} className="text-xs border rounded-md px-2 py-1 outline-none focus:border-blue-500" />
              {reminder && <button type="button" onClick={() => setReminder('')} className="text-xs text-gray-400 hover:text-red-500">limpar</button>}
            </div>
          </div>

          <div>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="Observações (opcional)"
              className="w-full text-sm border rounded-lg px-3 py-2 outline-none focus:border-blue-500 resize-y" />
            {draft?.link && !isEdit && (
              <p className="text-[11px] text-gray-500 mt-1 flex items-center gap-1">
                <MessageCircle className="w-3 h-3" /> A tarefa terá um link que abre esta conversa no sistema.
              </p>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
            <button type="button" onClick={() => setImportant(!important)} className={important ? 'text-amber-500' : 'text-gray-300 hover:text-amber-400'}>
              <Star className="w-5 h-5" fill={important ? 'currentColor' : 'none'} />
            </button>
            Importante
          </label>

          {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t bg-gray-50 rounded-b-xl">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancelar</button>
          <button type="submit" disabled={saving || !title.trim() || (!isEdit && !listId)}
            className="px-4 py-2 text-sm font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} {isEdit ? 'Salvar' : 'Criar tarefa'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default TodoTaskModal;

import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, Trash2, Loader2, Zap, Search, Lock } from 'lucide-react';
import {
  QuickReply, loadQuickReplies, saveQuickReply, deleteQuickReply, onQuickRepliesChanged,
  getCachedQuickReplies, renderQuickReply, VARIABLES,
} from '../../services/quickReplies';
import { auth } from '../../services/api';

interface Props {
  initialShortcut?: string;
  onClose: () => void;
}

type Draft = { id?: number; shortcut: string; title: string; body: string; shared: boolean };
const EMPTY: Draft = { shortcut: '', title: '', body: '', shared: false };

const SAMPLE = { contactName: 'Maria Souza', company: { name: 'Padaria Sol Nascente LTDA', nickname: 'Padaria Sol', docNumber: '12.345.678/0001-90' }, agentName: 'Você' };

const QuickRepliesManager: React.FC<Props> = ({ initialShortcut, onClose }) => {
  const isAdmin = auth.getAgent()?.role === 'admin';
  const [list, setList] = useState<QuickReply[]>(getCachedQuickReplies() || []);
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState<Draft | null>(initialShortcut !== undefined ? { ...EMPTY, shortcut: initialShortcut, shared: isAdmin } : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    loadQuickReplies(true).then(setList).catch((e) => setError(e.message));
    return onQuickRepliesChanged(() => setList(getCachedQuickReplies() || []));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const canEdit = (r: QuickReply) => (r.shared ? isAdmin : r.mine);
  const term = q.trim().toLowerCase();
  const visible = list.filter((r) => !term || r.shortcut.includes(term) || r.title.toLowerCase().includes(term) || r.body.toLowerCase().includes(term));

  const insertVar = (key: string) => {
    if (!draft) return;
    const ta = bodyRef.current;
    const token = `{${key}}`;
    const start = ta?.selectionStart ?? draft.body.length;
    const end = ta?.selectionEnd ?? draft.body.length;
    const body = draft.body.slice(0, start) + token + draft.body.slice(end);
    setDraft({ ...draft, body });
    requestAnimationFrame(() => { ta?.focus(); ta?.setSelectionRange(start + token.length, start + token.length); });
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true); setError('');
    try {
      await saveQuickReply(draft);
      setDraft(null);
    } catch (e: any) { setError(e.message || 'Falha ao salvar.'); }
    finally { setSaving(false); }
  };

  const remove = async (r: QuickReply) => {
    if (!confirm(`Apagar a resposta /${r.shortcut}?`)) return;
    try { await deleteQuickReply(r.id); if (draft?.id === r.id) setDraft(null); }
    catch (e: any) { setError(e.message); }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl shadow-2xl w-full max-w-4xl h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-gray-800 flex items-center gap-2"><Zap className="w-5 h-5 text-amber-500" /> Respostas prontas</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 flex min-h-0 flex-col md:flex-row">
          {/* lista */}
          <div className="md:w-80 border-b md:border-b-0 md:border-r flex flex-col min-h-0 max-h-[35vh] md:max-h-none">
            <div className="p-3 flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…" className="w-full pl-8 pr-2 py-1.5 text-sm border rounded-lg outline-none focus:border-blue-500" />
              </div>
              <button onClick={() => { setDraft({ ...EMPTY, shared: isAdmin }); setError(''); }} className="bg-blue-600 text-white rounded-lg px-2.5 hover:bg-blue-700" title="Nova resposta"><Plus className="w-4 h-4" /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-2">
              {visible.map((r) => (
                <button key={r.id} onClick={() => { setDraft({ id: r.id, shortcut: r.shortcut, title: r.title, body: r.body, shared: r.shared }); setError(''); }}
                  className={`w-full text-left px-3 py-2 rounded-lg mb-0.5 ${draft?.id === r.id ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                  <div className="flex items-center gap-2 text-sm">
                    <b className="text-blue-700">/{r.shortcut}</b>
                    <span className="truncate text-gray-700">{r.title}</span>
                    {!canEdit(r) && <Lock className="w-3 h-3 text-gray-300 ml-auto shrink-0" />}
                  </div>
                  <div className="text-xs text-gray-500 truncate">{r.body}</div>
                </button>
              ))}
              {!visible.length && <p className="text-center text-sm text-gray-400 py-6">Nenhuma resposta.</p>}
            </div>
          </div>

          {/* edição */}
          <div className="flex-1 overflow-y-auto p-5 min-h-0">
            {!draft ? (
              <div className="h-full flex flex-col items-center justify-center text-center text-sm text-gray-500 gap-2">
                <Zap className="w-10 h-10 text-amber-400" />
                <p>No chat, digite <b>/</b> e o atalho (ex.: <b>/das</b>) para inserir a resposta.</p>
                <p>As variáveis entre chaves viram o nome do cliente, a empresa, a competência…</p>
              </div>
            ) : (() => {
              const locked = draft.id !== undefined && !canEdit(list.find((r) => r.id === draft.id) || ({ shared: draft.shared, mine: !draft.shared } as QuickReply));
              return (
                <div className="space-y-4">
                  <div className="flex gap-3">
                    <div className="w-40">
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Atalho</label>
                      <div className="flex items-center border rounded-lg px-2 focus-within:border-blue-500">
                        <span className="text-gray-400">/</span>
                        <input value={draft.shortcut} disabled={locked} onChange={(e) => setDraft({ ...draft, shortcut: e.target.value.replace(/^\//, '') })}
                          placeholder="das" className="flex-1 min-w-0 py-1.5 outline-none text-sm disabled:bg-white" />
                      </div>
                    </div>
                    <div className="flex-1">
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Título (opcional)</label>
                      <input value={draft.title} disabled={locked} onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                        placeholder="Envio do DAS" className="w-full border rounded-lg px-2 py-1.5 text-sm outline-none focus:border-blue-500" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">Texto</label>
                    <textarea ref={bodyRef} value={draft.body} disabled={locked} onChange={(e) => setDraft({ ...draft, body: e.target.value })} rows={6}
                      placeholder="{saudacao}, {primeiro_nome}! Segue a guia do DAS da competência {competencia}."
                      className="w-full border rounded-lg px-3 py-2 text-sm outline-none focus:border-blue-500 resize-y" />
                    {!locked && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {VARIABLES.map((v) => (
                          <button key={v.key} type="button" title={v.help} onClick={() => insertVar(v.key)}
                            className="text-[11px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 hover:bg-blue-50 hover:text-blue-700">{`{${v.key}}`}</button>
                        ))}
                      </div>
                    )}
                  </div>
                  {draft.body.trim() && (
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Prévia (exemplo)</label>
                      <div className="bg-[#dcf8c6] rounded-lg px-3 py-2 text-sm text-gray-800 whitespace-pre-wrap max-w-md">{renderQuickReply(draft.body, SAMPLE)}</div>
                    </div>
                  )}
                  {isAdmin && draft.id === undefined && (
                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <input type="checkbox" checked={draft.shared} onChange={(e) => setDraft({ ...draft, shared: e.target.checked })} />
                      Do escritório (todos os colaboradores podem usar)
                    </label>
                  )}
                  {locked && <p className="text-xs text-gray-500 flex items-center gap-1"><Lock className="w-3 h-3" /> Resposta do escritório — só o administrador edita.</p>}
                  {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
                  {!locked && (
                    <div className="flex items-center gap-2">
                      <button onClick={save} disabled={saving || !draft.shortcut.trim() || !draft.body.trim()}
                        className="bg-blue-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2">
                        {saving && <Loader2 className="w-4 h-4 animate-spin" />} {draft.id ? 'Salvar' : 'Criar resposta'}
                      </button>
                      <button onClick={() => setDraft(null)} className="text-sm text-gray-600 px-3 py-2 hover:bg-gray-100 rounded-lg">Cancelar</button>
                      {draft.id !== undefined && (
                        <button onClick={() => remove(list.find((r) => r.id === draft.id)!)} className="ml-auto text-sm text-red-600 px-3 py-2 hover:bg-red-50 rounded-lg flex items-center gap-1">
                          <Trash2 className="w-4 h-4" /> Apagar
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
};

export default QuickRepliesManager;

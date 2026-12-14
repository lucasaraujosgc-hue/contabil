import React, { useEffect, useState } from 'react';
import { X, Loader2, Plus, Trash2, CalendarCheck, CheckCircle2, AlertTriangle } from 'lucide-react';
import {
  ClosingConfig, DEFAULT_CLOSING, loadClosingConfig, saveClosingConfig, loadClosingDone, saveClosingDone,
  previousCompetence, runClosing, listNameFor, companiesFor, ClosingResult,
} from '../../services/todoClosing';
import { api, auth } from '../../services/api';
import { can } from '../../utils/perms';
import { Company, CompanyCategory } from '../../types';
import { friendlyMsError } from '../../services/msTodo';

interface Props { onClose: () => void; onDone?: (r: ClosingResult) => void }

const ClosingModal: React.FC<Props> = ({ onClose, onDone }) => {
  const canCompanies = can(auth.getAgent(), 'companies', 'view');
  const [cfg, setCfg] = useState<ClosingConfig | null>(null);
  const [lastDone, setLastDone] = useState<string | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [cats, setCats] = useState<CompanyCategory[]>([]);
  const [competence, setCompetence] = useState(previousCompetence());
  const [newItem, setNewItem] = useState('');
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ClosingResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    loadClosingConfig().then(setCfg).catch((e) => { setError(e.message); setCfg(DEFAULT_CLOSING); });
    loadClosingDone().then(setLastDone).catch(() => {});
    if (canCompanies) api.getCompanies().then(setCompanies).catch(() => {});
    api.getSettings().then((s: any) => setCats(s?.companyCategories || [])).catch(() => {});
  }, []);

  if (!cfg) return null;
  const set = (p: Partial<ClosingConfig>) => setCfg({ ...cfg, ...p });
  const count = companiesFor(companies, cfg).length;

  const save = async (close = true) => {
    setSaving(true); setError('');
    try { await saveClosingConfig(cfg); if (close) onClose(); }
    catch (e: any) { setError(e.message); }
    finally { setSaving(false); }
  };

  const runNow = async () => {
    if (!/^(0[1-9]|1[0-2])\/\d{4}$/.test(competence)) { setError('Competência inválida (MM/AAAA).'); return; }
    setError(''); setResult(null);
    try {
      await saveClosingConfig(cfg);
      setRunning({ done: 0, total: 0 });
      const r = await runClosing(cfg, competence, (done, total) => setRunning({ done, total }));
      if (!r.failed.length && competence === previousCompetence()) { await saveClosingDone(competence); setLastDone(competence); }
      setResult(r);
      onDone?.(r);
    } catch (e: any) { setError(friendlyMsError(e)); }
    finally { setRunning(null); }
  };

  const label = 'block text-xs font-semibold text-gray-500 mb-1';

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={() => !running && onClose()}>
      <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-gray-800 flex items-center gap-2"><CalendarCheck className="w-5 h-5 text-blue-600" /> Fechamento mensal no To Do</h3>
          <button onClick={onClose} disabled={!!running} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <p className="text-sm text-gray-600">
            Cria a lista <b>"{listNameFor(cfg, competence)}"</b> no seu Microsoft To Do com <b>uma tarefa por empresa</b> e os passos abaixo em cada uma.
            Se a lista já existe, só acrescenta as empresas que faltam.
          </p>
          {!canCompanies && (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Você não tem acesso à lista de Empresas — peça ao administrador para liberar "Empresas: ver".</p>
          )}

          <label className={`flex items-center justify-between gap-3 rounded-lg border p-4 cursor-pointer ${cfg.enabled ? 'bg-green-50 border-green-200' : 'bg-gray-50'}`}>
            <div>
              <p className="font-semibold text-gray-800">{cfg.enabled ? 'Criar sozinho todo mês' : 'Criação automática desligada'}</p>
              <p className="text-xs text-gray-500">No dia {cfg.day} de cada mês, na primeira vez que você abrir o sistema conectado ao To Do. Último criado: {lastDone || 'nenhum'}.</p>
            </div>
            <input type="checkbox" className="w-5 h-5" checked={cfg.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>Criar no dia</label>
              <input type="number" min={1} max={28} value={cfg.day} onChange={(e) => set({ day: Math.min(28, Math.max(1, Number(e.target.value) || 1)) })} className="w-full border rounded-md px-2 py-1.5 text-sm" />
            </div>
            <div>
              <label className={label}>Prazo das tarefas: dia</label>
              <input type="number" min={1} max={31} value={cfg.dueDay} onChange={(e) => set({ dueDay: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} className="w-full border rounded-md px-2 py-1.5 text-sm" />
            </div>
          </div>

          <div>
            <label className={label}>Passos de cada empresa</label>
            <div className="space-y-1.5">
              {cfg.items.map((it, i) => (
                <div key={i} className="flex gap-2">
                  <input value={it} onChange={(e) => set({ items: cfg.items.map((x, j) => (j === i ? e.target.value : x)) })} className="flex-1 border rounded-md px-2 py-1.5 text-sm outline-none focus:border-blue-500" />
                  <button onClick={() => set({ items: cfg.items.filter((_, j) => j !== i) })} className="text-gray-400 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>
                </div>
              ))}
              <form onSubmit={(e) => { e.preventDefault(); if (newItem.trim()) { set({ items: [...cfg.items, newItem.trim()] }); setNewItem(''); } }} className="flex gap-2">
                <input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Novo passo…" className="flex-1 border rounded-md px-2 py-1.5 text-sm outline-none focus:border-blue-500" />
                <button className="text-blue-600 hover:bg-blue-50 rounded-md px-2"><Plus className="w-4 h-4" /></button>
              </form>
            </div>
          </div>

          <div>
            <label className={label}>Empresas</label>
            {cats.length ? (
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => set({ categories: [] })} className={`text-xs px-2 py-1 rounded-md border ${!cfg.categories.length ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600'}`}>Todas</button>
                {cats.map((c) => {
                  const on = cfg.categories.includes(c.id);
                  return (
                    <button key={c.id} type="button" onClick={() => set({ categories: on ? cfg.categories.filter((x) => x !== c.id) : [...cfg.categories, c.id] })}
                      className={`text-xs px-2 py-1 rounded-md border ${on ? 'text-white border-transparent' : 'bg-white text-gray-600'}`} style={on ? { backgroundColor: c.color } : undefined}>{c.name}</button>
                  );
                })}
              </div>
            ) : <p className="text-xs text-gray-500">Todas as empresas.</p>}
            {canCompanies && <p className="text-xs text-gray-500 mt-1">{count} empresa(s) entram no fechamento.</p>}
          </div>

          <div className="border-t pt-4">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className={label}>Gerar agora para a competência</label>
                <input value={competence} onChange={(e) => setCompetence(e.target.value)} className="border rounded-md px-2 py-1.5 text-sm w-28" />
              </div>
              <button onClick={runNow} disabled={!!running || !canCompanies || !cfg.items.length}
                className="bg-blue-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2">
                {running && <Loader2 className="w-4 h-4 animate-spin" />} Gerar no To Do
              </button>
            </div>
            {running && running.total > 0 && (
              <div className="mt-3">
                <div className="h-2 bg-gray-100 rounded-full overflow-hidden"><div className="h-full bg-blue-600 transition-all" style={{ width: `${Math.round((running.done / running.total) * 100)}%` }} /></div>
                <p className="text-xs text-gray-500 mt-1">{running.done} de {running.total} empresas…</p>
              </div>
            )}
            {result && (
              <div className={`mt-3 text-sm rounded-lg px-3 py-2 border ${result.failed.length ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-green-50 border-green-200 text-green-800'}`}>
                <p className="flex items-center gap-1.5">{result.failed.length ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                  Lista "{result.list.displayName}": {result.created} tarefa(s) criada(s){result.skipped ? `, ${result.skipped} já existiam` : ''}.</p>
                {result.failed.length > 0 && <p className="text-xs mt-1">Falharam: {result.failed.map((f) => f.name).join(', ')} — clique em "Gerar" de novo para completar.</p>}
              </div>
            )}
          </div>

          {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t bg-gray-50 rounded-b-xl">
          <button onClick={onClose} disabled={!!running} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Fechar</button>
          <button onClick={() => save(true)} disabled={saving || !!running} className="px-4 py-2 text-sm font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} Salvar
          </button>
        </div>
      </div>
    </div>
  );
};

export default ClosingModal;

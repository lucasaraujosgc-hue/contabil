import React, { useEffect, useState } from 'react';
import { X, Loader2, Plus, Trash2, Settings2 } from 'lucide-react';
import { DocConfig, docApi, stageText } from '../../services/docRequests';
import { CompanyCategory } from '../../types';

interface Props {
  categories: CompanyCategory[];
  onClose: () => void;
  onSaved: (c: DocConfig) => void;
}

const STAGE_OPTIONS = [-10, -7, -5, -3, -2, -1, 0, 2, 5, 10];
const TPL_TABS: { key: keyof DocConfig['templates']; label: string; help: string }[] = [
  { key: 'first', label: 'Primeira mensagem', help: 'Usada no primeiro contato (antes do prazo).' },
  { key: 'reminder', label: 'Lembrete', help: 'Lembretes seguintes, antes do prazo.' },
  { key: 'today', label: 'No prazo', help: 'Enviada no dia do vencimento.' },
  { key: 'late', label: 'Atrasada', help: 'Enviada depois do prazo (se houver lembrete após o vencimento).' },
  { key: 'emailSubject', label: 'Assunto do e-mail', help: 'O corpo do e-mail é o mesmo texto do WhatsApp.' },
];
const VARS = ['saudacao', 'apelido', 'empresa', 'cnpj', 'competencia', 'mes', 'itens', 'vencimento', 'dias'];

const DocRequestsConfig: React.FC<Props> = ({ categories, onClose, onSaved }) => {
  const [cfg, setCfg] = useState<DocConfig | null>(null);
  const [tab, setTab] = useState<keyof DocConfig['templates']>('first');
  const [preview, setPreview] = useState<Record<string, string>>({});
  const [reach, setReach] = useState<{ eligible: number; unreachable: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [newItem, setNewItem] = useState('');

  useEffect(() => { docApi.config().then((r) => setCfg(r.config)).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // prévia das mensagens e alcance (com debounce)
  useEffect(() => {
    if (!cfg) return;
    const t = setTimeout(() => {
      docApi.preview(cfg).then((r) => setPreview(r.messages)).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [cfg]);
  useEffect(() => {
    if (!cfg) return;
    const t = setTimeout(() => {
      // alcance usa a config SALVA; mostramos como referência
      docApi.generate({ dryRun: true }).then((r) => setReach({ eligible: r.eligible, unreachable: r.unreachable })).catch(() => setReach(null));
    }, 400);
    return () => clearTimeout(t);
  }, [cfg?.categories?.join(','), cfg?.channels.whatsapp, cfg?.channels.email]);

  if (!cfg) {
    return (
      <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center">
        <div className="bg-white rounded-xl p-8">{error ? <p className="text-red-600 text-sm">{error}</p> : <Loader2 className="w-6 h-6 animate-spin text-gray-400" />}</div>
      </div>
    );
  }

  const set = (patch: Partial<DocConfig>) => setCfg({ ...cfg, ...patch });
  const toggleStage = (s: number) => set({ stages: cfg.stages.includes(s) ? cfg.stages.filter((x) => x !== s) : [...cfg.stages, s].sort((a, b) => a - b) });
  const toggleCat = (id: string) => set({ categories: cfg.categories.includes(id) ? cfg.categories.filter((x) => x !== id) : [...cfg.categories, id] });

  const save = async () => {
    setSaving(true); setError('');
    try {
      const r = await docApi.saveConfig(cfg);
      onSaved(r.config);
      onClose();
    } catch (e: any) { setError(e.message || 'Falha ao salvar.'); }
    finally { setSaving(false); }
  };

  const label = 'block text-xs font-semibold text-gray-500 mb-1';
  const box = 'bg-gray-50 border border-gray-200 rounded-lg p-4 space-y-3';

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-gray-800 flex items-center gap-2"><Settings2 className="w-5 h-5 text-blue-600" /> Cobrança automática de documentos</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <label className={`flex items-center justify-between gap-3 rounded-lg border p-4 cursor-pointer ${cfg.enabled ? 'bg-green-50 border-green-200' : 'bg-gray-50'}`}>
            <div>
              <p className="font-semibold text-gray-800">{cfg.enabled ? 'Automação ligada' : 'Automação desligada'}</p>
              <p className="text-xs text-gray-500">Ligada, o sistema cria as cobranças no dia {cfg.generateDay} e manda os lembretes sozinho, em dias {cfg.businessDaysOnly ? 'úteis' : 'quaisquer'}, a partir das {cfg.sendHour}.</p>
            </div>
            <input type="checkbox" className="w-5 h-5" checked={cfg.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          </label>

          <div className="grid md:grid-cols-2 gap-5">
            <div className={box}>
              <p className="text-sm font-semibold text-gray-700">O que pedir</p>
              {cfg.items.map((it, i) => (
                <div key={i} className="flex gap-2">
                  <input value={it} onChange={(e) => set({ items: cfg.items.map((x, j) => (j === i ? e.target.value : x)) })}
                    className="flex-1 border rounded-md px-2 py-1.5 text-sm outline-none focus:border-blue-500 bg-white" />
                  <button onClick={() => set({ items: cfg.items.filter((_, j) => j !== i) })} className="text-gray-400 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>
                </div>
              ))}
              <form onSubmit={(e) => { e.preventDefault(); if (newItem.trim()) { set({ items: [...cfg.items, newItem.trim()] }); setNewItem(''); } }} className="flex gap-2">
                <input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Ex.: Relatório de vendas do cartão"
                  className="flex-1 border rounded-md px-2 py-1.5 text-sm outline-none focus:border-blue-500 bg-white" />
                <button className="text-blue-600 hover:bg-blue-50 rounded-md px-2"><Plus className="w-4 h-4" /></button>
              </form>
            </div>

            <div className={box}>
              <p className="text-sm font-semibold text-gray-700">Quando</p>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className={label}>Gerar no dia</label>
                  <input type="number" min={1} max={28} value={cfg.generateDay} onChange={(e) => set({ generateDay: Number(e.target.value) })} className="w-full border rounded-md px-2 py-1.5 text-sm bg-white" />
                </div>
                <div>
                  <label className={label}>Prazo: dia</label>
                  <input type="number" min={1} max={28} value={cfg.dueDay} onChange={(e) => set({ dueDay: Number(e.target.value) })} className="w-full border rounded-md px-2 py-1.5 text-sm bg-white" />
                </div>
                <div>
                  <label className={label}>A partir de</label>
                  <input type="time" value={cfg.sendHour} onChange={(e) => set({ sendHour: e.target.value })} className="w-full border rounded-md px-2 py-1.5 text-sm bg-white" />
                </div>
              </div>
              <p className="text-[11px] text-gray-500">A cobrança da competência anterior é criada no dia {cfg.generateDay} com prazo no dia {cfg.dueDay}.</p>
              <div>
                <label className={label}>Lembretes</label>
                <div className="flex flex-wrap gap-1.5">
                  {STAGE_OPTIONS.map((s) => (
                    <button key={s} type="button" onClick={() => toggleStage(s)}
                      className={`text-xs px-2 py-1 rounded-md border ${cfg.stages.includes(s) ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 hover:border-blue-400'}`}>
                      {stageText(s)}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={cfg.businessDaysOnly} onChange={(e) => set({ businessDaysOnly: e.target.checked })} /> Só em dias úteis (prazo no fim de semana vai para segunda)</label>
            </div>

            <div className={box}>
              <p className="text-sm font-semibold text-gray-700">Para quem e por onde</p>
              <div className="flex gap-4 text-sm text-gray-700">
                <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.channels.whatsapp} onChange={(e) => set({ channels: { ...cfg.channels, whatsapp: e.target.checked } })} /> WhatsApp</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.channels.email} onChange={(e) => set({ channels: { ...cfg.channels, email: e.target.checked } })} /> E-mail</label>
              </div>
              <div>
                <label className={label}>Empresas</label>
                {categories.length === 0 ? (
                  <p className="text-xs text-gray-500">Todas as empresas. (Crie "Tags Empresas" em Usuário para filtrar.)</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => set({ categories: [] })}
                      className={`text-xs px-2 py-1 rounded-md border ${!cfg.categories.length ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600'}`}>Todas</button>
                    {categories.map((c) => (
                      <button key={c.id} type="button" onClick={() => toggleCat(c.id)}
                        className={`text-xs px-2 py-1 rounded-md border ${cfg.categories.includes(c.id) ? 'text-white border-transparent' : 'bg-white text-gray-600'}`}
                        style={cfg.categories.includes(c.id) ? { backgroundColor: c.color } : undefined}>{c.name}</button>
                    ))}
                  </div>
                )}
              </div>
              {reach && (
                <p className="text-xs text-gray-600">
                  Com a configuração salva: <b>{reach.eligible}</b> empresa(s) recebem.
                  {reach.unreachable.length > 0 && <span title={reach.unreachable.join(', ')}> {reach.unreachable.length} sem WhatsApp/e-mail ficam de fora.</span>}
                </p>
              )}
            </div>

            <div className={box}>
              <p className="text-sm font-semibold text-gray-700">Quando parar</p>
              <label className="flex items-start gap-2 text-sm text-gray-700">
                <input type="checkbox" className="mt-1" checked={cfg.autoStopOnFile} onChange={(e) => set({ autoStopOnFile: e.target.checked })} />
                <span>Parar sozinho quando o cliente mandar arquivo (PDF, imagem) pelo WhatsApp. Você recebe um aviso para conferir se veio tudo.</span>
              </label>
              <p className="text-xs text-gray-500">Também para quando alguém clica em "Recebido" na tela de Cobranças.</p>
            </div>
          </div>

          <div className="border rounded-lg">
            <div className="flex overflow-x-auto border-b">
              {TPL_TABS.map((t) => (
                <button key={t.key} onClick={() => setTab(t.key)}
                  className={`px-4 py-2.5 text-sm whitespace-nowrap border-b-2 ${tab === t.key ? 'border-blue-500 text-blue-600 font-medium' : 'border-transparent text-gray-500'}`}>{t.label}</button>
              ))}
            </div>
            <div className="p-4 grid md:grid-cols-2 gap-4">
              <div>
                <p className="text-xs text-gray-500 mb-1">{TPL_TABS.find((t) => t.key === tab)?.help}</p>
                <textarea rows={tab === 'emailSubject' ? 2 : 8} value={cfg.templates[tab]}
                  onChange={(e) => set({ templates: { ...cfg.templates, [tab]: e.target.value } })}
                  className="w-full border rounded-lg px-3 py-2 text-sm outline-none focus:border-blue-500 resize-y" />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {VARS.map((v) => (
                    <button key={v} type="button" onClick={() => set({ templates: { ...cfg.templates, [tab]: cfg.templates[tab] + `{${v}}` } })}
                      className="text-[11px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 hover:bg-blue-50 hover:text-blue-700">{`{${v}}`}</button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-1">Prévia (empresa de exemplo)</p>
                <div className="bg-[#dcf8c6] rounded-lg px-3 py-2 text-sm text-gray-800 whitespace-pre-wrap min-h-[60px]">{preview[tab] || '…'}</div>
              </div>
            </div>
          </div>

          {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t bg-gray-50 rounded-b-xl">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancelar</button>
          <button onClick={save} disabled={saving || !cfg.items.length || !cfg.stages.length}
            className="px-4 py-2 text-sm font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} Salvar configuração
          </button>
        </div>
      </div>
    </div>
  );
};

export default DocRequestsConfig;

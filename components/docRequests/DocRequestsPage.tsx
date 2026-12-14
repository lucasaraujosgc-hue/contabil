import React, { useEffect, useMemo, useState } from 'react';
import {
  FileClock, ChevronLeft, ChevronRight, Settings2, Loader2, Search, CheckCircle2, RotateCcw, Send,
  MessageCircle, History, Ban, AlertTriangle, Plus, X, Mail, Zap,
} from 'lucide-react';
import { DocList, DocRequest, DocEvent, docApi, stageText, shiftCompetence, fmtDate } from '../../services/docRequests';
import { subscribeLive } from '../../services/liveEvents';
import { openChat } from '../../services/appNav';
import { api, auth } from '../../services/api';
import { can } from '../../utils/perms';
import { UserSettings, Company } from '../../types';
import DocRequestsConfig from './DocRequestsConfig';

interface Props { userSettings: UserSettings }

type Filter = 'all' | 'pending' | 'late' | 'received' | 'cancelled';

const ago = (iso: string | null) => {
  if (!iso) return '';
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400e3);
  return d <= 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`;
};

const DocRequestsPage: React.FC<Props> = ({ userSettings }) => {
  const agent = auth.getAgent();
  const isAdmin = agent?.role === 'admin';
  const canEdit = can(agent, 'documents', 'edit');

  const [competence, setCompetence] = useState<string>('');
  const [data, setData] = useState<DocList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<Record<number, string>>({});
  const [openEvents, setOpenEvents] = useState<number | null>(null);
  const [events, setEvents] = useState<DocEvent[]>([]);
  const [showConfig, setShowConfig] = useState(false);
  const [gen, setGen] = useState<null | { loading: boolean; eligible?: number; unreachable?: string[]; dueDate?: string; done?: number }>(null);
  const [single, setSingle] = useState(false);
  const [flash, setFlash] = useState('');

  const load = async (comp = competence) => {
    setLoading(true); setError('');
    try {
      const r = await docApi.list(comp || undefined);
      setData(r);
      if (!comp) setCompetence(r.competence);
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(competence); }, [competence]);

  // atualiza ao vivo (lembrete enviado, cliente mandou arquivo…)
  useEffect(() => {
    let t: any;
    const off = subscribeLive((ev) => {
      if (ev.type === 'doc_request_update' || ev.type === '__reconnected') { clearTimeout(t); t = setTimeout(() => load(), 800); }
    });
    return () => { off(); clearTimeout(t); };
  }, [competence]);

  useEffect(() => { if (flash) { const t = setTimeout(() => setFlash(''), 5000); return () => clearTimeout(t); } }, [flash]);

  const today = data?.today || '';
  const isLate = (r: DocRequest) => r.status === 'pending' && r.dueDate < today;

  const counts = useMemo(() => {
    const rs = data?.requests || [];
    return {
      all: rs.length,
      pending: rs.filter((r) => r.status === 'pending').length,
      late: rs.filter(isLate).length,
      received: rs.filter((r) => r.status === 'received').length,
      cancelled: rs.filter((r) => r.status === 'cancelled').length,
    };
  }, [data]);

  const visible = (data?.requests || []).filter((r) => {
    if (filter === 'pending' && r.status !== 'pending') return false;
    if (filter === 'late' && !isLate(r)) return false;
    if (filter === 'received' && r.status !== 'received') return false;
    if (filter === 'cancelled' && r.status !== 'cancelled') return false;
    const t = q.trim().toLowerCase();
    return !t || r.companyName.toLowerCase().includes(t) || r.nickname.toLowerCase().includes(t);
  });

  const act = async (r: DocRequest, label: string, fn: () => Promise<any>, ok?: string) => {
    setBusy((b) => ({ ...b, [r.id]: label }));
    try { await fn(); if (ok) setFlash(ok); await load(); if (openEvents === r.id) setEvents(await docApi.events(r.id)); }
    catch (e: any) { alert(e.message || 'Falhou.'); }
    finally { setBusy((b) => { const n = { ...b }; delete n[r.id]; return n; }); }
  };

  const toggleEvents = async (r: DocRequest) => {
    if (openEvents === r.id) { setOpenEvents(null); return; }
    setOpenEvents(r.id); setEvents([]);
    try { setEvents(await docApi.events(r.id)); } catch { /* */ }
  };

  const chatFor = (r: DocRequest) => {
    const real = [...r.chatIds].reverse().find((c) => c.endsWith('@lid')) || r.chatIds[r.chatIds.length - 1];
    if (real) return real;
    const d = (r.whatsapp || '').replace(/\D/g, '');
    return d.length >= 10 ? `${d.startsWith('55') ? d : '55' + d}@c.us` : null;
  };

  const startGenerate = async () => {
    setGen({ loading: true });
    try { const r = await docApi.generate({ competence, dryRun: true }); setGen({ loading: false, eligible: r.eligible, unreachable: r.unreachable, dueDate: r.dueDate }); }
    catch (e: any) { alert(e.message); setGen(null); }
  };
  const confirmGenerate = async () => {
    setGen((g) => ({ ...(g || {}), loading: true }));
    try { const r = await docApi.generate({ competence }); setGen(null); setFlash(`${r.created} cobrança(s) criada(s) para ${r.competence}.`); load(); }
    catch (e: any) { alert(e.message); setGen((g) => ({ ...(g || {}), loading: false })); }
  };

  const auto = data?.automation;
  const chip = (f: Filter, label: string, n: number, cls = '') => (
    <button onClick={() => setFilter(f)}
      className={`text-xs px-3 py-1.5 rounded-full border transition ${filter === f ? 'bg-blue-600 text-white border-blue-600' : `bg-white text-gray-600 hover:border-blue-400 ${cls}`}`}>
      {label} <b>{n}</b>
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2"><FileClock className="w-6 h-6 text-blue-600" /> Cobrança de documentos</h1>
        <div className="flex items-center bg-white border rounded-lg ml-auto">
          <button onClick={() => setCompetence(shiftCompetence(competence, -1))} disabled={!competence} className="p-2 text-gray-500 hover:text-blue-600"><ChevronLeft className="w-4 h-4" /></button>
          <span className="px-2 text-sm font-semibold text-gray-700 min-w-[80px] text-center">{competence || '…'}</span>
          <button onClick={() => setCompetence(shiftCompetence(competence, 1))} disabled={!competence} className="p-2 text-gray-500 hover:text-blue-600"><ChevronRight className="w-4 h-4" /></button>
        </div>
        {canEdit && <button onClick={() => setSingle(true)} className="flex items-center gap-1.5 text-sm bg-white border px-3 py-2 rounded-lg hover:bg-gray-50"><Plus className="w-4 h-4" /> Avulsa</button>}
        {isAdmin && <button onClick={startGenerate} className="flex items-center gap-1.5 text-sm bg-blue-600 text-white px-3 py-2 rounded-lg hover:bg-blue-700"><Zap className="w-4 h-4" /> Gerar cobranças</button>}
        {isAdmin && <button onClick={() => setShowConfig(true)} title="Configurar automação" className="p-2 bg-white border rounded-lg text-gray-600 hover:text-blue-600"><Settings2 className="w-5 h-5" /></button>}
      </div>

      {auto && (
        <div className={`text-sm rounded-lg px-4 py-2.5 border flex flex-wrap items-center gap-x-2 ${auto.enabled ? 'bg-green-50 border-green-200 text-green-800' : 'bg-gray-50 border-gray-200 text-gray-600'}`}>
          <b>{auto.enabled ? 'Automação ligada' : 'Automação desligada'}</b>
          {auto.enabled
            ? <span>· cria no dia {auto.generateDay} · lembretes {auto.stages.map(stageText).join(', ')} · a partir das {auto.sendHour}</span>
            : <span>· {isAdmin ? 'clique na engrenagem para configurar e ligar.' : 'o administrador pode ligar na engrenagem.'}</span>}
          {data && <span className="ml-auto text-xs">Prazo de {data.competence}: <b>{fmtDate(data.dueDate)}</b></span>}
        </div>
      )}

      {flash && <div className="text-sm bg-blue-50 border border-blue-200 text-blue-800 rounded-lg px-4 py-2">{flash}</div>}

      <div className="flex flex-wrap items-center gap-2">
        {chip('all', 'Todas', counts.all)}
        {chip('pending', 'Pendentes', counts.pending)}
        {chip('late', 'Atrasadas', counts.late, counts.late ? 'text-red-600 border-red-200' : '')}
        {chip('received', 'Recebidas', counts.received)}
        {counts.cancelled > 0 && chip('cancelled', 'Canceladas', counts.cancelled)}
        <div className="relative ml-auto">
          <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar empresa…" className="pl-8 pr-3 py-1.5 text-sm border rounded-lg outline-none focus:border-blue-500 bg-white" />
        </div>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}

      <div className="bg-white border rounded-xl overflow-hidden">
        {loading && !data ? (
          <div className="flex justify-center p-10"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>
        ) : !visible.length ? (
          <div className="text-center text-sm text-gray-400 py-12">
            {data?.requests.length ? 'Nada neste filtro.' : `Nenhuma cobrança para ${competence}.`}
            {!data?.requests.length && isAdmin && <> <button onClick={startGenerate} className="text-blue-600 hover:underline">Gerar agora</button></>}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
              <tr>
                <th className="text-left px-4 py-2.5">Empresa</th>
                <th className="text-left px-3 py-2.5 hidden md:table-cell">Prazo</th>
                <th className="text-left px-3 py-2.5 hidden lg:table-cell">Lembretes</th>
                <th className="text-left px-3 py-2.5">Situação</th>
                <th className="text-right px-4 py-2.5">Ações</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const late = isLate(r);
                const chatId = chatFor(r);
                const b = busy[r.id];
                return (
                  <React.Fragment key={r.id}>
                    <tr className="border-t hover:bg-slate-50 align-top">
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-800">{r.nickname || r.companyName}</p>
                        <p className="text-xs text-gray-500 flex items-center gap-2">
                          {r.nickname && <span className="truncate max-w-[220px]">{r.companyName}</span>}
                          {r.whatsapp && <MessageCircle className="w-3 h-3 text-green-600" />}
                          {r.email && <Mail className="w-3 h-3 text-blue-500" />}
                        </p>
                        <p className="text-[11px] text-gray-400 mt-0.5" title={r.items.join('\n')}>{r.items.length} item(ns): {r.items.join(' · ')}</p>
                      </td>
                      <td className={`px-3 py-3 hidden md:table-cell whitespace-nowrap ${late ? 'text-red-600 font-semibold' : 'text-gray-700'}`}>{fmtDate(r.dueDate)}</td>
                      <td className="px-3 py-3 hidden lg:table-cell">
                        <div className="flex flex-wrap gap-1">
                          {(auto?.stages || []).map((s) => (
                            <span key={s} className={`text-[10px] px-1.5 py-0.5 rounded ${r.stagesSent.includes(s) ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-400'}`}>{stageText(s)}</span>
                          ))}
                        </div>
                        {r.lastSentAt && <p className="text-[11px] text-gray-400 mt-1">último envio {ago(r.lastSentAt)}</p>}
                      </td>
                      <td className="px-3 py-3">
                        {r.status === 'received' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-700 bg-green-50 px-2 py-1 rounded" title={r.receivedNote || ''}>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Recebido{r.receivedVia === 'whatsapp' ? ' (WhatsApp)' : ''}
                          </span>
                        ) : r.status === 'cancelled' ? (
                          <span className="text-xs text-gray-500 bg-gray-100 px-2 py-1 rounded">Cancelada</span>
                        ) : (
                          <span className={`text-xs font-semibold px-2 py-1 rounded ${late ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>{late ? 'Atrasada' : 'Pendente'}</span>
                        )}
                        {r.lastError && r.status === 'pending' && (
                          <p className="text-[11px] text-red-600 mt-1 flex items-start gap-1 max-w-[220px]"><AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" /> {r.lastError}</p>
                        )}
                        {r.status === 'received' && r.receivedVia === 'whatsapp' && <p className="text-[11px] text-gray-500 mt-1">Confira se veio tudo.</p>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1 flex-wrap">
                          {b && <Loader2 className="w-4 h-4 animate-spin text-gray-400" />}
                          {chatId && <button title="Abrir conversa" onClick={() => openChat(chatId, r.nickname || r.companyName)} className="p-1.5 text-gray-500 hover:text-green-600 hover:bg-green-50 rounded"><MessageCircle className="w-4 h-4" /></button>}
                          {canEdit && r.status === 'pending' && (
                            <>
                              <button title="Cobrar agora" disabled={!!b} onClick={() => act(r, 'send', () => docApi.sendNow(r.id), `Cobrança enviada para ${r.nickname || r.companyName}.`)}
                                className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded"><Send className="w-4 h-4" /></button>
                              <button disabled={!!b} onClick={() => act(r, 'recv', () => docApi.received(r.id))}
                                className="text-xs font-semibold px-2.5 py-1 rounded-md bg-green-600 text-white hover:bg-green-700">Recebido</button>
                            </>
                          )}
                          {canEdit && r.status !== 'pending' && (
                            <button title="Reabrir (volta a cobrar)" disabled={!!b} onClick={() => act(r, 'reopen', () => docApi.reopen(r.id))} className="p-1.5 text-gray-500 hover:text-amber-600 hover:bg-amber-50 rounded"><RotateCcw className="w-4 h-4" /></button>
                          )}
                          <button title="Histórico" onClick={() => toggleEvents(r)} className={`p-1.5 rounded ${openEvents === r.id ? 'text-blue-600 bg-blue-50' : 'text-gray-500 hover:bg-gray-100'}`}><History className="w-4 h-4" /></button>
                          {canEdit && r.status === 'pending' && (
                            <button title="Cancelar cobrança" disabled={!!b} onClick={() => { if (confirm(`Cancelar a cobrança de ${r.nickname || r.companyName}?`)) act(r, 'cancel', () => docApi.cancel(r.id)); }}
                              className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded"><Ban className="w-4 h-4" /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {openEvents === r.id && (
                      <tr className="bg-slate-50 border-t">
                        <td colSpan={5} className="px-6 py-3">
                          {!events.length ? <p className="text-xs text-gray-400">Carregando…</p> : (
                            <ul className="space-y-1">
                              {events.map((e) => (
                                <li key={e.id} className="text-xs text-gray-600">
                                  <span className="text-gray-400">{new Date(e.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>{' '}
                                  <b className={e.kind === 'failed' ? 'text-red-600' : e.kind === 'received' ? 'text-green-700' : 'text-gray-700'}>
                                    {({ created: 'Criada', sent: 'Enviada', failed: 'Falhou', received: 'Recebido', reopened: 'Reaberta', cancelled: 'Cancelada' } as any)[e.kind] || e.kind}
                                  </b>{e.detail ? ` — ${e.detail}` : ''}{e.agentName ? ` (${e.agentName})` : ''}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {showConfig && <DocRequestsConfig categories={userSettings.companyCategories || []} onClose={() => setShowConfig(false)} onSaved={() => { setFlash('Configuração salva.'); load(); }} />}

      {gen && (
        <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={() => !gen.loading && setGen(null)}>
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl shadow-2xl w-full max-w-md p-5 space-y-3">
            <h3 className="font-semibold text-gray-800">Gerar cobranças de {competence}</h3>
            {gen.loading && gen.eligible === undefined ? <Loader2 className="w-5 h-5 animate-spin text-gray-400" /> : (
              <>
                <p className="text-sm text-gray-600"><b>{gen.eligible}</b> empresa(s) recebem a cobrança, com prazo em <b>{fmtDate(gen.dueDate || '')}</b>. Empresas que já têm cobrança nesta competência são puladas.</p>
                {!!gen.unreachable?.length && <p className="text-xs text-gray-500" title={gen.unreachable.join(', ')}>{gen.unreachable.length} empresa(s) sem WhatsApp/e-mail ficam de fora.</p>}
                <p className="text-xs text-gray-500">{auto?.enabled ? 'Os lembretes saem sozinhos nos dias configurados.' : 'A automação está desligada: as mensagens só saem quando você clicar em "Cobrar agora" ou ligar a automação.'}</p>
                <div className="flex justify-end gap-2 pt-2">
                  <button onClick={() => setGen(null)} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancelar</button>
                  <button onClick={confirmGenerate} disabled={gen.loading || !gen.eligible} className="px-4 py-2 text-sm font-semibold bg-blue-600 text-white rounded-lg disabled:opacity-50 flex items-center gap-2">
                    {gen.loading && <Loader2 className="w-4 h-4 animate-spin" />} Gerar
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {single && <SingleRequest competence={competence} onClose={() => setSingle(false)} onDone={(name) => { setSingle(false); setFlash(`Cobrança criada para ${name}.`); load(); }} />}
    </div>
  );
};

// ── cobrança avulsa ──────────────────────────────────────────────────────────
const SingleRequest: React.FC<{ competence: string; onClose: () => void; onDone: (name: string) => void }> = ({ competence, onClose, onDone }) => {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState<number | ''>('');
  const [comp, setComp] = useState(competence);
  const [items, setItems] = useState('');
  const [due, setDue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getCompanies().then(setCompanies).catch((e) => setError(e.message));
    docApi.config().then((r) => setItems(r.config.items.join('\n'))).catch(() => {});
  }, []);

  const save = async () => {
    if (!companyId) return;
    setSaving(true); setError('');
    try {
      await docApi.create({ companyId: Number(companyId), competence: comp, items: items.split('\n').map((s) => s.trim()).filter(Boolean), dueDate: due || undefined });
      onDone(companies.find((c) => c.id === companyId)?.name || 'a empresa');
    } catch (e: any) { setError(e.message); }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl shadow-2xl w-full max-w-md p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-800">Cobrança avulsa</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <select value={companyId} onChange={(e) => setCompanyId(e.target.value ? Number(e.target.value) : '')} className="w-full border rounded-lg px-2 py-2 text-sm bg-white">
          <option value="">Escolha a empresa…</option>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.nickname ? `${c.nickname} — ${c.name}` : c.name}</option>)}
        </select>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Competência</label>
            <input value={comp} onChange={(e) => setComp(e.target.value)} placeholder="MM/AAAA" className="w-full border rounded-lg px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Prazo (opcional)</label>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="w-full border rounded-lg px-2 py-1.5 text-sm" />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-500 mb-1">Itens (um por linha)</label>
          <textarea rows={4} value={items} onChange={(e) => setItems(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm resize-y" />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancelar</button>
          <button onClick={save} disabled={saving || !companyId} className="px-4 py-2 text-sm font-semibold bg-blue-600 text-white rounded-lg disabled:opacity-50 flex items-center gap-2">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} Criar
          </button>
        </div>
      </div>
    </div>
  );
};

export default DocRequestsPage;

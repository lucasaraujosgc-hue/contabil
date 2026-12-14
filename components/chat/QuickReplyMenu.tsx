import React, { useEffect, useMemo, useState } from 'react';
import { Zap, Settings2 } from 'lucide-react';
import {
  QuickReply, ReplyContext, loadQuickReplies, getCachedQuickReplies, onQuickRepliesChanged,
  renderQuickReply, markQuickReplyUsed,
} from '../../services/quickReplies';

const TOKEN = /(?:^|\s)\/([\w\-À-ú]*)$/;

const rank = (all: QuickReply[], q: string) => {
  const s = q.toLowerCase();
  if (!s) return all.slice(0, 50);
  const starts = all.filter((r) => r.shortcut.startsWith(s));
  const inShort = all.filter((r) => !r.shortcut.startsWith(s) && r.shortcut.includes(s));
  const inText = all.filter((r) => !r.shortcut.includes(s) && (r.title.toLowerCase().includes(s) || r.body.toLowerCase().includes(s)));
  return [...starts, ...inShort, ...inText].slice(0, 50);
};

interface Opts {
  text: string;
  setText: (s: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement>;
  getContext: () => Promise<ReplyContext>;
}

/** Liga o menu de respostas prontas a um campo de texto ("/" abre). */
export function useQuickReplyMenu({ text, setText, textareaRef, getContext }: Opts) {
  const [all, setAll] = useState<QuickReply[]>(getCachedQuickReplies() || []);
  const [forced, setForced] = useState(false);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => loadQuickReplies().then((l) => { if (alive) setAll(l); }).catch(() => {});
    load();
    const off = onQuickRepliesChanged(() => setAll(getCachedQuickReplies() || []));
    return () => { alive = false; off(); };
  }, []);

  const caret = textareaRef.current?.selectionStart ?? text.length;
  const before = text.slice(0, caret);
  const m = before.match(TOKEN);
  const query = m ? m[1] : null;
  const active = forced || (query !== null && dismissed !== before);
  const items = useMemo(() => rank(all, query ?? ''), [all, query]);

  useEffect(() => { setIndex(0); }, [query, forced]);
  useEffect(() => { if (!text) setDismissed(null); }, [text]);

  const pick = async (q: QuickReply) => {
    const ctx = await getContext();
    const rendered = renderQuickReply(q.body, ctx);
    let next: string;
    let pos: number;
    if (m) {
      const start = caret - m[1].length - 1;
      next = text.slice(0, start) + rendered + text.slice(caret);
      pos = start + rendered.length;
    } else {
      const sep = text && !/\s$/.test(text) ? ' ' : '';
      next = text + sep + rendered;
      pos = next.length;
    }
    setText(next);
    setForced(false);
    markQuickReplyUsed(q.id);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) { ta.focus(); ta.setSelectionRange(pos, pos); }
    });
  };

  const close = () => { setForced(false); setDismissed(before); };

  /** true = a tecla foi usada pelo menu (não enviar a mensagem). */
  const onKeyDown = (e: React.KeyboardEvent): boolean => {
    if (!active) return false;
    if (e.key === 'Escape') { close(); return true; }
    if (!items.length) return false;
    if (e.key === 'ArrowDown') { setIndex((i) => (i + 1) % items.length); return true; }
    if (e.key === 'ArrowUp') { setIndex((i) => (i - 1 + items.length) % items.length); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { pick(items[Math.min(index, items.length - 1)]); return true; }
    return false;
  };

  return { active, items, index, setIndex, pick, onKeyDown, query: query ?? '', open: () => { setForced(true); textareaRef.current?.focus(); }, close };
}

interface MenuProps {
  menu: ReturnType<typeof useQuickReplyMenu>;
  onManage: (shortcut?: string) => void;
}

export const QuickReplyMenu: React.FC<MenuProps> = ({ menu, onManage }) => {
  if (!menu.active) return null;
  return (
    <div className="absolute bottom-0 left-0 right-0 mb-1 bg-white border border-gray-200 rounded-xl shadow-2xl z-30 overflow-hidden"
      onMouseDown={(e) => e.preventDefault() /* não tira o foco do campo */}>
      <div className="px-3 py-2 border-b bg-gray-50 flex items-center gap-2 text-xs text-gray-500">
        <Zap className="w-3.5 h-3.5 text-amber-500" />
        <span className="flex-1">Respostas prontas{menu.query ? <> · <b>/{menu.query}</b></> : ''}</span>
        <span className="hidden sm:inline">↑↓ escolher · Enter inserir · Esc fechar</span>
      </div>
      <div className="max-h-64 overflow-y-auto">
        {menu.items.map((q, i) => (
          <button key={q.id} type="button" onMouseEnter={() => menu.setIndex(i)} onClick={() => menu.pick(q)}
            className={`w-full text-left px-3 py-2 flex flex-col gap-0.5 ${i === menu.index ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
            <span className="text-sm flex items-center gap-2">
              <b className="text-blue-700">/{q.shortcut}</b>
              <span className="text-gray-700 truncate">{q.title}</span>
              <span className={`ml-auto text-[10px] px-1.5 rounded ${q.shared ? 'bg-gray-100 text-gray-500' : 'bg-purple-50 text-purple-600'}`}>{q.shared ? 'escritório' : 'minha'}</span>
            </span>
            <span className="text-xs text-gray-500 truncate">{q.body}</span>
          </button>
        ))}
        {!menu.items.length && (
          <div className="px-3 py-4 text-sm text-gray-500 text-center">
            Nenhuma resposta com <b>/{menu.query}</b>.{' '}
            <button type="button" onClick={() => onManage(menu.query)} className="text-blue-600 hover:underline">Criar agora</button>
          </div>
        )}
      </div>
      <button type="button" onClick={() => onManage()} className="w-full px-3 py-2 border-t text-xs text-gray-600 hover:bg-gray-50 flex items-center gap-1.5">
        <Settings2 className="w-3.5 h-3.5" /> Gerenciar respostas prontas
      </button>
    </div>
  );
};

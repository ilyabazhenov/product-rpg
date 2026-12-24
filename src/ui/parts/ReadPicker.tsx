import { useEffect, useRef, useState } from 'react';
import type { Changes, Effort } from '../../contract/state.ts';
import type { Stat } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { dated, plural } from '../format.ts';
import { T } from '../texts.ts';
import { Head } from './common.tsx';

const R = T.reading;
export type Read = 'changes' | 'all';

/** Что изменилось с прошлой оценки. `null` — ещё смотрим; `undefined` — узнать не вышло, тогда остаётся весь продукт. */
export function useChanges(id: string, stats: readonly Stat[], by: Effort, active: boolean): Changes | null | undefined {
  const { ask } = useApp();
  const call = useRef(ask);
  call.current = ask;
  const key = JSON.stringify([id, stats, by]);
  const [got, setGot] = useState<{ key: string; value: Changes | undefined } | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    const [hero, list, who] = JSON.parse(key) as [string, Stat[], Effort];
    // Имя модели вписывают по букве: ждём, пока допишут.
    const t = setTimeout(() => void call.current('changesOf', hero, list, who).then((r) => { if (live) setGot({ key, value: r?.value }); }), 200);
    return () => { live = false; clearTimeout(t); };
  }, [key, active]);
  return got?.key === key ? got.value : null;
}

/** Ничего не менялось, и спрашивать не о чем: исполнитель не понадобится. */
export const isFree = (c: Changes | null | undefined, chats: boolean): boolean => c?.block === null && c.files === 0 && c.ask === 0 && !chats;

/** `chats` — чаты разрешили только что: ответы, которым их не хватало, спросят снова. */
export function ReadPicker({ changes: c, value, onChange, paper, chats }: { changes: Changes | null | undefined; value: Read; onChange: (v: Read) => void; paper: boolean; chats: boolean }) {
  const off = !c || c.block !== null;
  const since = c?.since ? dated(c.since) : '';
  const files = plural(c?.files ?? 0, ...R.fileForms);
  const first = c === null ? R.looking : c === undefined ? R.block.base
    : c.block === 'big' ? R.big(since, files) : c.block ? R.block[c.block]
      : c.files > 0 ? R.some(since, files) : isFree(c, chats) ? R.same(since, paper) : R.lacking(since, paper);
  const all = c?.readAt ? (c.old ? R.old(dated(c.readAt)) : R.last(dated(c.readAt))) : R.every;
  const rows = [{ id: 'changes', name: R.changes, text: first, tag: off ? '' : isFree(c, chats) ? R.free : R.cheaper, off }, { id: 'all', name: R.all, text: all, tag: '', off: false }] as const;
  return (
    <section>
      <Head level={3} title={R.title} />
      <div className="pr-runners" role="radiogroup" aria-label={R.title}>
        {rows.map((r) => (
          <label key={r.id} className={`pr-runner ${value === r.id ? 'is-on' : ''} ${r.off ? 'is-off' : ''}`}>
            <input type="radio" name="read" checked={value === r.id} disabled={r.off} onChange={() => onChange(r.id)} />
            <span className="pr-runner-main"><b>{r.name}</b><small>{r.text}</small></span>
            {r.tag && <span className="pr-runner-state">{r.tag}</span>}
          </label>
        ))}
      </div>
    </section>
  );
}

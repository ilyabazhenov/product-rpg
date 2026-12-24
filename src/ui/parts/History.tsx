import { useEffect, useRef, useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import type { Change } from '../../core/cause.ts';
import { kitFor } from '../../core/checks.ts';
import { STAT_NAMES } from '../../core/names.ts';
import { useApp } from '../app.ts';
import { happenings, type Happening } from '../history.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';
import { whyLine } from '../why.ts';

const L = T.log;
/** Закрыто, видны последние события, видны все. Хранит экран выше: из события уходят в характеристику и возвращаются. */
export type LogView = 'shut' | 'few' | 'all';
/** Столько последних событий видно сразу. */
const FEW = 5;

/** «Надёжность 1 → 6»: нажатие открывает характеристику. */
function Moved({ hero, change: c }: { hero: HeroView; change: Change }) {
  const { go } = useApp();
  const kit = kitFor(hero);
  const first = c.from === null && !c.items;
  const move = first ? String(c.to) : T.hero.changed(String(c.from ?? '–'), String(c.to ?? '–'));
  const up = c.from === null || c.to === null ? null : c.to > c.from;
  const name = kit.names[c.stat] ?? STAT_NAMES[c.stat];
  const text = <>{up !== null && <Icon name={up ? 'arrowUp' : 'arrowDown'} size={14} className={up ? 'is-up' : 'is-down'} />}{name} <em>{move}</em></>;
  if (!kit.stats.includes(c.stat)) return <span className="pr-log-stat">{text}</span>;
  // Подсказка нужна там, где причина объясняет не все ответы: в заголовке группы числа нет.
  const tip = c.items && c.items.length > 0 ? whyLine(c) : undefined;
  return <button type="button" className="pr-log-stat" data-tip={tip} data-tip-align={tip && 'start'} data-tip-side={tip && 'top'} aria-description={tip} onClick={() => go({ at: 'hero', id: hero.id, stat: c.stat })}>{text}</button>;
}

const Row = ({ hero, event: e }: { hero: HeroView; event: Happening }) => (
  <li tabIndex={-1}>
    <div className="pr-log-head">{e.own ? <i className="is-own" role="img" aria-label={T.path.work} /> : <i />}{e.when && <b>{e.when}</b>}<small>{e.name}{e.agent && `. ${L.agent(e.agent)}`}</small>{e.level && <span>{e.level}</span>}</div>
    {e.parts && <small>{e.parts}</small>}
    {e.groups.map((g) => <div key={g.title} className="pr-log-group"><small>{g.title}</small><p>{g.rows.map((c) => <Moved key={c.stat} hero={hero} change={c} />)}</p></div>)}
    {e.small && <small>{L.small}</small>}
  </li>
);

/** Как менялся герой: одно событие — одна оценка, задание, испытание или ваш ответ. */
export function History({ hero, view, onView }: { hero: HeroView; view: LogView; onView: (v: LogView) => void }) {
  const list = happenings(hero);
  const [asked, setAsked] = useState(false);
  const all = view === 'all';
  const ref = useRef<HTMLUListElement>(null);
  // Кнопка исчезла — фокус переходит на первое из открытых событий.
  useEffect(() => { if (asked) (ref.current?.children[FEW] as HTMLElement | undefined)?.focus({ preventScroll: true }); }, [asked]);
  if (list.length === 0) return null;
  return (
    <details className="pr-log pr-fold" open={view !== 'shut'} onToggle={(e) => { if (!e.currentTarget.open) { onView('shut'); setAsked(false); } else if (view === 'shut') onView('few'); }}>
      <summary>{T.hero.history}</summary>
      <ul ref={ref}>{(all ? list : list.slice(0, FEW)).map((e) => <Row key={e.key} hero={hero} event={e} />)}</ul>
      {!all && list.length > FEW && <Button variant="ghost" size="sm" onClick={() => { onView('all'); setAsked(true); }}>{L.more}</Button>}
    </details>
  );
}

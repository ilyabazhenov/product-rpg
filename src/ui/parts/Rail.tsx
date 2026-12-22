import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { HeroView, Job } from '../../contract/state.ts';
import { useApp } from '../app.ts';
import { jobOf } from '../format.ts';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { inOrder } from '../places.ts';
import { T } from '../texts.ts';
import { Face } from './Figure.tsx';

const R = T.rail;
const done = (job: Job): number => job.stats.filter((s) => s.state === 'done').length;

/** Что с героем: уровень и чем он занят. */
function status(hero: HeroView, job: Job | undefined): string {
  const { level } = hero.level;
  const now = job ? (job.kind === 'assess' ? `${T.run.assess}: ${T.run.progress(done(job), job.stats.length)}` : T.run[job.kind]) : hero.left ? T.hero.left(hero.left.why) : null;
  return [level === null ? R.fresh : R.level(level), now].filter(Boolean).join('. ');
}

/** Дуга вокруг портрета: у оценки — доля готового, у остального крутится. */
function Arc({ job }: { job: Job }) {
  const part = job.kind === 'assess' && job.stats.length > 0 ? Math.max(0.04, done(job) / job.stats.length) : null;
  return (
    <svg className={`pr-rail-arc ${part === null ? 'is-turning' : ''}`} viewBox="0 0 44 44" fill="none" strokeWidth="2.5" aria-hidden="true">
      <circle cx="22" cy="22" r="20.5" stroke="var(--border-strong)" /><circle cx="22" cy="22" r="20.5" stroke="var(--accent)" strokeLinecap="round" pathLength="1" strokeDasharray={`${part ?? 0.28} 1`} />
    </svg>
  );
}

interface Tip { title: string; text?: string; /** Сочетание клавиш. */ keys?: string; top: number; now: boolean }

const middle = (e: Element): number => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; };

/** Мышь стоит, а список под ней едет от стрелок: это не наведение. */
const moved = (e: MouseEvent): boolean => e.movementX !== 0 || e.movementY !== 0;

/** Отряд: переход к любому герою с любого экрана. Для Tab это одна остановка, внутри ходят стрелками. */
export function Rail({ onHero }: { onHero: (id: string) => void }) {
  const { state, update, place, go } = useApp();
  const nav = useRef<HTMLElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const heroes = inOrder(state.heroes);
  const here = 'id' in place ? place.id : place.at;
  // Герой под фокусом могли удалить: остановка возвращается к открытому экрану.
  const stop = focused !== null && (['armory', 'add', 'settings'].includes(focused) || heroes.some((h) => h.id === focused)) ? focused : here;
  useEffect(() => { nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [here]);

  const onKey = (e: KeyboardEvent): void => {
    const all = [...nav.current!.querySelectorAll<HTMLElement>('button')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to = ({ ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 } as Record<string, number>)[e.key];
    if (to === undefined || i < 0) return;
    e.preventDefault();
    all[Math.min(all.length - 1, Math.max(0, to))]!.focus();
  };
  // Стрелка прокручивает список к герою: подсказка едет за ним, а не пропадает.
  const onScroll = (): void => setTip((t) => (t?.now && nav.current!.contains(document.activeElement) ? { ...t, top: middle(document.activeElement!) } : null));
  const onBlur = (e: FocusEvent): void => { setTip(null); if (!nav.current!.contains(e.relatedTarget)) setFocused(null); };
  const item = (key: string, title: string, text: string | undefined, onClick: () => void, children: ReactNode, className = '', keys?: string): ReactNode => {
    const show = (e: HTMLElement, now: boolean): void => { setTip({ title, ...(text ? { text } : {}), ...(keys ? { keys } : {}), top: middle(e), now }); };
    return (
      <button key={key} type="button" className={`pr-rail-item ${className}`} aria-label={text ? `${title}. ${text}` : title} aria-current={here === key ? 'page' : undefined} aria-keyshortcuts={keys?.replace('⌘', 'Meta+')} tabIndex={stop === key ? 0 : -1}
        onClick={() => { setTip(null); onClick(); }} onFocus={(e) => { setFocused(key); if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget, true); }}
        onMouseEnter={(e) => { if (moved(e)) show(e.currentTarget, false); }} onMouseLeave={(e) => { if (moved(e)) setTip(null); }}>{children}</button>
    );
  };
  const small = (key: 'add' | 'settings', icon: IconName, title: string, text?: string): ReactNode => item(key, title, text, () => { if (place.at !== key) go({ at: key }); }, <span className="pr-rail-pic"><Icon name={icon} size={18} />{text && <i className="pr-rail-dot" />}</span>, 'is-small', T.rail.keys[key]);
  return (
    <nav ref={nav} className="pr-rail" aria-label={R.title} onKeyDown={onKey} onBlur={onBlur}>
      <div className="pr-rail-top" />
      {item('armory', T.armory.title, undefined, () => go({ at: 'armory' }), <span className="pr-rail-pic"><Icon name="home" size={22} /></span>, 'is-home')}
      <div className="pr-rail-list" onScroll={onScroll}>
        {heroes.map((h, i) => {
          const job = jobOf(state.jobs, h.id);
          return item(h.id, h.name, status(h, job), () => onHero(h.id), <><span className="pr-rail-pic">{job && <Arc job={job} />}<Face hero={h} size={36} />{!job && h.left && <i className="pr-rail-dot" />}</span><span className="tnum">{h.level.level ?? '?'}</span></>, '', i < 9 ? T.rail.keys.hero(i + 1) : undefined);
        })}
      </div>
      {small('add', 'plus', T.armory.add)}
      {small('settings', 'gear', T.armory.settings, update?.next && update.phase === 'ready' ? R.update(update.next) : undefined)}
      {tip && <div className={`pr-rail-tip ${tip.now ? 'is-now' : ''}`} style={{ top: tip.top }} aria-hidden="true"><b>{tip.title}</b>{tip.text}{tip.keys && <kbd>{tip.keys}</kbd>}</div>}
    </nav>
  );
}

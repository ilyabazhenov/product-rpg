import { useEffect, useId, useState, type ReactNode } from 'react';
import type { HeroView, Job, SourceView } from '../../contract/state.ts';
import { checksFor } from '../../core/checks.ts';
import type { Stat } from '../../core/types.ts';
import { useApp } from '../app.ts';
import checking from '../brand/checking.svg';
import proven from '../brand/proven.svg';
import unknown from '../brand/unknown.svg';
import wound from '../brand/wound.svg';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';

/** Верхняя полоса: за неё же двигают окно. */
export function TopBar({ title, onBack, children }: { title: ReactNode; onBack?: () => void; children?: ReactNode }) {
  return (
    <header className="pr-top">
      {onBack && <Button variant="ghost" size="sm" icon="chevronLeft" label={T.back} tipAlign="start" onClick={onBack} />}
      <h1 className="pr-top-title" tabIndex={-1}>{title}</h1>
      <div className="pr-top-side">{children}</div>
    </header>
  );
}

const FACES = { checking, proven, wound, unknown };
/** Реплика Пруфа. Рядом всегда точный ответ обычными словами. */
export function Proof({ mood, children, quiet, action }: { mood: keyof typeof FACES; children?: ReactNode; /** Без реплики: только лицо. */ quiet?: boolean; action?: ReactNode }) {
  return (
    <div className="pr-proof">
      <img src={FACES[mood]} alt={T.proof.name} width={56} height={56} />
      <div className="pr-proof-text">
        {!quiet && <p className="pr-proof-line">{T.proof[mood]}</p>}
        {children}
        {action && <div className="pr-row">{action}</div>}
      </div>
    </div>
  );
}

/** Десять делений: доказано, ранение, не проверено, остальное. */
export function Bar({ hero, stat, size }: { hero: HeroView; stat: Stat; size?: 'lg' }) {
  const l = hero.level.stats[stat];
  const level = l.level ?? 0;
  const wounds = Math.min(l.wounds.length, 10 - level);
  const unknown = l.level === null ? 10 : Math.min(l.unknown, 10 - level - wounds);
  return (
    <span className={`pr-bar ${size === 'lg' ? 'is-lg' : ''}`} aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => <i key={i} className={i < level ? 'is-on' : i < level + wounds ? 'is-wound' : i < level + wounds + unknown ? 'is-unknown' : ''} />)}
    </span>
  );
}

export const Legend = () => <div className="pr-legend"><span><i className="is-on" />{T.hero.proven}</span><span><i className="is-wound" />{T.hero.wound}</span><span><i className="is-unknown" />{T.hero.unchecked}</span></div>;

const TOTAL = checksFor('app').length;
/** Проверки характеристик, которые ещё не оценивали. */
const missing = (h: HeroView): number => Object.values(h.level.stats).filter((s) => s.level === null).length * 10;
/** Имя, уровень и сколько ещё не проверено. */
export function HeroInfo({ hero }: { hero: HeroView }) {
  const A = T.armory;
  const { level, unknown } = hero.level;
  return (
    <>
      <b>{hero.name}</b>
      <span className="pr-hero-level"><strong className={level === null ? 'is-none' : ''}>{level ?? '?'}</strong> <small>{level === null ? A.fresh : hero.stale ? `${A.level}, ${A.stale}` : A.level}</small></span>
      <small>{level === null ? (hero.canAssess ? A.study : T.noChecks) : A.unchecked(unknown + missing(hero), TOTAL)}</small>
    </>
  );
}

export function Check({ checked, onChange, children, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="pr-check">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-describedby={hint ? `${id}-h` : undefined} />
      <label htmlFor={id}>{children}</label>
      {hint && <p id={`${id}-h`}>{hint}</p>}
    </div>
  );
}

export function Chips<V extends string>({ label, value, options, onPick }: { label: string; value: V | null; options: readonly { value: V; label: string }[]; onPick: (v: V) => void }) {
  return (
    <div className="pr-chips" role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} className="pr-chip" onClick={() => onPick(o.value)}>{o.label}</button>)}
    </div>
  );
}

export const Head = ({ title, hint, level = 2 }: { title: string; hint?: ReactNode; level?: 2 | 3 }) => (
  <div className="pr-head">{level === 2 ? <h2>{title}</h2> : <h3>{title}</h3>}{hint && <span>{hint}</span>}</div>
);

/** «Скопировано» видно на самой кнопке. */
export function CopyButton({ get, label, variant = 'secondary', size }: { /** Что копировать; `null` — не вышло, о чём уже сказали. */ get: () => Promise<string | null>; label: string; variant?: 'secondary' | 'ghost'; size?: 'sm' }) {
  const { toast } = useApp();
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 1500); return () => clearTimeout(t); }, [done]);
  const copy = async (): Promise<void> => {
    const text = await get();
    if (text === null) return;
    try { await window.prpg.copy(text); setDone(true); } catch { toast({ text: T.copyFailed, tone: 'danger' }); }
  };
  return <Button variant={variant} size={size ?? 'md'} icon={done ? 'check' : 'copy'} onClick={() => void copy()}>{done ? T.copied : label}</Button>;
}

/** Что сейчас идёт у героя: ход, отмена загрузки. */
export function JobNote({ job, onWatch }: { job: Job; onWatch?: () => void }) {
  const { ask } = useApp();
  const ready = job.kind === 'assess' ? `: ${T.run.progress(job.stats.filter((s) => s.state === 'done').length, job.stats.length)}` : '';
  return (
    <div className="pr-notice is-busy"><span className="hx-spin" /><p>{T.run[job.kind]}{ready}{job.note ? `. ${job.note}` : ''}{job.done !== null ? ` ${Math.round(job.done * 100)}%` : ''}</p>
      {job.kind === 'download' ? <Button size="sm" icon="stop" disabled={job.stopping} onClick={() => void ask('stop', job.id)}>{job.stopping ? T.stopping : T.stop}</Button> : onWatch && <Button size="sm" onClick={onWatch}>{T.armory.watch}</Button>}</div>
  );
}

/** «Ещё не загружен. Загрузим перед оценкой»: одно и то же дважды не говорим. */
export const problemText = (v: SourceView): string => [v.problem ? T.problems[v.problem] : null, v.note].filter((x, i, all) => x && !(i === 0 && all[1]?.startsWith(x))).join('. ');

/** Часы, которые идут, пока экран открыт. */
export function useNow(active: boolean, every = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!active) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [active, every]);
  return now;
}

export const Gain = ({ children }: { children: ReactNode }) => <span className="pr-gain"><Icon name="arrowUp" size={14} /><span>{typeof children === 'string' ? children.replace(/ → /g, '\u00a0→\u00a0').replace(/ (?=\d)/g, '\u00a0') : children}</span></span>;

import { useEffect, useId, useState, type ReactNode } from 'react';
import type { HeroView, Job, SourceView } from '../../contract/state.ts';
import type { Stat } from '../../core/types.ts';
import { useApp } from '../app.ts';
import checking from '../brand/checking.svg';
import proven from '../brand/proven.svg';
import unknown from '../brand/unknown.svg';
import wound from '../brand/wound.svg';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';

/** Верхняя полоса: за неё же двигают окно. `under` — чем открыт экран: Оружейной или героем, из этого складывается путь. */
export function TopBar({ title, under, children }: { title: string; under?: 'armory' | HeroView; children?: ReactNode }) {
  const { go } = useApp();
  const hero = under === 'armory' ? undefined : under;
  const heading = <h1 className="pr-top-title" tabIndex={-1} title={title} aria-current={under && 'page'}>{title}</h1>;
  return (
    <header className="pr-top">
      {under ? (
        <nav className="pr-crumbs" aria-label={T.path}><ol>
          <li><Button variant="ghost" size="sm" onClick={() => go({ at: 'armory' })}>{T.armory.title}</Button><Icon name="chevronRight" size={12} /></li>
          {hero && <li className="is-hero"><Button variant="ghost" size="sm" title={hero.name} onClick={() => go({ at: 'hero', id: hero.id })}>{hero.name}</Button><Icon name="chevronRight" size={12} /></li>}
          <li>{heading}</li>
        </ol></nav>
      ) : heading}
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
  const unknown = l.na ? 0 : l.level === null ? 10 : Math.min(l.unknown, 10 - level - wounds);
  return (
    <span className={`pr-bar ${size === 'lg' ? 'is-lg' : ''}`} aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => <i key={i} className={i < level ? 'is-on' : i < level + wounds ? 'is-wound' : i < level + wounds + unknown ? 'is-unknown' : ''} />)}
    </span>
  );
}

export const Legend = () => <div className="pr-legend"><span><i className="is-on" />{T.hero.proven}</span><span><i className="is-wound" />{T.hero.wound}</span><span><i className="is-unknown" />{T.hero.unchecked}</span></div>;

/** Почему уровень неполный: чего ждём от испытания и для чего не нашлось данных. По строке на причину: в колонке героя вместе они не помещаются. */
function gaps({ unknown, awaitTrial }: HeroView['level']): string[] {
  const A = T.armory;
  if (unknown === 0) return [A.allChecked];
  return [...(awaitTrial > 0 ? [A.waits(awaitTrial)] : []), ...(unknown > awaitTrial ? [A.noData(unknown - awaitTrial)] : [])];
}

/** Имя, уровень и что ещё не проверено. */
export function HeroInfo({ hero }: { hero: HeroView }) {
  const A = T.armory;
  const { level } = hero.level;
  return (
    <>
      <b>{hero.name}</b>
      <span className="pr-hero-level"><strong className={level === null ? 'is-none' : ''}>{level ?? '?'}</strong> <small>{level === null ? A.fresh : hero.stale ? A.stale : A.level}</small></span>
      {(level === null ? [hero.canAssess ? A.study : T.noChecks] : gaps(hero.level)).map((x) => <small key={x}>{x}</small>)}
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

/** Настройка с переключателем: строка в рамке `pr-box`. Нажать можно и на название. */
export function SwitchRow({ checked, onChange, title, hint }: { checked: boolean; onChange: (v: boolean) => void; title: string; hint: string }) {
  const id = useId();
  return (
    <div className="pr-source is-middle">
      <div className="pr-source-main"><label id={`${id}-t`} htmlFor={id}><b>{title}</b></label><small id={`${id}-h`}>{hint}</small></div>
      <button id={id} type="button" role="switch" aria-checked={checked} aria-labelledby={`${id}-t`} aria-describedby={`${id}-h`} className={`hx-switch ${checked ? 'is-on' : ''}`} onClick={() => onChange(!checked)}><i /></button>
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

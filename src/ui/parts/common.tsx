import { Fragment, useEffect, useId, useState, type ReactNode } from 'react';
import type { HeroView, Job, SourceView } from '../../contract/state.ts';
import { onGithub } from '../../core/consent.ts';
import { inPhrase, STAT_NAMES } from '../../core/names.ts';
import type { Stat, Verdict } from '../../core/types.ts';
import { useApp, useHero } from '../app.ts';
import checking from '../brand/checking.svg';
import proven from '../brand/proven.svg';
import unknown from '../brand/unknown.svg';
import wound from '../brand/wound.svg';
import { Button } from '../kit/Button.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { barEnds, commandParts, day, doneOf, homeless, jobOf, partOf, plural } from '../format.ts';
import { batchText } from '../lines.ts';
import { checkedAt, growthText } from '../path.ts';
import { isUnstudied, offOf } from '../picks.ts';
import { T } from '../texts.ts';

/** Верхняя полоса экранов без героя: за неё же двигают окно. */
export const TopBar = ({ title, children }: { title: string; children?: ReactNode }) => (
  <header className="pr-top"><h1 className="pr-top-title" tabIndex={-1} data-title title={title}>{title}</h1><div className="pr-top-side">{children}</div></header>
);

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

interface Mark { icon: IconName; tone: string }
/** Знак ответа, один во всей программе. Ранение — «нет» на обязательной проверке. */
export const MARK: Record<Verdict, Mark> = {
  yes: { icon: 'check', tone: 'ok' }, almost: { icon: 'check', tone: 'half' }, no: { icon: 'x', tone: 'bad' }, unknown: { icon: 'question', tone: '' }, na: { icon: 'minus', tone: 'na' },
};
export const WOUND_MARK: Mark = { icon: 'alert', tone: 'bad' };

/** Десять делений: доказано, ранение, не проверено, остальное. */
export function Bar({ hero, stat, size }: { hero: HeroView; stat: Stat; size?: 'lg' }) {
  const [on, wound, unknown] = barEnds(hero, stat, hero.level.stats[stat]);
  return (
    <span className={`pr-bar ${size === 'lg' ? 'is-lg' : ''}`} aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => <i key={i} className={i < on ? 'is-on' : i < wound ? 'is-wound' : i < unknown ? 'is-unknown' : ''} />)}
    </span>
  );
}

export const Legend = () => <div className="pr-legend"><span><i className="is-on" />{T.hero.proven}</span><span><i className="is-wound" />{T.hero.wound}</span><span><i />{T.hero.unmet}</span><span><i className="is-unknown" />{T.hero.unchecked}</span></div>;

/** Слово об уровне вместе с целью и на чём оно держится. Мало данных — числа рядом нет: верить ему рано. */
function Grade({ hero, children }: { hero: HeroView; children?: ReactNode }) {
  const { level, checked, awaitTrial } = hero.level;
  if (isUnstudied(hero)) return <><span className="pr-level"><strong className="is-none">?</strong> <small>{T.hero.fresh}</small></span>{children}</>;
  const grade = hero.grade ?? 'few';
  const few = grade === 'few';
  const off = offOf(hero);
  const goal = T.level.goal[hero.stage];
  return (
    <>
      <span className="pr-level" title={[T.level.tip(level, checked), ...(awaitTrial > 0 ? [T.level.waits(awaitTrial)] : []), ...(off.length > 0 ? [T.picks.skipped(off.map((s) => inPhrase(STAT_NAMES[s])).join(', '))] : [])].join(' ')}><strong className={few ? 'is-none' : ''}>{T.level.words[grade]}</strong>{!few && <> <small>{goal}</small></>}</span>
      {children ?? <small className="tnum">{[few || level === null ? goal : T.level.of(level), T.level.checked(checked)].join(', ')}</small>}
    </>
  );
}

/** Что с героем: ранения и куда движется уровень. `dated` — и дата проверки, когда новостей нет. */
function News({ hero, dated }: { hero: HeroView; dated: boolean }) {
  const growth = growthText(hero);
  const checked = checkedAt(hero);
  const { wounds } = hero.level;
  const list = [
    wounds.length > 0 && <em key="wounds">{plural(wounds.length, ...T.level.wounds)}</em>,
    hero.stale && growth?.kind !== 'still' && <span key="stale">{T.armory.stale}</span>,
    growth && (dated || growth.kind !== 'date') && <span key="growth" className={`pr-growth is-${growth.kind}`} title={dated && checked ? T.hero.checkedAt(day(checked)) : undefined}>{growth.text}</span>,
  ].filter((x) => !!x);
  return list.length === 0 ? null : <small className="pr-level-news">{list.map((x, i) => <Fragment key={i}>{i > 0 && ', '}{x}</Fragment>)}</small>;
}

/** Три строки об уровне: слово, на чём оно держится, что с героем. */
export const Level = ({ hero, dated = false }: { hero: HeroView; dated?: boolean }) => <><Grade hero={hero} />{!isUnstudied(hero) && <News hero={hero} dated={dated} />}</>;

/** Чем герой занят прямо сейчас. Полоса без доли бежит: сколько осталось, неизвестно. */
function Busy({ job }: { job: Job }) {
  const part = partOf(job);
  return (
    <>
      <small className="pr-busy tnum">{T.run[job.kind]}{part !== null && `, ${job.kind === 'assess' ? T.run.part(doneOf(job), job.stats.length) : `${Math.round(part * 100)}%`}`}</small>
      <span className={`pr-busy-bar ${part === null ? 'is-endless' : ''}`} aria-hidden="true"><i style={part === null ? undefined : { width: `${Math.max(4, part * 100)}%` }} /></span>
    </>
  );
}

/** Имя и уровень. Пока идёт работа, вместо прошлых итогов — её ход, в те же две строки. */
export function HeroInfo({ hero }: { hero: HeroView }) {
  const job = jobOf(useApp().state.jobs, hero.id);
  return (
    <>
      <b>{hero.name}</b>
      {job ? <Grade hero={hero}><Busy job={job} /></Grade> : <Level hero={hero} />}
      {!job && isUnstudied(hero) && <small>{T.armory.study}</small>}
    </>
  );
}

/** Согласие на чтение: названо всё, что уйдёт исполнителю. */
export function Consent({ hero, vendor, checked, onChange }: { hero: HeroView; vendor: string; checked: boolean; onChange: (v: boolean) => void }) {
  const github = onGithub(hero);
  return <Check checked={checked} onChange={onChange} hint={github ? T.assess.consentGithub : undefined}>{T.assess.consent(hero.name, vendor, github)}</Check>;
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

export const Head = ({ title, hint, level = 2, children }: { title: string; hint?: ReactNode; level?: 2 | 3; /** Кнопка справа. */ children?: ReactNode }) => (
  <div className="pr-head">{level === 2 ? <h2>{title}</h2> : <h3>{title}</h3>}{hint && <span>{hint}</span>}{children}</div>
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

/** Подсказка, где названы команды терминала: каждую можно скопировать нажатием. */
export const Hint = ({ text }: { text: string }) => <>{commandParts(text).map((x, i) => (i % 2 ? <Command key={i} text={x} /> : x))}</>;
function Command({ text }: { text: string }) {
  const { toast } = useApp();
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 1500); return () => clearTimeout(t); }, [done]);
  return <button type="button" className={`pr-cmd ${done ? 'is-done' : ''}`} aria-label={`${T.copy}: ${text}`} title={done ? T.copied : T.copy} onClick={() => void window.prpg.copy(text).then(() => setDone(true), () => toast({ text: T.copyFailed, tone: 'danger' }))}>{text}<Icon name={done ? 'check' : 'copy'} size={12} /></button>;
}

/** Что сейчас идёт у героя. Смотреть подробнее негде — остановить можно здесь же. */
export function JobNote({ job, onWatch }: { job: Job; onWatch?: () => void }) {
  const { ask } = useApp();
  const mine = useHero(job.heroId);
  const step = mine ? batchText(mine, job) : null;
  const ready = job.kind === 'assess' ? `: ${T.run.progress(doneOf(job), job.stats.length)}` : step ? `. ${step}` : '';
  return (
    <div className="pr-notice is-busy"><span className="hx-spin" /><p>{T.run[job.kind]}{ready}{job.note ? `. ${job.note}` : ''}{job.done !== null ? ` ${Math.round(job.done * 100)}%` : ''}</p>
      {job.kind === 'download' || job.kind === 'rank' || !onWatch ? <Button size="sm" icon="stop" disabled={job.stopping} onClick={() => void ask('stop', job.id)}>{job.stopping ? T.stopping : T.stop}</Button> : <Button size="sm" onClick={onWatch}>{T.armory.watch}</Button>}</div>
  );
}

/** «Ещё не загружен. Загрузим перед оценкой»: одно и то же дважды не говорим. */
export const problemText = (v: SourceView): string => [v.problem ? T.problems[v.problem] : null, v.note && homeless(v.note)].filter((x, i, all) => x && !(i === 0 && all[1]?.startsWith(x))).join('. ');

/** Часы, которые идут, пока экран открыт. */
export function useNow(active: boolean, every = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!active) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [active, every]);
  return now;
}


/** «Надёжность 4 → 5» не рвётся посреди чисел. */
export const tied = (s: string): string => s.replace(/ → /g, '\u00a0→\u00a0').replace(/ (?=\d)/g, '\u00a0');
export const Gain = ({ children }: { children: ReactNode }) => <span className="pr-gain"><Icon name="arrowUp" size={14} /><span>{typeof children === 'string' ? tied(children) : children}</span></span>;

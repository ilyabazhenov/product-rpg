import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { HeroView, SpendRun } from '../../contract/state.ts';
import type { Change } from '../../core/cause.ts';
import { kitFor } from '../../core/checks.ts';
import { STAT_NAMES } from '../../core/names.ts';
import { isoDay } from '../../core/spend.ts';
import { useApp } from '../app.ts';
import { big, day, doneOf, duration, jobOf, stepText } from '../format.ts';
import { costText, happenings, liveOf, weekText, type Happening, type Kind } from '../history.ts';
import { Button } from '../kit/Button.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { watchAt } from '../lines.ts';
import { dayText, useSpending } from '../spend.ts';
import { T } from '../texts.ts';
import { whyLine } from '../why.ts';
import { Chips, Head, useNow } from './common.tsx';

const L = T.log;
type Filter = keyof typeof L.filters;
/** Что показано, видны ли все и что раскрыто. Хранит экран выше: из события уходят в характеристику и возвращаются. */
export interface LogView { kind: Filter; all: boolean; open: readonly string[] }
export const LOG: LogView = { kind: 'all', all: false, open: [] };
/** Столько последних событий видно сразу. */
const FEW = 20;
const ICONS: Record<Kind, IconName> = { assess: 'search', task: 'task', trial: 'flag', yours: 'pencil', rules: 'rule' };

/** «Надёжность 1 → 6»: нажатие открывает характеристику. */
function Moved({ hero, change: c }: { hero: HeroView; change: Change }) {
  const { go } = useApp();
  const kit = kitFor(hero);
  const first = c.from === null && !c.items;
  const move = first ? String(c.to) : T.hero.changed(String(c.from ?? '–'), String(c.to ?? '–'));
  const up = c.from === null || c.to === null ? null : c.to > c.from;
  const name = STAT_NAMES[c.stat];
  const text = <>{up !== null && <Icon name={up ? 'arrowUp' : 'arrowDown'} size={14} className={up ? 'is-up' : 'is-down'} />}{name} <em>{move}</em></>;
  if (!kit.stats.includes(c.stat)) return <span className="pr-log-stat">{text}</span>;
  // Подсказка нужна там, где причина объясняет не все ответы: в заголовке группы числа нет.
  const tip = c.items && c.items.length > 0 ? whyLine(c) : undefined;
  return <button type="button" className="pr-log-stat" data-tip={tip} data-tip-align={tip && 'start'} data-tip-side={tip && 'top'} aria-description={tip} onClick={() => go({ at: 'hero', id: hero.id, stat: c.stat, tab: 'history' })}>{text}</button>;
}

/** Имя агента приходит от него самого: значок и слово «агент» отличают его от «Вы» и «Программа». */
const Who = ({ who }: Pick<Happening, 'who'>) => (who === null ? null : typeof who === 'string' ? <>{L[who]}</> : <span className="pr-log-who"><Icon name="bolt" size={14} /><span className="pr-hidden">{L.agent} </span>{who.agent}</span>);

/** Строка ленты: значок, что было и почему, кто и когда, итог справа. */
function Line({ icon, tone, name, line, who, when, result, go }: { icon: IconName; tone: Happening['tone'] | 'live'; name: string; line: string; who: Happening['who']; when: readonly string[]; result: string; go: IconName | null }) {
  const meta = [who && <Who key="who" who={who} />, ...when.filter(Boolean)].filter((x) => x !== null);
  return (
    <>
      <span className={`pr-mark ${tone === 'ok' || tone === 'bad' ? `is-${tone}` : ''}`}><Icon name={icon} /></span>
      <span className="pr-answer-main"><b>{name}</b>{line && <span>{line}</span>}<small>{meta.map((x, i): ReactNode => <span key={i}>{i > 0 && ', '}{x}</span>)}</small></span>
      {result && <span className={`pr-log-result is-${tone}`}>{(tone === 'up' || tone === 'down') && <Icon name={tone === 'up' ? 'arrowUp' : 'arrowDown'} size={14} />}{result}</span>}
      {go && <Icon name={go} className="pr-chevron" />}
    </>
  );
}

function Row({ hero, event: e, spent, open, onOpen }: { hero: HeroView; event: Happening; spent: SpendRun | undefined; open: boolean; onOpen: () => void }) {
  const { state, go } = useApp();
  const cost = e.run ? costText(e.run, state.runners, spent) : '';
  const quest = hero.tasks.find((q) => q.id === e.run?.quest?.id)?.id;
  const trial = hero.trials.find((t) => t.id === e.run?.id)?.id;
  const more = e.groups.length > 0 || !!e.parts || !!cost || !!quest || !!trial;
  const line = <Line icon={ICONS[e.kind]} tone={e.tone} name={e.name} line={e.line} who={e.who} when={[e.time, e.took]} result={e.result} go={more ? (open ? 'chevronUp' : 'chevronDown') : null} />;
  if (!more) return <li tabIndex={-1}><div>{line}</div></li>;
  return (
    <li tabIndex={-1} className={open ? 'is-open' : 'is-shut'}>
      <button type="button" aria-expanded={open} onClick={onOpen}>{line}</button>
      {open && (
        <div className="pr-log-more">
          {e.parts && <small>{e.parts}</small>}
          {e.groups.map((g) => <div key={g.title} className="pr-log-group"><small>{g.title}</small><p>{g.rows.map((c) => <Moved key={c.stat} hero={hero} change={c} />)}</p></div>)}
          {cost && <small>{cost}</small>}
          {quest && <Button size="sm" onClick={() => go({ at: 'quest', id: hero.id, quest })}>{L.toTask}</Button>}
          {trial && <Button size="sm" onClick={() => go({ at: 'trial', id: hero.id, trial })}>{L.toTrial}</Button>}
        </div>
      )}
    </li>
  );
}

/** Все проверки героя по дням: кто начал, когда, что и чем кончилось. Здесь же ответы человека и новые условия. */
export function History({ hero, view, onView }: { hero: HeroView; view: LogView; onView: (v: LogView) => void }) {
  const { state, go } = useApp();
  const [asked, setAsked] = useState(false);
  const ref = useRef<HTMLElement>(null);
  // Кнопка исчезла — фокус переходит на первое из открытых событий.
  useEffect(() => { if (asked) ref.current?.querySelectorAll<HTMLElement>('.pr-log-day > ul > li')[FEW]?.focus({ preventScroll: true }); }, [asked]);
  const job = jobOf(state.jobs, hero.id);
  const events = useMemo(() => happenings(hero, Date.now(), job?.id), [hero, job?.id]);
  const live = job ? liveOf(job, hero) : null;
  const { value } = useSpending();
  const spent = useMemo(() => value?.runs.filter((r) => r.hero.id === hero.id) ?? [], [value, hero.id]);
  const now = useNow(live !== null);
  const fits = (e: { kind: Kind }): boolean => view.kind === 'all' || e.kind === view.kind;
  const list = events.filter(fits);
  const shown = view.all ? list : list.slice(0, FEW);
  const today = big(day(new Date(now).toISOString(), now));
  const running = job && live && fits(live) ? live : null;
  const days = [...new Map([...(running ? [[today, isoDay(now)] as const] : []), ...shown.map((e) => [e.day, e.date] as const)])];
  const doing = job?.stats.find((s) => s.state === 'running');
  const note = job && (job.note ?? (job.kind === 'assess' ? T.run.progress(doneOf(job), job.stats.length) : doing ? stepText(doing) : T.run[job.kind]));
  const filters = Object.keys(L.filters) as Filter[];
  return (
    <section className="pr-log" ref={ref}>
      <Head title={L.title} hint={weekText(hero.runs)} />
      <Chips label={L.filter} value={view.kind} options={filters.map((value) => ({ value, label: L.filters[value] }))} onPick={(kind) => { setAsked(false); onView({ ...view, kind, all: false }); }} />
      {days.length === 0 && <p className="pr-muted">{L.none[view.kind]}</p>}
      {days.map(([d, date], i) => (
        <div key={d} className="pr-log-day">
          {/* Сумма — за весь день: фильтр и «Показать раньше» её не меняют. */}
          <div className="pr-log-head"><h3>{d || L.undated}</h3><span>{dayText(spent.filter((r) => r.day === date))}</span></div>
          <ul className="pr-quests">
            {i === 0 && job && running && <li><button type="button" onClick={() => go(watchAt(job))}><Line icon="refresh" tone="live" name={running.name} line={note ?? ''} who={running.who} when={[L.now]} result={job.stopping ? T.stopping : L.running(duration(now - Date.parse(job.startedAt)))} go="chevronRight" /></button></li>}
            {shown.filter((e) => e.day === d).map((e) => <Row key={e.key} hero={hero} event={e} spent={spent.find((r) => r.id === e.run?.id)} open={view.open.includes(e.key)} onOpen={() => onView({ ...view, open: view.open.includes(e.key) ? view.open.filter((k) => k !== e.key) : [...view.open, e.key] })} />)}
          </ul>
        </div>
      ))}
      {shown.length < list.length && <Button variant="ghost" size="sm" onClick={() => { onView({ ...view, all: true }); setAsked(true); }}>{L.more}</Button>}
      {hero.archive && shown.length === list.length && <p className="pr-muted">{L.archived(hero.archive.count)} <Button variant="ghost" size="sm" onClick={() => void window.prpg.reveal(hero.archive!.path)}>{T.stat.reveal}</Button></p>}
    </section>
  );
}

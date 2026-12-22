import { useEffect, useRef } from 'react';
import type { HeroView, Scene, TaskView } from '../../contract/state.ts';
import { SHOWN } from '../../core/cause.ts';
import { ASSESSED_STATS, checkById, checksOf } from '../../core/checks.ts';
import { unassessed } from '../../core/levels.ts';
import { STAT_NAMES } from '../../core/names.ts';
import type { QuestPlan } from '../../core/quest.ts';
import { STATS, type Stat } from '../../core/types.ts';
import { useApp, useHero, useLook, useShow } from '../app.ts';
import { about, big, day, estimate, jobOf, levelText, moment, plural, usual, usualText } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { gains, rowsOf, watchAt, weakFirst, workText } from '../lines.ts';
import type { HeroTab } from '../places.ts';
import { Bar, Gain, Head, JobNote, Legend, Proof, problemText } from '../parts/common.tsx';
import { Acts, useFrame, useWide } from '../parts/HeroFrame.tsx';
import { firstEffort } from '../parts/RunnerPicker.tsx';
import { T } from '../texts.ts';
import { whyLine } from '../why.ts';
import { Lessons } from './Lessons.tsx';
import { StatPanel } from './StatPanel.tsx';
import { Trials } from './Trials.tsx';

const H = T.hero;

function News({ scenes, onDone }: { scenes: Scene[]; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="pr-news" ref={ref} tabIndex={-1} role="status">
      <Proof mood="proven" action={<Button size="sm" onClick={onDone}>{H.sceneDone}</Button>}>
        {scenes.map((s, i) => (
          <p key={i}><b>{s.title}.</b> {s.from !== s.to ? `${STAT_NAMES[s.stat]} ${H.changed(String(s.from ?? '?'), String(s.to ?? '?'))}. ` : ''}{s.healed.length > 0 ? `${H.healed(s.healed.map((id) => checkById(id)?.title ?? id).join('; '))}.` : s.from === null && s.to === null ? H.defended : ''}</p>
        ))}
      </Proof>
    </div>
  );
}

/** Что сейчас важнее всего: работа идёт, остановилась, устарело, источник пропал. */
function Notices({ hero }: { hero: HeroView }) {
  const { state, go, ask } = useApp();
  const job = jobOf(state.jobs, hero.id);
  const bad = hero.sourceViews.filter((s) => s.problem && !(job?.kind === 'download' && s.problem === 'notLoaded'));
  return (
    <>
      {job && <JobNote job={job} onWatch={() => go(watchAt(job))} />}
      {bad.map((s) => <div key={s.id} className="pr-notice is-bad"><Icon name="alert" /><p>{problemText(s)}{hero.assessedAt ? `. ${T.sourceStays}` : ''}</p>{!job && hero.sources.some((x) => x.id === s.id && x.kind === 'repo') && <Button size="sm" icon="refresh" onClick={() => void ask('reload', hero.id)}>{H.load}</Button>}<Button size="sm" variant="ghost" onClick={() => go({ at: 'tune', id: hero.id })}>{H.tune}</Button></div>)}
      {!job && hero.left && (
        <div className="pr-notice"><Icon name="info" /><p><b>{H.left(hero.left.why)}.</b> {hero.left.stats.map((s) => STAT_NAMES[s]).join(', ')}{hero.left.until ? `. ${H.back(moment(hero.left.until))}` : ''}</p>
          <Button size="sm" onClick={() => void ask('resume', hero.id, null).then((r) => { if (r) go({ at: 'run', id: hero.id }); })}>{H.resume}</Button>
          <Button size="sm" variant="ghost" onClick={() => go({ at: 'assess', id: hero.id, stats: hero.left!.stats })}>{H.resumeOther}</Button>
          <Button size="sm" variant="ghost" icon="x" label={H.forget} tipAlign="end" onClick={() => void ask('forgetLeft', hero.id)} /></div>
      )}
    </>
  );
}

/** Насколько можно верить уровням: видно рядом с ними, на других вкладках только мешало бы. */
function Doubts({ hero }: { hero: HeroView }) {
  const { state, go } = useApp();
  const job = jobOf(state.jobs, hero.id);
  const fresh = unassessed(hero.level, hero.answers);
  return (
    <>
      {!job && !hero.left && fresh && hero.canAssess && <div className="pr-notice"><Icon name="info" /><p><b>{H.notYet(fresh.stats.map((s) => STAT_NAMES[s]).join(', '))}</b> {H.notYetText(fresh.rest)}</p><Button size="sm" onClick={() => go({ at: 'assess', id: hero.id, stats: fresh.stats })}>{H.assess}</Button></div>}
      {!job && hero.stale && hero.assessedAt && <div className="pr-notice"><Icon name="clock" /><p><b>{H.staleTitle}.</b> {H.staleText(Math.floor((Date.now() - Date.parse(hero.assessedAt)) / 86_400_000))}</p></div>}
      {hero.sourceViews.some((s) => s.behind > 0) && <div className="pr-notice"><Icon name="info" /><p>{H.behind}</p></div>}
    </>
  );
}

/** Задание в работе или следующее. На «Характеристиках» закреплено внизу, после засчитанного стоит под итогом. */
export function Next({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  const show = useShow();
  const { working, offers } = rowsOf(hero);
  if (working.length > 1) return <div className="pr-next"><span><b>{T.armory.working(plural(working.length, ...T.armory.taskForms))}</b></span><Button variant="primary" onClick={() => go({ at: 'hero', id: hero.id, tab: 'quests' })}>{T.armory.toQuests}</Button></div>;
  const [q] = working;
  const plan = q?.plan ?? offers[0]?.plan;
  if (!plan) return null;
  const gain = plan.gains.find((g) => g.to > g.from);
  const open = (): void => { if (q) go({ at: 'quest', id: hero.id, quest: q.id }); else void show(hero, 'showQuest', plan.key); };
  return <div className="pr-next"><span><small>{q ? H.current : H.next}</small><b>{plan.title}</b>{gain && <Gain>{gains(plan)}</Gain>}</span><Button variant="primary" onClick={open}>{q ? H.openQuest : H.take(STAT_NAMES[(gain ?? plan.gains[0])?.stat ?? 'ui'])}</Button></div>;
}

function Stats({ hero, onStat }: { hero: HeroView; onStat: (s: Stat) => void }) {
  const line = (s: Stat): string => {
    const l = hero.level.stats[s];
    if (l.na) return H.notFit(hero.answers[checksOf(s)[0]!.id]?.why ?? '');
    if (l.level === null) return s === 'tst' ? H.notTried : H.noStat;
    return hero.answers[l.wounds[0] ?? '']?.why || hero.summaries[s] || hero.quests.find((q) => q.gains.some((g) => g.stat === s))?.why || (l.unknown > 0 ? T.armory.unchecked(l.unknown, checksOf(s).length) : T.armory.allChecked);
  };
  return (
    <>
      <Legend />
      <ul className="pr-stats">
        {weakFirst(hero).map((s) => (
          <li key={s}><button type="button" onClick={() => onStat(s)}><b>{STAT_NAMES[s]}{hero.level.stats[s].wounds.length > 0 && <Icon name="alert" size={14} label={H.wound} />}</b><strong>{levelText(hero.level.stats[s])}</strong><Bar hero={hero} stat={s} /><Icon name="chevronRight" /><span>{line(s)}</span></button></li>
        ))}
      </ul>
    </>
  );
}

function QuestRow({ plan, text, tags, onOpen }: { plan: QuestPlan; text: string; tags: string[]; onOpen: () => void }) {
  const g = gains(plan);
  return (
    <li><button type="button" onClick={onOpen}>
      <span className={`pr-mark ${plan.wound ? 'is-bad' : ''}`}><Icon name={plan.wound ? 'alert' : 'todo'} label={plan.wound ? H.wound : undefined} /></span>
      <span className="pr-answer-main"><b>{plan.title}</b><span>{text}</span>{tags.length > 0 && <span className="pr-notes">{tags.map((t) => <em key={t} className="pr-tag">{t}</em>)}</span>}</span>{g && <Gain>{g}</Gain>}<Icon name="chevronRight" className="pr-chevron" />
    </button></li>
  );
}

function Quests({ hero }: { hero: HeroView }) {
  const { state, go } = useApp();
  const show = useShow();
  const { working, offers, drafts, count } = rowsOf(hero);
  useLook(working.length > 0);
  if (count === 0) return <Proof mood={hero.assessedAt ? 'proven' : 'unknown'}><h3>{H.empty}</h3><p>{H.emptyText}</p></Proof>;
  const teacher = (q: TaskView): string[] => { const t = state.heroes.find((h) => h.id === q.lesson?.teacher); return t ? [H.lessonAt(t.name)] : []; };
  const open = (q: TaskView) => (): void => go({ at: 'quest', id: hero.id, quest: q.id });
  return (
    <>
      {working.length > 0 && <section><Head title={H.working} /><ul className="pr-quests">{working.map((q) => <QuestRow key={q.id} plan={q.plan} text={workText(q)} tags={teacher(q)} onOpen={open(q)} />)}</ul></section>}
      {offers.length + drafts.length > 0 && (
        <section>
          <Head title={T.armory.quests} hint={offers.length > 1 ? T.armory.order : undefined} />
          <ul className="pr-quests">
            {offers.map(({ plan, draft }) => <QuestRow key={plan.key} plan={plan} text={plan.why} tags={draft ? [H.draft] : []} onOpen={() => void show(hero, 'showQuest', plan.key)} />)}
            {drafts.map((q) => <QuestRow key={q.id} plan={q.plan} text={q.plan.why} tags={[...teacher(q), H.draft]} onOpen={open(q)} />)}
          </ul>
        </section>
      )}
    </>
  );
}

/** Героя ещё не изучали: что проверим и сколько это займёт. */
function Fresh({ hero, onStudy }: { hero: HeroView; onStudy: () => void }) {
  const { state } = useApp();
  const n = ASSESSED_STATS.length;
  const time = usual(state.heroes, firstEffort(state), n);
  return (
    <>
      <Proof mood="unknown" action={<Button variant="primary" onClick={onStudy}>{H.study}</Button>}><h3>{H.freshTitle}</h3><p>{H.freshText}</p><p className="pr-muted">{H.freshPlan(plural(n, ...H.statForms), big(time ? usualText(time) : about(estimate(hero, n))))}</p></Proof>
      <section><Head title={H.freshStats} /><ul className="pr-plan">{STATS.map((s) => <li key={s}><b>{STAT_NAMES[s]}</b><small>{ASSESSED_STATS.includes(s) ? plural(checksOf(s).length, ...H.checkForms) : H.freshTrial}</small></li>)}</ul></section>
    </>
  );
}

export function HeroCard({ id, stat, tab = 'stats' }: { id: string; stat?: Stat; tab?: HeroTab }) {
  const { state, go } = useApp();
  const hero = useHero(id)!;
  const { scenes, done } = useFrame();
  const wide = useWide();
  const busy = jobOf(state.jobs, id) !== undefined;
  const stats = tab === 'stats';
  const again = (): void => go({ at: 'assess', id });
  return (
    <main className="pr-card">
      {stats && !stat && hero.canAssess && !busy && hero.assessedAt && <Acts><Button size="sm" icon="refresh" onClick={again} {...(wide ? {} : { label: H.recheck, tipAlign: 'end' })}>{wide && H.recheck}</Button></Acts>}
      <div className="pr-card-side">
        {scenes.length > 0 && <News scenes={scenes} onDone={done} />}
        {/* Ключ: другая вкладка проявляется заново, а новости над ней стоят на месте. */}
        <div key={stat ?? tab} className="pr-enter">
        {!stat && <Notices hero={hero} />}
        {!stat && stats && <Doubts hero={hero} />}
        {stat ? <StatPanel key={stat} hero={hero} stat={stat} notices={<Notices hero={hero} />} /> : !hero.canAssess ? <Proof mood="unknown"><h3>{T.noChecks}</h3><p>{T.noChecksText}</p></Proof> : hero.level.level === null ? (
          <>{!busy && !hero.left && <Fresh hero={hero} onStudy={again} />}</>
        ) : (
          <>
            {stats && <Stats hero={hero} onStat={(s) => go({ at: 'hero', id, stat: s })} />}
            {tab === 'quests' && <Quests hero={hero} />}
            {tab === 'lessons' && <Lessons hero={hero} />}
            {tab === 'trials' && <Trials hero={hero} />}
            {stats && hero.changes.length > 0 && <details className="pr-history pr-fold"><summary>{H.history}</summary><ul>{hero.changes.slice(-SHOWN).reverse().map((c, i) => <li key={i}><small>{day(c.at)}</small><span>{STAT_NAMES[c.stat]} {H.changed(String(c.from ?? (c.items ? '–' : '?')), String(c.to ?? '–'))}{(c.from !== null || c.items) && <small>{whyLine(c)}</small>}</span><small>{c.note}</small></li>)}</ul></details>}
          </>
        )}
        </div>
      </div>
      {stats && !stat && hero.canAssess && hero.level.level !== null && rowsOf(hero).working.length + rowsOf(hero).offers.length > 0 && <div className="pr-stick"><Next hero={hero} /></div>}
    </main>
  );
}

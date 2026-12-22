import { useEffect, useRef } from 'react';
import type { HeroView, Scene } from '../../contract/state.ts';
import { SHOWN } from '../../core/cause.ts';
import { ASSESSED_STATS, checkById, checksOf } from '../../core/checks.ts';
import { unassessed } from '../../core/levels.ts';
import { STAT_NAMES } from '../../core/names.ts';
import { STATS, type Stat } from '../../core/types.ts';
import { questOf, useApp, useHero, useTake } from '../app.ts';
import { about, big, day, estimate, jobOf, levelText, moment, plural, usual, usualText } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { gains, weakFirst } from '../lines.ts';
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
      {job && <JobNote job={job} onWatch={() => go({ at: job.kind === 'trial' ? 'trial' : job.kind === 'recheck' ? 'quest' : 'run', id: hero.id })} />}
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

/** Следующее задание. На «Характеристиках» закреплено внизу, после засчитанного стоит под итогом. */
export function Next({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  const takeQuest = useTake();
  const q = questOf(hero);
  const plan = q?.plan ?? hero.quests[0];
  if (!plan) return null;
  const gain = plan.gains.find((g) => g.to > g.from);
  const open = (): void => { if (!q) void takeQuest(hero, 'takeQuest', plan.key); else go({ at: 'quest', id: hero.id }); };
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

function Quests({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  const takeQuest = useTake();
  const now = questOf(hero);
  if (hero.quests.length === 0) return <Proof mood={hero.assessedAt ? 'proven' : 'unknown'}><h3>{H.empty}</h3><p>{H.emptyText}</p></Proof>;
  return (
    <section>
    <Head title={T.armory.quests} hint={hero.quests.length > 1 ? T.armory.order : undefined} />
    <ul className="pr-quests">
      {hero.quests.map((q) => {
        const g = gains(q);
        const mine = now !== null && !now.lesson && now.plan.key === q.key;
        return (
          <li key={q.key}><button type="button" onClick={() => (mine ? go({ at: 'quest', id: hero.id }) : void takeQuest(hero, 'takeQuest', q.key))}>
            <span className={`pr-mark ${q.wound ? 'is-bad' : ''}`}><Icon name={q.wound ? 'alert' : 'todo'} label={q.wound ? H.wound : undefined} /></span>
            <span className="pr-answer-main"><b>{q.title}</b><span>{q.why}</span>{mine && <span className="pr-notes"><em className="pr-tag">{H.working}</em></span>}</span>{g && <Gain>{g}</Gain>}<Icon name="chevronRight" className="pr-chevron" />
          </button></li>
        );
      })}
    </ul>
    </section>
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
      {stats && !stat && hero.canAssess && hero.level.level !== null && (questOf(hero) || hero.quests.length > 0) && <div className="pr-stick"><Next hero={hero} /></div>}
    </main>
  );
}

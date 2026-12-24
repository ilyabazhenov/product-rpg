import { useEffect, useRef } from 'react';
import type { HeroView, Scene, TaskView } from '../../contract/state.ts';
import { isPending, type Objection } from '../../core/accepted.ts';
import { kitFor, kitOf, needed, titleOf } from '../../core/checks.ts';
import { isPaper, STAGE_NAMES } from '../../core/names.ts';
import { isFresh, unasked, unassessed } from '../../core/levels.ts';
import { ofProgram } from '../../core/change.ts';
import { grows, SHELVES, type QuestPlan, type Shelf } from '../../core/quest.ts';
import { ship } from '../../core/ship.ts';
import { STAGES, type Stage, type Stat } from '../../core/types.ts';
import { useApp, useHero, useLook, useShow } from '../app.ts';
import { about, big, estimate, jobOf, knownText, levelText, moment, plural, usual, usualText } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { gains, queueTags, reasonOf, rowsOf, shelfOf, watchAt, weakFirst, workText } from '../lines.ts';
import type { HeroTab } from '../places.ts';
import { Bar, Chips, Gain, Head, JobNote, Legend, Proof, problemText } from '../parts/common.tsx';
import { Acts, useFrame, useWide } from '../parts/HeroFrame.tsx';
import { History, type LogView } from '../parts/History.tsx';
import { Ready } from '../parts/Ready.tsx';
import { Trifles } from '../parts/Findings.tsx';
import { firstEffort } from '../parts/RunnerPicker.tsx';
import { Goal } from '../parts/Whom.tsx';
import { T } from '../texts.ts';
import { Lessons } from './Lessons.tsx';
import { StatPanel } from './StatPanel.tsx';
import { Trials } from './Trials.tsx';

const H = T.hero;

function News({ hero, scenes, onDone }: { hero: HeroView; scenes: Scene[]; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="pr-news" ref={ref} tabIndex={-1} role="status">
      <Proof mood="proven" action={<Button size="sm" onClick={onDone}>{H.sceneDone}</Button>}>
        {scenes.map((s, i) => (
          <p key={i}><b>{s.title}.</b> {s.from !== s.to ? `${kitFor(hero).names[s.stat]} ${H.changed(String(s.from ?? '?'), String(s.to ?? '?'))}. ` : ''}{s.healed.length > 0 ? `${H.healed(s.healed.map((id) => titleOf(id) ?? id).join('; '))}.` : s.from === null && s.to === null ? H.defended : ''}</p>
        ))}
      </Proof>
    </div>
  );
}

/** Агент сказал, что это закроет только человек, и ждёт ответа. */
const wordOn = (hero: HeroView, check: string): Objection | undefined => hero.objections?.find((o) => o.check === check && o.kind === 'checked' && isPending(o));

/** Что сейчас важнее всего: работа идёт, остановилась, устарело, источник пропал. */
function Notices({ hero }: { hero: HeroView }) {
  const { state, go, ask, toast } = useApp();
  const job = jobOf(state.jobs, hero.id);
  const forget = async (): Promise<void> => {
    if (await ask('forgetLeft', hero.id)) toast({ text: H.forgotten(hero.name), key: `left-${hero.id}`, tone: 'info', action: { label: T.undo, run: () => void ask('bringBackLeft', hero.id) } });
  };
  const waiting = (hero.objections ?? []).filter((o) => isPending(o) && needed(kitOf(hero.type).get(o.check)!, hero.stage));
  const objected = waiting[0];
  const bad = hero.sourceViews.filter((s) => s.problem && !(job?.kind === 'download' && s.problem === 'notLoaded'));
  return (
    <>
      {job && <JobNote job={job} onWatch={() => go(watchAt(job))} />}
      {bad.map((s) => <div key={s.id} className="pr-notice is-bad"><Icon name="alert" /><p>{problemText(s)}{hero.assessedAt ? `. ${T.sourceStays}` : ''}</p>{!job && hero.sources.some((x) => x.id === s.id && x.kind === 'repo') && <Button size="sm" icon="refresh" onClick={() => void ask('reload', hero.id)}>{H.load}</Button>}<Button size="sm" variant="ghost" onClick={() => go({ at: 'tune', id: hero.id })}>{H.tune}</Button></div>)}
      {objected && <div className="pr-notice"><Icon name="info" /><p><b>{H.objected(plural(waiting.filter((o) => o.flaw).length, ...H.flawForms), plural(waiting.filter((o) => !o.flaw).length, ...H.answerForms))}</b> {H.objectedText(waiting.length === 1)}</p><Button size="sm" onClick={() => go({ at: 'hero', id: hero.id, stat: kitOf(hero.type).get(objected.check)!.stat, check: objected.check })}>{H.look}</Button></div>}
      {!job && hero.left && (
        <div className="pr-notice"><Icon name="info" /><p><b>{H.left(hero.left.why)}.</b> {H.leftStats(hero.left.stats.map((s) => kitFor(hero).names[s]).join(', '))}{hero.left.until ? `. ${H.back(moment(hero.left.until))}` : ''}</p>
          <Button size="sm" onClick={() => void ask('resume', hero.id, null).then((r) => { if (r) go({ at: 'run', id: hero.id }); })}>{H.resume}</Button>
          <Button size="sm" variant="ghost" onClick={() => go({ at: 'assess', id: hero.id, stats: hero.left!.stats, ...(hero.left!.missing ? { missing: true } : {}) })}>{H.resumeOther}</Button>
          <Button size="sm" variant="ghost" icon="x" label={H.forget} tipAlign="end" onClick={() => void forget()} /></div>
      )}
    </>
  );
}

/** Насколько можно верить уровням: видно рядом с ними, на других вкладках только мешало бы. */
function Doubts({ hero }: { hero: HeroView }) {
  const { state, go } = useApp();
  const job = jobOf(state.jobs, hero.id);
  const kit = kitFor(hero);
  const fresh = unassessed(kit, hero.level);
  // Часть ответов есть: спросим только недостающее.
  const lacks = hero.grade === null ? [] : unasked(kit, hero.answers);
  const part = lacks.some((c) => !fresh.includes(c.stat));
  return (
    <>
      {!job && !hero.left && part && <div className="pr-notice"><Icon name="info" /><p><b>{H.lacks(plural(lacks.length, ...H.checkForms))}</b> {H.lacksText}</p><Button size="sm" onClick={() => go({ at: 'assess', id: hero.id, stats: kit.assessed.filter((x) => lacks.some((c) => c.stat === x)), missing: true })}>{H.assess}</Button></div>}
      {!job && !hero.left && fresh.length > 0 && !part && <div className="pr-notice"><Icon name="info" /><p><b>{H.notYet(fresh.map((s) => kitFor(hero).names[s]).join(', '))}</b> {H.notYetText}</p><Button size="sm" onClick={() => go({ at: 'assess', id: hero.id, stats: fresh })}>{H.assess}</Button></div>}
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
  const gain = plan.gains.find(grows);
  const open = (): void => { if (q) go({ at: 'quest', id: hero.id, quest: q.id }); else void show(hero, 'showQuest', plan.key); };
  return <div className="pr-next"><span><small>{q ? H.current : H.next}</small><b>{plan.title}</b>{gain && <Gain>{gains(hero, plan)}</Gain>}</span><Button variant="primary" onClick={open}>{q ? H.openQuest : H.take(kitFor(hero).names[(gain ?? plan.gains[0])?.stat ?? 'ui'])}</Button></div>;
}

/** Раскрыто ли «Что мешает». Хранит экран выше: этот пересоздаётся при каждом переходе. */
type Opened = [boolean, (v: boolean) => void];

function Stats({ hero, why, onStat }: { hero: HeroView; why: Opened; onStat: (s: Stat) => void }) {
  const kit = kitFor(hero);
  const line = (s: Stat): string => {
    const l = hero.level.stats[s];
    if (l.na) return H.notFit(hero.answers[kit.of(s)[0]!.id]?.why ?? '');
    if (isFresh(l)) return s === 'tst' ? H.notTried : H.noStat;
    return hero.answers[l.wounds[0] ?? '']?.why || hero.summaries[s] || hero.quests.find((q) => q.gains.some((g) => g.stat === s))?.why || (l.unknown > 0 ? T.armory.unchecked(l.unknown, kit.of(s).length) : T.armory.allChecked);
  };
  return (
    <>
      <Ready hero={hero} open={why[0]} onOpen={why[1]} />
      <Goal hero={hero} />
      {hero.ceiling !== null && <div className="pr-notice"><Icon name="info" /><p><b>{H.waiting(hero.waiting.length)}</b> {H.waitingText(hero.ceiling, hero.waiting.length === 1)}</p></div>}
      <Legend />
      <ul className="pr-stats">
        {weakFirst(hero).map((s) => (
          <li key={s}><button type="button" onClick={() => onStat(s)}><b>{kitFor(hero).names[s]}{hero.level.stats[s].wounds.length > 0 && <Icon name="alert" size={14} label={H.wound} />}</b><strong>{levelText(hero.level.stats[s])}</strong><Bar hero={hero} stat={s} /><small title={H.knownTip}>{knownText(hero.level.stats[s])}</small><Icon name="chevronRight" /><span>{line(s)}</span></button></li>
        ))}
      </ul>
    </>
  );
}

function QuestRow({ hero, plan, text, tags, onOpen }: { hero: HeroView; plan: QuestPlan; text: string; tags: string[]; onOpen: () => void }) {
  const g = gains(hero, plan);
  const bad = shelfOf(plan) === 'critical';
  return (
    <li><button type="button" onClick={onOpen}>
      <span className={`pr-mark ${bad ? 'is-bad' : ''}`}><Icon name={bad ? 'alert' : 'todo'} label={plan.wound ? H.wound : bad ? T.stat.ranks.critical : undefined} /></span>
      <span className="pr-answer-main"><b>{plan.title}</b><span>{text}</span>{tags.length > 0 && <span className="pr-notes">{tags.map((t) => <em key={t} className="pr-tag">{t}</em>)}</span>}</span>{g && <Gain>{g}</Gain>}<Icon name="chevronRight" className="pr-chevron" />
    </button></li>
  );
}

/** Без ответа заданием не станет: сначала нужна проверка. Чего ждём, решает то, чем на неё отвечают. */
function Unknown({ hero, stage }: { hero: HeroView; stage: Stage }) {
  const { state, go } = useApp();
  const kit = kitFor(hero);
  const ids = hero.ready.find((r) => r.stage === stage)?.unknown ?? [];
  if (ids.length === 0) return null;
  const checks = ids.map((id) => kit.get(id)!);
  const asks = checks.filter((c) => c.by !== 'owner' && c.by !== 'trial' && kit.assessed.includes(c.stat));
  const stats = kit.assessed.filter((s) => asks.some((c) => c.stat === s));
  const trial = checks.some((c) => c.by !== 'owner');
  // Ни об одной ещё не спрашивали — остальное перечитывать незачем.
  const first = asks.every((c) => !hero.answers[c.id]);
  const to = (): void => go(stats.length > 0 ? { at: 'assess', id: hero.id, stats, ...(first ? { missing: true } : {}) } : trial ? { at: 'trial', id: hero.id, fresh: true } : { at: 'hero', id: hero.id, stat: 'use' });
  return <div className="pr-notice"><Icon name="question" /><p><b>{T.ready.unknown(ids.length)}.</b> {T.ready.unknownText}</p>{!jobOf(state.jobs, hero.id) && <Button size="sm" onClick={to}>{stats.length > 0 ? (first ? H.assess : H.recheck) : trial ? H.toTrial : T.open}</Button>}</div>;
}

/** Критичного и важного не осталось: дальше выпускать или сначала ответить на обязательное. */
function Shipping({ hero, small }: { hero: HeroView; small: boolean }) {
  const kit = kitFor(hero);
  const s = ship(kit, hero, hero.tasks);
  if (!s) return null;
  const paper = isPaper(hero.type);
  const blank = kit.checks.filter((c) => (hero.answers[c.id]?.verdict ?? 'unknown') === 'unknown' && !hero.waiting.includes(c.id)).length;
  return s.say === 'ship'
    ? <div className="pr-notice"><span className="pr-mark is-ok"><Icon name="check" /></span><p><b>{T.ready.clear}</b> {T.ready.ship(paper, small)}{blank > 0 && ` ${T.ready.shipBlank(plural(blank, ...T.ready.checks))}`}</p></div>
    : <div className="pr-notice"><Icon name="info" /><p><b>{T.ready.clear}</b> {T.ready.shipEarly(paper, `${s.checks.slice(0, 3).map((c) => `«${c.title}»`).join(', ')}${s.checks.length > 3 ? ` ${T.stat.more(s.checks.length - 3)}` : ''}`)}</p></div>;
}

/** Старые находки без важности. Сама программа о них не спрашивает: это запросы человека. */
function Unranked({ hero }: { hero: HeroView }) {
  const { state, ask } = useApp();
  const u = hero.unranked;
  if (!u || jobOf(state.jobs, hero.id)) return null;
  const many = (n: number): string => plural(n, ...H.unrankedForms);
  return u.flaws === 0
    ? <div className="pr-notice"><Icon name="info" /><p><b>{H.rankGone(many(u.gone))}</b> {H.rankGoneText}</p></div>
    : <div className="pr-notice"><Icon name="info" /><p><b>{H.unranked(many(u.flaws))}</b> {H.unrankedText(plural(u.asks, ...H.askForms))}{u.note && ` ${H.rankLast(u.note)}`}</p><Button size="sm" onClick={() => void ask('rankFlaws', hero.id)}>{H.rank}</Button></div>;
}

function Quests({ hero, stage }: { hero: HeroView; stage: Stage }) {
  const { state, go } = useApp();
  const show = useShow();
  const { working, offers, drafts, count } = rowsOf(hero, stage === hero.stage ? 'all' : stage);
  useLook(working.length > 0);
  const owner = hero.owner.map((id) => kitOf(hero.type).get(id)!).filter((x) => needed(x, stage) && (wordOn(hero, x.id) || !working.some((q) => q.plan.checks.includes(x.id))));
  const unknown = hero.ready.find((r) => r.stage === stage)?.unknown.length ?? 0;
  const teacher = (q: TaskView): string[] => { const t = state.heroes.find((h) => h.id === q.lesson?.teacher); return t ? [H.lessonAt(t.name)] : []; };
  const open = (q: TaskView) => (): void => go({ at: 'quest', id: hero.id, quest: q.id });
  const small = kitOf(hero.type).checks.filter((c) => needed(c, stage)).flatMap((c) => ofProgram(hero.answers[c.id])?.probe?.minor ?? []);
  // Совет — о своей ступени: на чужой он говорил бы не о том, что видно.
  const advice = stage === hero.stage && ship(kitFor(hero), hero, hero.tasks) !== null;
  const shelves = SHELVES.map((shelf) => ({ shelf, offers: offers.filter((o) => shelfOf(o.plan) === shelf), drafts: drafts.filter((q) => shelfOf(q.plan) === shelf) })).filter((s) => s.offers.length + s.drafts.length > 0);
  const single = shelves.length === 1 && shelves[0]!.shelf === 'rest';
  const hint = (shelf: Shelf): string | undefined => (single ? undefined : shelf === 'critical' && isPaper(hero.type) ? T.armory.shelfHintPaper : T.armory.shelfHints[shelf]);
  return (
    <>
      {hero.stage !== 'me' && <div className="pr-whom"><Chips label={T.ready.stage} value={stage} options={STAGES.filter((s) => needed({ from: s }, hero.stage)).map((s) => ({ value: s, label: STAGE_NAMES[s] }))} onPick={(s) => go({ at: 'hero', id: hero.id, tab: 'quests', stage: s })} /><small>{T.ready.hints[stage]}</small></div>}
      {stage === hero.stage && <Unranked hero={hero} />}
      {advice && <Shipping hero={hero} small={small.length > 0} />}
      {count === 0 && !advice && <Proof mood={unknown > 0 ? 'unknown' : 'proven'}><h3>{T.ready.none(STAGE_NAMES[stage])}</h3><p>{T.ready.noneText}</p></Proof>}
      {working.length > 0 && <section><Head title={H.working} /><ul className="pr-quests">{working.map((q) => <QuestRow hero={hero} key={q.id} plan={q.plan} text={workText(q)} tags={[...teacher(q), ...queueTags(q)]} onOpen={open(q)} />)}</ul></section>}
      {shelves.map((s) => (
        <section key={s.shelf}>
          <Head title={single ? T.armory.quests : T.armory.shelves[s.shelf]} hint={hint(s.shelf)} />
          <ul className="pr-quests">
            {s.offers.map(({ plan, draft }) => <QuestRow hero={hero} key={plan.key} plan={plan} text={reasonOf(plan)} tags={draft ? [H.draft] : []} onOpen={() => void show(hero, 'showQuest', plan.key)} />)}
            {s.drafts.map((q) => <QuestRow hero={hero} key={q.id} plan={q.plan} text={reasonOf(q.plan)} tags={[...teacher(q), H.draft]} onOpen={open(q)} />)}
          </ul>
        </section>
      ))}
      {owner.length > 0 && (
        <section>
          <Head title={H.owner} hint={H.ownerHint} />
          <ul className="pr-quests">{owner.map((x) => <li key={x.id}><button type="button" onClick={() => go({ at: 'hero', id: hero.id, stat: x.stat, check: x.id })}><span className="pr-mark"><Icon name="question" /></span><span className="pr-answer-main"><b>{x.todo}</b><span>{wordOn(hero, x.id) ? `${wordOn(hero, x.id)!.agent}: ${wordOn(hero, x.id)!.why}` : H.needChats}</span></span><Icon name="chevronRight" className="pr-chevron" /></button></li>)}</ul>
        </section>
      )}
      <Unknown hero={hero} stage={stage} />
      <Trifles hero={hero} list={small} />
    </>
  );
}

/** Героя ещё не изучали: что проверим и сколько это займёт. */
function Fresh({ hero, onStudy }: { hero: HeroView; onStudy: () => void }) {
  const { state } = useApp();
  const kit = kitFor(hero);
  const n = kit.assessed.length;
  const time = usual(state.heroes, firstEffort(state), n);
  return (
    <>
      <Proof mood="unknown" action={<Button variant="primary" onClick={onStudy}>{H.study}</Button>}><h3>{H.freshTitle}</h3><p>{H.freshText(isPaper(hero.type))}</p><p className="pr-muted">{H.freshPlan(plural(n, ...H.statForms), big(time ? usualText(time) : about(estimate(hero, n))))}</p></Proof>
      <section><Head title={H.freshStats} /><ul className="pr-plan">{kit.stats.map((s) => <li key={s}><b>{kit.names[s]}</b><small>{kit.assessed.includes(s) ? plural(kit.of(s).length, ...H.checkForms) : s === 'tst' ? H.freshTrial : H.freshOwner}</small></li>)}</ul></section>
    </>
  );
}

export function HeroCard({ id, stat, check, tab = 'stats', stage: asked, why, log }: { id: string; stat?: Stat; check?: string; tab?: HeroTab; stage?: Stage; why: Opened; log: [LogView, (v: LogView) => void] }) {
  const { state, go } = useApp();
  const hero = useHero(id)!;
  const stage = asked && needed({ from: asked }, hero.stage) ? asked : hero.stage;
  const { scenes, done } = useFrame();
  const wide = useWide();
  const busy = jobOf(state.jobs, id) !== undefined;
  const stats = tab === 'stats';
  const again = (): void => go({ at: 'assess', id });
  return (
    <main className="pr-card">
      {stats && !stat && !busy && hero.assessedAt && <Acts><Button size="sm" icon="refresh" onClick={again} {...(wide ? {} : { label: H.recheck, tipAlign: 'end' })}>{wide && H.recheck}</Button></Acts>}
      <div className="pr-card-side">
        {scenes.length > 0 && <News hero={hero} scenes={scenes} onDone={done} />}
        {/* Ключ: другая вкладка проявляется заново, а новости над ней стоят на месте. */}
        <div key={stat ?? tab} className="pr-enter">
        {!stat && <Notices hero={hero} />}
        {!stat && stats && <Doubts hero={hero} />}
        {stat ? <StatPanel key={`${stat}:${check ?? ''}`} hero={hero} stat={stat} check={check} notices={<Notices hero={hero} />} /> : hero.grade === null ? (
          <>{!busy && !hero.left && <Fresh hero={hero} onStudy={again} />}</>
        ) : (
          <>
            {stats && <Stats hero={hero} why={why} onStat={(s) => go({ at: 'hero', id, stat: s })} />}
            {tab === 'quests' && <Quests hero={hero} stage={stage} />}
            {tab === 'lessons' && <Lessons hero={hero} />}
            {tab === 'trials' && <Trials hero={hero} />}
            {stats && <History hero={hero} view={log[0]} onView={log[1]} />}
          </>
        )}
        </div>
      </div>
      {stats && !stat && hero.grade !== null && rowsOf(hero).working.length + rowsOf(hero).offers.length > 0 && <div className="pr-stick"><Next hero={hero} /></div>}
    </main>
  );
}

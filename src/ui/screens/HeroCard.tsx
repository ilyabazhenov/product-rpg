import { useEffect, useRef } from 'react';
import type { HeroView, Scene, TaskView } from '../../contract/state.ts';
import { isPending } from '../../core/accepted.ts';
import { kitFor, kitOf, needed, said, titleOf } from '../../core/checks.ts';
import { mayRead } from '../../core/consent.ts';
import { STAGE_NAMES, STAT_NAMES } from '../../core/names.ts';
import { isFresh, unasked, unassessed } from '../../core/levels.ts';
import { ofProgram } from '../../core/change.ts';
import { grows } from '../../core/quest.ts';
import { ship, type Ship } from '../../core/ship.ts';
import { STAGES, type Stage, type Stat } from '../../core/types.ts';
import { useApp, useHero, useLook, useShow } from '../app.ts';
import { about, big, estimate, jobOf, knownText, levelText, moment, plural, shortPath, usual, usualText } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { checkable, finished, gains, hasFolder, hasNext, queueTags, reasonOf, rowsOf, watchAt, weakFirst, wordOn, workText } from '../lines.ts';
import { liveOf } from '../history.ts';
import type { HeroTab } from '../places.ts';
import { Bar, Chips, Gain, Head, JobNote, Legend, Proof, problemText, tied } from '../parts/common.tsx';
import { Acts, useFrame, useWide } from '../parts/HeroFrame.tsx';
import { History, type LogView } from '../parts/History.tsx';
import { Ready } from '../parts/Ready.tsx';
import { Aside, FocusList, QuestRow, unpicked } from '../parts/Focus.tsx';
import { firstEffort } from '../parts/RunnerPicker.tsx';
import { WaitLine } from '../parts/Waits.tsx';
import { Goal } from '../parts/Whom.tsx';
import { noteText, T } from '../texts.ts';
import { Lessons } from './Lessons.tsx';
import { StatPanel } from './StatPanel.tsx';
import { Trials } from './Trials.tsx';

const H = T.hero;

function News({ scenes, onDone }: { scenes: Scene[]; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  // «Засчитано» говорим, только когда засчитано всё, о чём здесь речь.
  const refused = scenes.some((s) => s.refused);
  return (
    <div className="pr-news" ref={ref} tabIndex={-1} role="status">
      <Proof mood={refused ? 'unknown' : 'proven'} quiet={refused} action={<Button size="sm" onClick={onDone}>{H.sceneDone}</Button>}>
        {scenes.map((s, i) => (
          <p key={i}><b>{noteText(s.title)}.</b> {s.from !== s.to ? `${tied(`${STAT_NAMES[s.stat]} ${H.changed(String(s.from ?? '?'), String(s.to ?? '?'))}`)}. ` : ''}{s.healed.length > 0 ? `${H.healed(s.healed.map((id) => titleOf(id) ?? id).join('; '))}.` : s.from === null && s.to === null ? H.defended : ''}{s.refused && ` ${H.refused}`}</p>
        ))}
      </Proof>
    </div>
  );
}

/** Что сейчас важнее всего: работа идёт, остановилась, устарело, источник пропал. */
/** Общую проверку прервало закрытие программы или удаление героя. Сама она не продолжается: каждая проверка тратит подписку. */
function Halted({ hero }: { hero: HeroView }) {
  const { state, go, ask } = useApp();
  const b = hero.batch;
  if (!b || b.live || b.left.length === 0) return null;
  const done = b.accepted + b.refused;
  const busy = state.waits.some((w) => w.kind === 'start');
  return (
    <div className="pr-notice"><Icon name="info" /><p><b>{T.batch.halted}</b> {T.batch.haltedText(done, done + b.failed + b.left.length, b.left.length, b.failed)}</p>
      {/* Согласие дают на экране проверки. */}
      {busy ? <WaitLine kind="start">{T.batch.taking}</WaitLine> : <Button size="sm" onClick={() => (b.by && !mayRead(hero, b.by.runner) ? go({ at: 'checkAll', id: hero.id }) : void ask('resumeBatch', hero.id))}>{H.resume}</Button>}
      {!busy && <Button size="sm" variant="ghost" onClick={() => void ask('forgetBatch', hero.id)}>{T.batch.forget}</Button>}</div>
  );
}

function Notices({ hero, feed = false }: { hero: HeroView; /** Лента: идущую проверку она показывает сама. */ feed?: boolean }) {
  const { state, go, ask, toast } = useApp();
  const job = jobOf(state.jobs, hero.id);
  const forget = async (): Promise<void> => {
    if (await ask('forgetLeft', hero.id)) toast({ text: H.forgotten(hero.name), key: `left-${hero.id}`, tone: 'info', action: { label: T.undo, run: () => void ask('bringBackLeft', hero.id) } });
  };
  const reopen = (): void => go({ at: 'assess', id: hero.id, stats: hero.left!.stats, ...(hero.left!.missing ? { missing: true } : {}) });
  const waiting = (hero.objections ?? []).filter((o) => isPending(o) && needed(kitOf(hero.type).get(o.check)!, hero.stage));
  const objected = waiting[0];
  const bad = hero.sourceViews.filter((s) => s.problem && !(job?.kind === 'download' && s.problem === 'notLoaded'));
  return (
    <>
      {job && !(feed && liveOf(job, hero)) && <JobNote job={job} onWatch={() => go(watchAt(job))} />}
      {bad.map((s) => <div key={s.id} className="pr-notice is-bad"><Icon name="alert" /><p>{problemText(s)}{hero.assessedAt ? `. ${T.sourceStays}` : ''}</p>{!job && hero.sources.some((x) => x.id === s.id && x.kind === 'repo') && <Button size="sm" icon="refresh" onClick={() => void ask('reload', hero.id)}>{H.load}</Button>}<Button size="sm" variant="ghost" onClick={() => go({ at: 'tune', id: hero.id })}>{H.tune}</Button></div>)}
      {!job && hero.sources.map((s) => s.kind === 'repo' && s.into && <div key={`into-${s.id}`} className="pr-notice"><Icon name="info" /><p><b>{H.cut}</b> {H.cutText(shortPath(s.into))}</p><Button size="sm" icon="download" onClick={() => void ask('leftDownload', hero.id, s.id, true)}>{H.cutAgain}</Button><Button size="sm" variant="ghost" onClick={() => void ask('leftDownload', hero.id, s.id, false)}>{H.cutForget}</Button></div>)}
      {objected && <div className="pr-notice"><Icon name="info" /><p><b>{H.objected(plural(waiting.filter((o) => o.flaw).length, ...H.flawForms), plural(waiting.filter((o) => !o.flaw).length, ...H.answerForms))}</b> {H.objectedText(waiting.length === 1)}</p><Button size="sm" onClick={() => go({ at: 'hero', id: hero.id, stat: kitOf(hero.type).get(objected.check)!.stat, check: objected.check })}>{H.look}</Button></div>}
      {!job && <Halted hero={hero} />}
      {!job && hero.left && (
        <div className="pr-notice"><Icon name="info" /><p><b>{H.left(hero.left.why)}.</b> {H.leftStats(hero.left.stats.map((s) => STAT_NAMES[s]).join(', '))}{hero.left.until ? `. ${H.back(moment(hero.left.until))}` : ''}</p>
          {/* Согласия не хватает — дать его можно только на экране оценки. */}
          <Button size="sm" onClick={() => { if (!mayRead(hero, hero.left!.by.runner)) reopen(); else void ask('resume', hero.id, null).then((r) => { if (r) go({ at: 'run', id: hero.id }); }); }}>{H.resume}</Button>
          <Button size="sm" variant="ghost" onClick={reopen}>{H.resumeOther}</Button>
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
      {!job && !hero.left && fresh.length > 0 && !part && <div className="pr-notice"><Icon name="info" /><p><b>{H.notYet(fresh.map((s) => STAT_NAMES[s]).join(', '))}</b> {H.notYetText}</p><Button size="sm" onClick={() => go({ at: 'assess', id: hero.id, stats: fresh })}>{H.assess}</Button></div>}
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
  const list = (): void => go({ at: 'hero', id: hero.id, tab: 'quests' });
  if (working.length > 1) return <div className="pr-next"><span><b>{T.armory.working(plural(working.length, ...T.armory.taskForms))}</b></span><Button variant="primary" onClick={list}>{T.armory.toQuests}</Button></div>;
  const [q] = working;
  const plan = q?.plan ?? offers[0]?.plan;
  if (!plan) return finished(hero) ? <div className="pr-next"><span><b>{hero.focus!.picked === 0 ? T.focus.calm : T.focus.done}</b></span><Button onClick={list}>{T.armory.toQuests}</Button></div> : null;
  const gain = plan.gains.find(grows);
  const open = (): void => { if (q) go({ at: 'quest', id: hero.id, quest: q.id }); else void show(hero, 'showQuest', plan.key); };
  return <div className="pr-next"><span><small>{q ? H.current : H.next}</small><b>{plan.title}</b>{gain && <Gain>{gains(plan)}</Gain>}</span><Button variant="primary" onClick={open}>{q ? H.openQuest : H.take(STAT_NAMES[gain?.stat ?? kitOf(hero.type).get(plan.checks[0]!)?.stat ?? 'ui'])}</Button></div>;
}

/** Раскрыта ли карточка «можно ли отдать». Хранит экран выше: этот пересоздаётся при каждом переходе. */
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
          <li key={s}><button type="button" onClick={() => onStat(s)}><b>{STAT_NAMES[s]}{hero.level.stats[s].wounds.length > 0 && <Icon name="alert" size={14} label={H.wound} />}</b><strong>{levelText(hero.level.stats[s])}</strong><Bar hero={hero} stat={s} /><small title={H.knownTip}>{knownText(hero.level.stats[s])}</small><Icon name="chevronRight" /><span>{line(s)}</span></button></li>
        ))}
      </ul>
    </>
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

/** Первой версии ещё не было: так сказала модель, и программа выпуска не увидела. */
const unborn = (hero: HeroView): boolean => hero.unreleased && hero.release?.seen === false;

/** Что с выпуском: исправить, перепроверить, сначала ответить на обязательное или выпускать. */
function Shipping({ hero, s }: { hero: HeroView; s: Ship }) {
  const { state, go, ask } = useApp();
  const R = T.ready;
  const kit = kitFor(hero);
  const busy = jobOf(state.jobs, hero.id) !== undefined;
  if (s.say === 'fix') return <div className="pr-notice is-bad"><Icon name="alert" /><p>{unborn(hero) ? <><b>{R.unborn}</b> {R.fix(plural(s.spots.length, ...R.criticalForms))}</> : <b>{R.fix(plural(s.spots.length, ...R.criticalForms))}</b>} {R.fixText}</p></div>;
  if (s.say === 'recheck') {
    const can = (hero.unranked?.flaws ?? 0) > 0;
    // То же узнает «Выбрать главное»: одно действие вместо двух.
    const first = unpicked(hero);
    const stats = kit.assessed.filter((x) => s.spots.some((p) => p.check.stat === x));
    return (
      <div className="pr-notice"><Icon name="info" /><p><b>{R.check(plural(s.spots.length, ...R.criticalForms))}</b> {!can ? R.checkStudy : first ? R.checkText : `${R.checkText} ${H.askLimit(plural(hero.unranked!.asks, ...H.askForms))}`}{hero.unranked?.note && ` ${H.rankLast(hero.unranked.note)}`}</p>
        {!busy && !(can && first) && <Button size="sm" onClick={() => { if (can) void ask('rankFlaws', hero.id); else go({ at: 'assess', id: hero.id, stats }); }}>{can ? R.checkAgain : H.recheck}</Button>}</div>
    );
  }
  if (s.say === 'ask') return <div className="pr-notice"><Icon name="info" /><p><b>{R.clear}</b> {R.shipEarly(`${s.checks.slice(0, 3).map((c) => T.quote(said(c).title)).join(', ')}${s.checks.length > 3 ? ` ${T.stat.more(s.checks.length - 3)}` : ''}`)}</p></div>;
  const blank = kit.checks.filter((c) => (hero.answers[c.id]?.verdict ?? 'unknown') === 'unknown' && !hero.waiting.includes(c.id)).length;
  return <div className="pr-notice"><span className="pr-mark is-ok"><Icon name="check" /></span><p>{unborn(hero) ? <><b>{R.first}</b> {R.clear}</> : <b>{R.clear}</b>} {R.ship}{s.polish.length > 0 && ` ${R.shipPolish(plural(s.polish.length, ...R.halfForms))}`}{blank > 0 && ` ${R.shipBlank(plural(blank, ...R.checks))}`}</p></div>;
}

/** Старые находки без важности. Сама программа о них не спрашивает: это запросы человека. */
function Unranked({ hero }: { hero: HeroView }) {
  const { state, ask } = useApp();
  const u = hero.unranked;
  // Важность известна у всех: подтвердить «критично» предлагает строка о выпуске.
  if (!u || (u.blank === 0 && u.gone === 0) || jobOf(state.jobs, hero.id)) return null;
  const many = (n: number): string => plural(n, ...H.unrankedForms);
  return u.flaws === 0
    ? <div className="pr-notice"><Icon name="info" /><p><b>{H.rankGone(many(u.gone))}</b> {H.rankGoneText}</p></div>
    : <div className="pr-notice"><Icon name="info" /><p><b>{H.unranked(many(u.blank))}</b> {H.unrankedText} {H.askLimit(plural(u.asks, ...H.askForms))}{u.note && ` ${H.rankLast(u.note)}`}</p><Button size="sm" onClick={() => void ask('rankFlaws', hero.id)}>{H.rank}</Button></div>;
}

function Quests({ hero, stage }: { hero: HeroView; stage: Stage }) {
  const { state, go, ask } = useApp();
  const rows = rowsOf(hero, stage === hero.stage ? 'all' : stage);
  const { working, drafts, count } = rows;
  useLook(working.length > 0);
  const owner = hero.owner.map((id) => kitOf(hero.type).get(id)!).filter((x) => needed(x, stage) && (wordOn(hero, x.id) || !working.some((q) => q.plan.checks.includes(x.id))));
  const unknown = hero.ready.find((r) => r.stage === stage)?.unknown.length ?? 0;
  const teacher = (q: TaskView): string[] => { const t = state.heroes.find((h) => h.id === q.lesson?.teacher); return t ? [H.lessonAt(t.name)] : []; };
  const open = (q: TaskView) => (): void => go({ at: 'quest', id: hero.id, quest: q.id });
  const small = kitOf(hero.type).checks.filter((c) => needed(c, stage)).flatMap((c) => ofProgram(hero.answers[c.id])?.probe?.minor ?? []);
  // Совет — о своей ступени: на чужой он говорил бы не о том, что видно.
  const s = stage === hero.stage ? ship(kitFor(hero), hero) : null;
  return (
    <>
      {hero.stage !== 'me' && <div className="pr-whom"><Chips label={T.ready.stage} value={stage} options={STAGES.filter((s) => needed({ from: s }, hero.stage)).map((s) => ({ value: s, label: STAGE_NAMES[s] }))} onPick={(s) => go({ at: 'hero', id: hero.id, tab: 'quests', stage: s })} /><small>{T.ready.hints[stage]}</small></div>}
      {s && <Shipping hero={hero} s={s} />}
      {stage === hero.stage && s?.say !== 'recheck' && !unpicked(hero) && <Unranked hero={hero} />}
      {count === 0 && rows.aside.length === 0 && !s && <Proof mood={unknown > 0 ? 'unknown' : 'proven'}><h3>{T.ready.none[stage]}</h3><p>{T.ready.noneText}</p></Proof>}
      {working.length > 0 && <section><Head title={H.working}>{hero.batch?.live ? <Button size="sm" variant="ghost" icon="stop" onClick={() => void ask('stopAll', hero.id)}>{T.batch.stop}</Button> : checkable(hero).length > 1 && <Button size="sm" onClick={() => go({ at: 'checkAll', id: hero.id })}>{T.batch.all}</Button>}</Head><ul className="pr-quests">{working.map((q) => <QuestRow key={q.id} plan={q.plan} text={workText(hero, q)} tags={[...teacher(q), ...queueTags(q)]} onOpen={open(q)} />)}</ul></section>}
      <FocusList hero={hero} rows={rows} own={stage === hero.stage} after={s?.say === 'ship' && unborn(hero)} />
      {drafts.length > 0 && <section><Head title={H.drafts} /><ul className="pr-quests">{drafts.map((q) => <QuestRow key={q.id} plan={q.plan} text={reasonOf(q.plan)} tags={[...teacher(q), H.draft]} onOpen={open(q)} />)}</ul></section>}
      {owner.length > 0 && (
        <section>
          <Head title={H.owner} hint={H.ownerHint} />
          <ul className="pr-quests">{owner.map((x) => <li key={x.id}><button type="button" onClick={() => go({ at: 'hero', id: hero.id, stat: x.stat, check: x.id })}><span className="pr-mark"><Icon name="question" /></span><span className="pr-answer-main"><b>{said(x).todo}</b><span>{wordOn(hero, x.id) ? `${wordOn(hero, x.id)!.agent}: ${wordOn(hero, x.id)!.why}` : H.needChats(hasFolder(hero))}</span></span><Icon name="chevronRight" className="pr-chevron" /></button></li>)}</ul>
        </section>
      )}
      <Unknown hero={hero} stage={stage} />
      <Aside hero={hero} rows={rows.aside} small={small} />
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
      <Proof mood="unknown" action={<Button variant="primary" onClick={onStudy}>{H.study}</Button>}><h3>{H.freshTitle}</h3><p>{H.freshText}</p><p className="pr-muted">{H.freshPlan(plural(n, ...H.statForms), big(time ? usualText(time) : about(estimate(hero, n))))}</p></Proof>
      <section><Head title={H.freshStats} /><ul className="pr-plan">{kit.stats.map((s) => <li key={s}><b>{STAT_NAMES[s]}</b><small>{kit.assessed.includes(s) ? plural(kit.of(s).length, ...H.checkForms) : s === 'tst' ? H.freshTrial : H.freshOwner}</small></li>)}</ul></section>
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
        {scenes.length > 0 && <News scenes={scenes} onDone={done} />}
        {/* Ключ: другая вкладка проявляется заново, а новости над ней стоят на месте. */}
        <div key={stat ?? tab} className="pr-enter">
        {!stat && <Notices hero={hero} feed={tab === 'history'} />}
        {!stat && stats && <Doubts hero={hero} />}
        {stat ? <StatPanel key={`${stat}:${check ?? ''}`} hero={hero} stat={stat} check={check} notices={<Notices hero={hero} />} /> : tab === 'history' ? <History hero={hero} view={log[0]} onView={log[1]} /> : hero.grade === null ? (
          <>{!busy && !hero.left && <Fresh hero={hero} onStudy={again} />}</>
        ) : (
          <>
            {stats && <Stats hero={hero} why={why} onStat={(s) => go({ at: 'hero', id, stat: s })} />}
            {tab === 'quests' && <Quests hero={hero} stage={stage} />}
            {tab === 'lessons' && <Lessons hero={hero} />}
            {tab === 'trials' && <Trials hero={hero} />}
          </>
        )}
        </div>
      </div>
      {stats && !stat && hero.grade !== null && hasNext(hero) && <div className="pr-stick"><Next hero={hero} /></div>}
    </main>
  );
}

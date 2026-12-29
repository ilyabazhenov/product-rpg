import { useEffect, useRef, useState } from 'react';
import type { Result } from '../../contract/api.ts';
import type { Attack, HeroView, Trial, TrialProgress } from '../../contract/state.ts';
import { useApp, useHero, useShow } from '../app.ts';
import { about, duration, jobOf, plural, small } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { Icon } from '../kit/Icon.tsx';
import { kitFor } from '../../core/checks.ts';
import { mayRead } from '../../core/consent.ts';
import { inWork } from '../../core/quest.ts';
import { Check, Consent, Head, JobNote, Proof, useNow } from '../parts/common.tsx';
import { Acts, Back, Stop, useFrame, type Hit } from '../parts/HeroFrame.tsx';
import { counts, FIGHT, Pips } from '../parts/Pips.tsx';
import { effortProblem, firstEffort, RunnerPicker, vendorOf } from '../parts/RunnerPicker.tsx';
import { cancelWait, WaitLine } from '../parts/Waits.tsx';
import { T } from '../texts.ts';
import { scoreOf } from './Trials.tsx';

const R = T.trial;

function Blow({ a, n }: { a: Attack; n: number }) {
  const ok = a.outcome === 'blocked';
  return (
    <div className="pr-blow"><small>{counts(a) ? R.attack(n) : R.invalid}</small><h3>{a.title}</h3>
      <p className={ok ? 'is-ok' : a.outcome === 'missed' ? 'is-no' : ''}><b>{R[a.outcome]}</b></p>
      <p className="pr-muted">{ok ? R.by : a.outcome === 'missed' ? R.nobody : a.by}</p><code>{ok ? a.by : a.file}</code></div>
  );
}

function Live({ t, bet }: { t: TrialProgress; bet: number }) {
  const list = t.attacks.filter(counts);
  const last = t.attacks.at(-1);
  return (
    <>
      <Pips attacks={t.attacks} live={t.phase === 'fight'} />
      {t.phase !== 'fight' ? <Proof mood="checking"><p role="status">{R.phases[t.phase]}{t.phase === 'clean' ? `: ${R.clean(Math.min(3, t.clean + 1))}` : ''}</p>{t.log && <code>{t.log.slice(-200)}</code>}</Proof>
        : t.current ? <div className="pr-blow"><small>{R.attack(Math.min(FIGHT, list.length + 1))}</small><h3>{t.current.title}</h3><p><span className="hx-spin" /></p><code>{t.current.file}</code></div>
        : last ? <Blow a={last} n={list.length} />
        : <Proof mood="checking"><p role="status">{R.phases.fight}</p></Proof>}
      <p aria-live="polite">{t.attacks.length > 0 && R.score(list.filter((a) => a.outcome === 'blocked').length, bet)}</p>
    </>
  );
}

/** Пересмотр боя: те же удары, по одному. */
function Replay({ trial, onHit, onEnd }: { trial: Trial; onHit: (h: Hit) => void; onEnd: () => void }) {
  const list = trial.attacks.filter(counts);
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [paused, setPaused] = useState(false);
  const a = list[i];
  useEffect(() => {
    if (paused) return;
    if (!a) { onEnd(); return; }
    if (!shown) { onHit('fly'); const t = setTimeout(() => { setShown(true); onHit(a.outcome === 'blocked' ? 'ok' : 'no'); }, 500); return () => clearTimeout(t); }
    const t = setTimeout(() => { setShown(false); setI(i + 1); }, a.outcome === 'blocked' ? 1100 : 2300);
    return () => clearTimeout(t);
  }, [i, shown, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!a) return null;
  return (
    <>
      <Pips attacks={list.slice(0, shown ? i + 1 : i)} live />
      {shown ? <Blow a={a} n={i + 1} /> : <div className="pr-blow"><small>{R.attack(i + 1)}</small><h3>{a.title}</h3></div>}
      <div className="pr-foot"><Button onClick={() => setPaused(!paused)}>{paused ? R.go : R.pause}</Button><Button onClick={onEnd}>{R.skip}</Button></div>
    </>
  );
}

/** Удары, которые не считаются, с причиной у каждого. */
const Aside = ({ list, open }: { list: Attack[]; open?: boolean }) => (list.length === 0 ? null : <details className="pr-history pr-fold" open={open}><summary>{R.skipped}: {list.length}</summary><ul>{list.map((a) => <li key={a.id}><span>{a.title}</span><small>{a.by ?? R[a.outcome]}</small></li>)}</ul></details>);

function Outcome({ hero, trial, onReplay, onAgain }: { hero: HeroView; trial: Trial; onReplay: () => void; onAgain: () => void }) {
  const { ask } = useApp();
  const show = useShow();
  const { blocked, of } = scoreOf(trial);
  const last = hero.trials.at(-1)?.id === trial.id;
  const missed = trial.attacks.filter((a) => a.outcome === 'missed');
  const aside = trial.attacks.filter((a) => !counts(a));
  const others = [...hero.trials].reverse().filter((t) => !t.refused && t.id !== trial.id && scoreOf(t).of === FIGHT);
  if (trial.refused) return <Proof mood="unknown" action={<Button variant="primary" onClick={onAgain}>{R.again}</Button>}><h2>{R.refused}</h2><p>{trial.refused}</p>{hero.quests.some((q) => q.checks.includes('К1')) && <Button size="sm" onClick={() => void show(hero, 'showQuest', 'К1')}>{T.hero.openQuest}</Button>}</Proof>;
  const off = Math.abs(blocked - trial.bet);
  if (of === 0) return <><Proof mood="unknown" action={<Button variant="primary" onClick={onAgain}>{R.again}</Button>}><h2>{R.empty}</h2><p>{R.emptyText}</p></Proof><Aside list={aside} open /></>;
  return (
    <>
      <div><h2 className="pr-title">{R.result(blocked, of)}</h2><p className="pr-muted">{of < FIGHT ? R.short(of) : off === 0 ? R.exact : R.miss(trial.bet, off)}</p></div>
      <Pips attacks={trial.attacks} />
      <p className="pr-muted">{[R.tests(String(trial.tests)), duration(trial.ms), trial.flaky.length ? R.flaky(trial.flaky.join(', ')) : null].filter(Boolean).join('. ')}</p>
      {trial.unread && <div className="pr-notice is-bad"><Icon name="alert" /><p><b>{R.unread}.</b> {trial.unread}. {R.unreadText}</p></div>}
      {missed.length === 0 ? <Proof mood="proven"><p>{R.clear}</p></Proof> : (
        <section><Head title={R.broke} hint={plural(missed.length, ...R.places)} />
          <ul className="pr-quests">{missed.map((a) => <li key={a.id}><div><span className={`pr-mark is-${a.defended ? 'ok' : 'bad'}`}><Icon name={a.defended ? 'check' : 'alert'} /></span><span className="pr-answer-main"><b>{a.title}</b><code>{a.file}</code>{hero.tasks.some((q) => inWork(q) && q.attackId === a.id) && <span className="pr-notes"><em className="pr-tag">{T.hero.working}</em></span>}</span>
            {a.defended ? <small>{R.defended}</small> : last && <><Button variant="ghost" size="sm" tip={R.disputeTip} tipAlign="end" onClick={() => void ask('disputeAttack', hero.id, a.id)}>{R.dispute}</Button><Button size="sm" onClick={() => void show(hero, 'showAttack', a.id)}>{T.hero.openQuest}</Button></>}</div></li>)}</ul></section>
      )}
      <Aside list={aside} />
      {others.length > 0 && <details className="pr-history pr-fold"><summary>{R.bets}</summary><ul>{others.map((t) => <li key={t.id}><span>{R.betLine(t.bet, scoreOf(t).blocked)}</span></li>)}</ul></details>}
      <div className="pr-foot"><Button icon="refresh" onClick={onAgain}>{R.again}</Button><Button variant="ghost" onClick={onReplay}>{R.replay}</Button></div>
    </>
  );
}

type Guess = Result<'guessTests'>;

function Bet({ hero, note }: { hero: HeroView; note: string | null }) {
  const { state, ask } = useApp();
  const [bet, setBet] = useState<number | null>(null);
  const [by, setBy] = useState(() => firstEffort(state));
  const [command, setCommand] = useState(hero.testCommand ?? '');
  const [guess, setGuess] = useState<Guess | null>(null);
  const [run, setRun] = useState(false);
  const [libs, setLibs] = useState(false);
  const [agreed, setAgreed] = useState(false);
  useEffect(() => {
    let live = true;
    void ask('guessTests', hero.id).then((r) => { if (!live) return; setGuess(r?.value ?? { command: null, install: null, seconds: null, why: null, guess: null, extra: { always: [], own: [] } }); if (r?.value.command) setCommand((c) => c || r.value.command!); });
    return () => { live = false; cancelWait('tests'); };
  }, [hero.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = hero.trials.at(-1);
  const vendor = vendorOf(state, by.runner);
  const known = mayRead(hero, by.runner);
  // Отдельные тесты запускаем только рядом с командой самого проекта.
  const extra = guess ? [...guess.extra.always, ...(command.trim() === guess.guess ? guess.extra.own : [])] : [];
  const why = bet === null ? R.needBet : !command.trim() ? R.needCommand : !run || (guess?.install && !libs) ? R.needConsent : effortProblem(state, by) ?? (!known && !agreed ? T.assess.needConsent : null);
  return (
    <>
      {note && <div className="pr-notice" role="status"><Icon name="info" /><p>{note}</p></div>}
      {kitFor(hero).of('tst').length === 0 && <div className="pr-notice"><Icon name="info" /><p>{T.picks.trial}</p></div>}
      <div><h2 className="pr-title">{R.betTitle}</h2><p className="pr-muted">{R.betText}{last && !last.refused && scoreOf(last).of > 0 && ` ${R.lastTime(small(R.result(scoreOf(last).blocked, scoreOf(last).of)))}`}</p></div>
      <div className="pr-bets" role="group" aria-label={R.bet}>{Array.from({ length: FIGHT + 1 }, (_, n) => <button key={n} type="button" aria-pressed={bet === n} onClick={() => setBet(n)}>{n}</button>)}</div>
      <Field label={R.command} hint={guess === null ? undefined : guess.command === null && !hero.testCommand ? guess.why ?? R.commandNone : R.commandHint}>{({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} className="is-mono" value={command} maxLength={500} onChange={(e) => { setCommand(e.target.value); setRun(false); }} />}</Field>
      {guess === null && <WaitLine kind="tests" />}
      <Check checked={run} disabled={!command.trim()} onChange={setRun} hint={extra.length > 0 ? R.extra(extra.join(', ')) : undefined}>{R.consent}</Check>
      {guess?.install && <Check checked={libs} onChange={setLibs}>{R.install(guess.install)}</Check>}
      <RunnerPicker value={by} onChange={(e) => { if (e.runner !== by.runner) setAgreed(false); setBy(e); }} title={R.who} />
      {!known && <Consent hero={hero} vendor={vendor} checked={agreed} onChange={setAgreed} />}
      <div className="pr-foot"><Button variant="primary" disabled={why !== null} onClick={() => void ask('trial', hero.id, bet!, { command, install: guess?.install && libs ? guess.install : null }, by, agreed || known)}>{R.start}</Button>
        <small>{why ?? (guess?.seconds ? R.time(duration(guess.seconds * 1000), about(guess.seconds * 1000 * 18 + 4 * 60_000)) : R.timeUnknown)}</small></div>
    </>
  );
}

export function TrialScreen({ id, fresh, trial }: { id: string; fresh?: boolean; trial?: string }) {
  const { state } = useApp();
  const hero = useHero(id)!;
  const job = jobOf(state.jobs, id);
  const live = job?.kind === 'trial' ? job.trial : null;
  const last = hero.trials.at(-1);
  const [mode, setMode] = useState<'result' | 'bet' | 'replay'>(last && !fresh ? 'result' : 'bet');
  /** Открытый прошлый бой. Начали новый — дальше показываем его итог. */
  const [past, setPast] = useState(trial);
  const shown = hero.trials.find((t) => t.id === past) ?? last;
  const { setHit } = useFrame();
  // Ушли посреди удара — на сцене его больше нет.
  useEffect(() => () => setHit(''), [setHit]);
  const now = useNow(live !== null);
  const seen = useRef(0);
  const n = live?.attacks.length ?? 0;
  const was = useRef(live !== null);
  const [note, setNote] = useState<string | null>(null);
  /** Последний бой до этого: по нему видно, что нынешний закончился, а не прерван. */
  const before = useRef(last?.id);
  const stopped = useRef(false);
  if (live) stopped.current = job!.stopping;
  // Бой кончился — показываем итог; прервали — снова ставку, а не прошлый бой под видом нового.
  useEffect(() => {
    if (was.current && !live) {
      const done = last !== undefined && last.id !== before.current;
      setNote(done ? null : stopped.current ? R.stopped : R.cut);
      setMode(done ? 'result' : 'bet');
      setHit('');
    }
    if (live) { before.current = last?.id; setPast(undefined); }
    was.current = live !== null;
  }, [live !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live) { seen.current = 0; return; }
    const a = live.attacks.at(-1);
    if (n > seen.current && a && counts(a)) setHit(a.outcome === 'blocked' ? 'ok' : 'no'); else if (live.current) setHit('fly');
    seen.current = n;
  }, [n, live?.current?.title]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className="pr-form">
      {job && live && <Acts><small className="tnum">{duration(now - Date.parse(job.startedAt))}</small><Stop job={job} /></Acts>}
      <Back />
      {live ? <><Live t={live} bet={live.bet} /><div className="pr-foot"><small>{T.run.leave}</small></div></>
        : job ? <JobNote job={job} />
        : mode === 'replay' && shown ? <Replay trial={shown} onHit={setHit} onEnd={() => { setHit(''); setMode('result'); }} />
        : mode === 'result' && shown ? <Outcome hero={hero} trial={shown} onReplay={() => setMode('replay')} onAgain={() => { setNote(null); setPast(undefined); setMode('bet'); }} /> : <Bet hero={hero} note={note} />}
    </main>
  );
}

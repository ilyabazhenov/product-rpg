import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { isPending, objectionTo } from '../../core/accepted.ts';
import { ofProgram } from '../../core/change.ts';
import { kitFor, said as saidOf } from '../../core/checks.ts';
import { GEAR_NAMES, STAT_NAMES } from '../../core/names.ts';
import { hasGear } from '../parts/Figure.tsx';
import type { Answer, Check, Probe, Stat, Verdict } from '../../core/types.ts';
import { useApp, useShow } from '../app.ts';
import { dated, day, huntLines, judgeName, knownText, levelText, plural, uncertain } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { Icon } from '../kit/Icon.tsx';
import { isFresh } from '../../core/levels.ts';
import { inWork } from '../../core/quest.ts';
import { WhyChanged } from '../parts/Change.tsx';
import { Bar, Chips, MARK, Proof, WOUND_MARK } from '../parts/common.tsx';
import { Doubted, Findings, Objected, Taken, Trifles } from '../parts/Findings.tsx';
import { Back } from '../parts/HeroFrame.tsx';
import { Proofs } from '../parts/Proofs.tsx';
import { flawsOf, foundText, restOfProofs, uncommittedText } from '../proofs.ts';
import { whyKept } from '../picks.ts';
import { T } from '../texts.ts';
import { LANGUAGE } from '../texts/language.ts';
import { isForeign } from '../../lang/index.ts';
import { Usage } from './Usage.tsx';

const S = T.stat;
const RANK: Record<Verdict, number> = { no: 1, almost: 2, unknown: 3, yes: 4, na: 5 };
const GIVEN = ['yes', 'almost', 'no', 'unknown', 'na'] as const;

/** Столько просмотренных мест показываем. */
const SEEN = 12;
/** Чем кончился поиск исключений. Места, где искали, названы моделью или программой. */
function Hunt({ probe }: { probe: Probe }) {
  const { map } = probe;
  // В данных героя мест не больше тридцати, а просмотрено могло быть больше.
  const more = Math.max(probe.places.length, map ? map.total - map.left : 0) - SEEN;
  return (
    <>
      {huntLines(probe).map((x) => <p key={x}>{x}</p>)}
      {map && map.missed.length > 0 && <details className="pr-hunt pr-fold"><summary>{S.huntMissed}</summary><ul>{map.missed.map((p, i) => <li key={i}>{p}</li>)}{map.left > map.missed.length && <li>{S.more(map.left - map.missed.length)}</li>}</ul></details>}
      {probe.places.length > 0 && <details className="pr-hunt pr-fold"><summary>{S.huntPlaces}</summary><ul>{probe.places.slice(0, SEEN).map((p, i) => <li key={i}>{p}</li>)}{more > 0 && probe.places.length >= SEEN && <li>{S.more(more)}</li>}</ul></details>}
    </>
  );
}

export function Dispute({ hero, check, answer, onDone, hint = S.disputeWhyHint, said = '' }: { hero: HeroView; check: Check; answer: Answer; onDone: () => void; hint?: string; /** Готовая причина: её можно поправить. */ said?: string }) {
  const { ask } = useApp();
  const [verdict, setVerdict] = useState<Verdict>(answer.verdict === 'yes' ? 'no' : 'yes');
  const [why, setWhy] = useState(said);
  return (
    <form className="pr-dispute" onSubmit={(e) => { e.preventDefault(); void ask('dispute', hero.id, check.id, verdict, why).then((r) => { if (r) onDone(); }); }}>
      <Chips label={S.disputeAs} value={verdict} onPick={setVerdict} options={GIVEN.filter((v) => v !== 'na' || check.na).map((v) => ({ value: v, label: T.verdicts[v] }))} />
      <Field label={S.disputeWhy} hint={hint}>{({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} autoFocus maxLength={400} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
      <div className="pr-row"><Button type="submit" size="sm" disabled={!why.trim()}>{S.disputeSave}</Button><Button variant="ghost" size="sm" onClick={onDone}>{T.cancel}</Button></div>
    </form>
  );
}

function Row({ hero, check, answer, wound, main, onData, shown }: { hero: HeroView; check: Check; answer: Answer | undefined; wound: boolean; main: string | null; onData: () => void; /** Сюда привело уведомление. */ shown: boolean }) {
  const { ask, go } = useApp();
  const show = useShow();
  const [open, setOpen] = useState(shown);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { if (shown) ref.current?.scrollIntoView({ block: 'start' }); }, [shown]);
  const [arguing, setArguing] = useState(false);
  const words = saidOf(check);
  const v = answer?.verdict ?? 'unknown';
  const own = answer?.judge.by === 'owner';
  const mark = wound ? WOUND_MARK : MARK[v];
  // Под словом человека лежит ответ программы: находки и решения о них — у него.
  const program = ofProgram(answer);
  const notes = answer ? [
    hero.waiting.includes(check.id) && T.hero.notYetFit,
    program?.probe?.taken && S.taken(program.probe.taken.length), answer.judge.by === 'user' && T.judge.user, own && T.judge.owner, uncommittedText(answer), !own && uncertain(answer) && S.claimed,
    answer.judge.by === 'model' && main !== null && answer.judge.model !== main && S.otherJudge,
  ].filter((x): x is string => !!x) : [];
  const { flaws, listed } = flawsOf(program);
  const rest = answer ? restOfProofs(answer) : [];
  const whole = program && flaws.length === 0 ? objectionTo(hero, program, null) : undefined;
  const waiting = hero.waiting.includes(check.id);
  const quest = (v === 'no' || v === 'almost') && !waiting && !hero.owner.includes(check.id);
  const mine = hero.tasks.find((q) => inWork(q) && q.plan.checks.includes(check.id));
  // На такую проверку отвечает только бой: заданием «проверь» её не закрыть.
  const byTrial = check.by === 'trial' && !check.reads && v === 'unknown';
  return (
    <li ref={ref} className={open ? 'is-open' : ''}>
      <button type="button" className="pr-answer" aria-expanded={open} disabled={!answer} onClick={() => setOpen(!open)}>
        <span className={`pr-mark is-${mark.tone}`}><Icon name={mark.icon} label={T.verdicts[v]} /></span>
        <span className="pr-answer-main"><b>{words.title}{wound && <> <em className="pr-tag is-bad">{S.wound}</em></>}</b><span className={open ? undefined : 'pr-answer-why'}>{(open && listed && answer?.judge.by !== 'user' ? foundText(program!.probe!) : answer?.why) || (byTrial ? S.byTrial : check.by === 'owner' ? T.usage.byForm : S.none)}</span>{notes.length > 0 && <span className="pr-notes">{notes.map((n) => <em key={n} className="pr-tag">{n}</em>)}</span>}</span>
        {answer && <Icon name={open ? 'chevronDown' : 'chevronRight'} className="pr-chevron" />}
      </button>
      {open && answer && (
        <div className="pr-answer-more">
          <div className="pr-facts"><small>{S.judged}: {waiting ? `${T.hero.notYetFit}. ${T.hero.notYetFitTip}` : T.verdicts[v]} · {judgeName(answer.judge)} · {answer.kept ? T.reading.kept(dated(answer.at)) : S.at(day(answer.at))}</small><p><b>{S.need}.</b> {words.proof}.</p></div>
          {answer.before && !own && <p>{S.was(T.verdicts[answer.before.verdict], answer.before.why)}</p>}
          {answer.second && <p>{S.second}: {answer.second}</p>}
          {program && flaws.length > 0 && <Findings hero={hero} answer={program} list={flaws} />}
          {program && <Taken hero={hero} answer={program} />}
          {program?.probe?.minor && <Trifles hero={hero} list={program.probe.minor} />}
          {program?.probe?.doubted && <Doubted hero={hero} list={program.probe.doubted} />}
          {answer.probe && <Hunt probe={answer.probe} />}
          {flaws.length > 0 && rest.length > 0 && <details className="pr-hunt pr-fold"><summary>{S.rest(rest.length)}</summary><Proofs hero={hero} list={rest} own={own} /></details>}
          {flaws.length === 0 && (rest.length > 0 || !own) && <Proofs hero={hero} list={rest} own={own} />}
          {whole && isPending(whole) && <Objected hero={hero} said={whole} onAnswer={() => setArguing(true)} />}
          {own ? <div className="pr-row"><Button size="sm" onClick={onData}>{T.usage.editData}</Button></div> : arguing ? <Dispute hero={hero} check={check} answer={answer} onDone={() => setArguing(false)} /> : (
            <div className="pr-row">
              {mine ? <Button size="sm" onClick={() => go({ at: 'quest', id: hero.id, quest: mine.id })}>{T.hero.openQuest}</Button> : quest && <Button size="sm" onClick={() => void show(hero, 'showQuest', check.id)}>{T.hero.openQuest}</Button>}
              {byTrial && <Button size="sm" onClick={() => go({ at: 'trial', id: hero.id, fresh: true })}>{T.hero.toTrial}</Button>}
              {answer.before ? <Button variant="ghost" size="sm" icon="undo" onClick={() => void ask('undispute', hero.id, check.id)}>{S.undispute}</Button> : <Button variant="ghost" size="sm" onClick={() => setArguing(true)}>{S.dispute}</Button>}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** Проверки одной характеристики: сначала ранения. */
export function StatPanel({ hero, stat, check, notices }: { hero: HeroView; stat: Stat; check: string | undefined; notices: ReactNode }) {
  const { go, state } = useApp();
  const [data, setData] = useState(0);
  const openData = (open: boolean): void => setData((n) => (open ? n + 1 : 0));
  const kit = kitFor(hero);
  const level = hero.level.stats[stat];
  const fresh = isFresh(level);
  const tests = stat === 'tst';
  const moved = hero.changes.findLast((c) => c.stat === stat);
  const busy = state.jobs.some((j) => j.heroId === hero.id);
  /** Есть ли о чём спросить исполнителя: на остальное отвечает только форма владельца. */
  const asks = tests || kit.assessed.includes(stat);
  const again = (): void => go(tests ? { at: 'trial', id: hero.id, fresh: true } : { at: 'assess', id: hero.id, stats: [stat] });
  // Найденное критичное показываем и у выключенной характеристики: в уровень оно не идёт, а выпуск держит.
  const checks = kit.asks(stat);
  const blank = fresh && checks.length === kit.of(stat).length;
  // Слово человека написано им самим, а форму владельца программа пересчитывает сама.
  const old = checks.map((c) => hero.answers[c.id]).filter((a) => a !== undefined && a.judge.by !== 'user' && a.judge.by !== 'owner' && isForeign(a)).length;
  const models = checks.map((c) => hero.answers[c.id]?.judge).filter((j) => j?.by === 'model').map((j) => (j as { model: string }).model);
  const main = models.sort((a, b) => models.filter((m) => m === b).length - models.filter((m) => m === a).length)[0] ?? null;
  const rank = (c: Check): number => (level.wounds.includes(c.id) ? 0 : RANK[hero.answers[c.id]?.verdict ?? 'unknown']);
  return (
    <div className="pr-stat">
      <div className="pr-stat-head">
        <Back />
        {!busy && !fresh && asks && <Button size="sm" icon="refresh" onClick={again}>{tests ? T.trial.again : S.check(STAT_NAMES[stat])}</Button>}
      </div>
      {notices}
      <div className="pr-stat-title"><h2>{STAT_NAMES[stat]}</h2>{hasGear(hero.type) && <small>{GEAR_NAMES[stat]}</small>}<span className="pr-stat-known" title={T.hero.knownTip}>{knownText(level)}</span><strong>{levelText(level)}</strong></div>
      <Bar hero={hero} stat={stat} size="lg" />
      {hero.off.includes(stat) && <p className="pr-muted">{whyKept(hero, stat)}</p>}
      {level.thin && <p className="pr-muted">{T.hero.thin}</p>}
      {moved?.items && moved.to === level.level && <WhyChanged key={moved.at} change={moved} />}
      {hero.summaries[stat] && <p className="pr-summary">{hero.summaries[stat]}</p>}
      {checks.some((c) => c.by === 'owner') && <Usage hero={hero} open={data} onOpen={openData} />}
      {blank
        ? <Proof mood="unknown" action={!busy && asks && <Button variant="primary" onClick={again}>{tests ? T.hero.toTrial : S.check(STAT_NAMES[stat])}</Button>}><h3>{tests ? S.noneTests : S.none}</h3><p>{tests ? S.noneTestsText : S.noneText(plural(kit.of(stat).length, ...T.hero.checkForms))}</p></Proof>
        : <>
            {level.wounds.length > 0 && <Proof mood="wound"><p>{S.broken(saidOf(kit.get(level.wounds[0]!)!).title)}</p></Proof>}
            {old > 0 && <div className="pr-notice"><p><b>{LANGUAGE.old(old)}</b> {LANGUAGE.oldText(tests)}</p></div>}
            <ul className="pr-answers">{[...checks].sort((a, b) => rank(a) - rank(b)).map((c) => <Row key={c.id} hero={hero} check={c} answer={hero.answers[c.id]} wound={level.wounds.includes(c.id)} main={main} onData={() => openData(true)} shown={c.id === check} />)}</ul>
          </>}
    </div>
  );
}

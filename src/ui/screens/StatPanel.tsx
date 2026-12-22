import { useState, type ReactNode } from 'react';
import type { FilePreview, HeroView } from '../../contract/state.ts';
import { checkById, checksOf } from '../../core/checks.ts';
import { GEAR_NAMES, STAT_NAMES } from '../../core/names.ts';
import type { Answer, Check, Evidence, Probe, Stat, Verdict } from '../../core/types.ts';
import { questOf, useApp, useTake } from '../app.ts';
import { day, judgeName, levelText, plural, uncertain } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { WhyChanged } from '../parts/Change.tsx';
import { Bar, Chips, Proof } from '../parts/common.tsx';
import { Back } from '../parts/HeroFrame.tsx';
import { aligned, parts } from '../proofs.ts';
import { T } from '../texts.ts';
import { Usage } from './Usage.tsx';

const S = T.stat;
const MARK: Record<Verdict, { icon: IconName; tone: string }> = {
  yes: { icon: 'check', tone: 'ok' }, almost: { icon: 'check', tone: 'half' }, no: { icon: 'x', tone: 'bad' }, unknown: { icon: 'question', tone: '' }, na: { icon: 'minus', tone: 'na' },
};
const RANK: Record<Verdict, number> = { no: 1, almost: 2, unknown: 3, yes: 4, na: 5 };
const GIVEN = ['yes', 'almost', 'no', 'unknown', 'na'] as const;

function Proofs({ hero, list, own, flaws }: { hero: HeroView; list: Evidence[]; own: boolean; /** Исключения: сперва что не так, потом где. */ flaws?: boolean }) {
  const { ask } = useApp();
  const [file, setFile] = useState<(FilePreview & { at: number }) | null>(null);
  const show = async (e: Evidence, at: number): Promise<void> => {
    if (file?.at === at) { setFile(null); return; }
    const r = await ask('preview', hero.id, e.file!, e.line ?? 1);
    if (r) setFile({ ...r.value, at });
  };
  if (list.length === 0) return <p className="pr-muted">{S.noEvidence}</p>;
  return (
    <ul className="pr-proofs">
      {list.map((e, i) => (
        <li key={i}>
          {flaws && <p>{e.note}</p>}
          {e.file && <p className="pr-proof-at"><code>{e.file}{e.line ? `:${e.line}` : ''}</code>{!e.file.includes('productrpg-facts') && <Button variant="ghost" size="sm" onClick={() => void show(e, i)} aria-expanded={file?.at === i}>{file?.at === i ? S.hide : S.showFile}</Button>}</p>}
          {e.commit && <p><Icon name="branch" size={14} /> <code>{e.commit.slice(0, 10)}</code></p>}
          {e.url && <p className="pr-proof-at"><code>{e.url}</code>{e.url.startsWith('https://') && <Button variant="ghost" size="sm" icon="external" onClick={() => void window.prpg.openWeb(e.url!)}>{S.site}</Button>}</p>}
          {e.quote && file?.at !== i && <pre>{aligned(e.quote)}</pre>}
          {e.command && <p><code>{e.command}</code></p>}
          {e.output && <pre>{e.output}</pre>}
          {e.where && <p>{S.searched}: {e.where.join(', ')}</p>}
          {file?.at === i && (
            <div className="pr-code">
              <pre>{file.lines.map((l, n) => <span key={n} className={file.from + n === file.line ? 'is-hit' : ''}><i>{file.from + n}</i>{l || ' '}{'\n'}</span>)}</pre>
              {file.path && <Button variant="ghost" size="sm" icon="folder" onClick={() => void window.prpg.reveal(file.path!)}>{S.reveal}</Button>}
            </div>
          )}
          {!flaws && (e.status !== 'verified' || e.date || e.note) && <small>{[e.date, e.status === 'claimed' ? (own ? T.judge.owner : S.claimed) : e.status === 'failed' ? S.failedEvidence : null, e.note].filter(Boolean).join(', ')}</small>}
        </li>
      ))}
    </ul>
  );
}

/** Чем кончился поиск исключений. Места названы моделью, поэтому так и сказано. */
function Hunt({ probe }: { probe: Probe }) {
  // Нашли — об этом уже сказано в самом ответе.
  const text = probe.outcome === 'found' ? (probe.note ? S.huntKept(probe.note) : null) : probe.outcome === 'clean' ? S.huntClean(plural(probe.places.length, 'место', 'места', 'мест')) : S.huntSkipped(probe.note ?? '');
  return (
    <>
      {text && <p>{text}</p>}
      {probe.places.length > 0 && <details className="pr-hunt pr-fold"><summary>{S.huntPlaces}</summary><ul>{probe.places.slice(0, 12).map((p, i) => <li key={i}>{p}</li>)}</ul></details>}
    </>
  );
}

export function Dispute({ hero, check, answer, onDone, hint = S.disputeWhyHint }: { hero: HeroView; check: Check; answer: Answer; onDone: () => void; hint?: string }) {
  const { ask } = useApp();
  const [verdict, setVerdict] = useState<Verdict>(answer.verdict === 'yes' ? 'no' : 'yes');
  const [why, setWhy] = useState('');
  return (
    <form className="pr-dispute" onSubmit={(e) => { e.preventDefault(); void ask('dispute', hero.id, check.id, verdict, why).then((r) => { if (r) onDone(); }); }}>
      <Chips label={S.disputeAs} value={verdict} onPick={setVerdict} options={GIVEN.filter((v) => v !== 'na' || check.na).map((v) => ({ value: v, label: T.verdicts[v] }))} />
      <Field label={S.disputeWhy} hint={hint}>{({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} autoFocus maxLength={400} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
      <div className="pr-row"><Button type="submit" size="sm" disabled={!why.trim()}>{S.disputeSave}</Button><Button variant="ghost" size="sm" onClick={onDone}>{T.cancel}</Button></div>
    </form>
  );
}

function Row({ hero, check, answer, wound, main, onData }: { hero: HeroView; check: Check; answer: Answer | undefined; wound: boolean; main: string | null; onData: () => void }) {
  const { ask, go } = useApp();
  const takeQuest = useTake();
  const [open, setOpen] = useState(false);
  const [arguing, setArguing] = useState(false);
  const v = answer?.verdict ?? 'unknown';
  const own = answer?.judge.by === 'owner';
  const mark = wound ? { icon: 'alert' as const, tone: 'bad' } : MARK[v];
  const notes = answer ? [
    answer.judge.by === 'user' && T.judge.user, own && T.judge.owner, answer.uncommitted && S.uncommitted, !own && uncertain(answer) && S.claimed,
    answer.judge.by === 'model' && main !== null && answer.judge.model !== main && S.otherJudge,
  ].filter((x): x is string => !!x) : [];
  const { flaws, rest, listed } = answer ? parts(answer) : { flaws: [], rest: [], listed: false };
  const quest = v === 'no' || v === 'almost';
  const mine = questOf(hero)?.plan.checks.includes(check.id) ?? false;
  // На такую проверку отвечает только бой: заданием «проверь» её не закрыть.
  const byTrial = check.by === 'trial' && !check.reads && v === 'unknown';
  return (
    <li className={open ? 'is-open' : ''}>
      <button type="button" className="pr-answer" aria-expanded={open} disabled={!answer} onClick={() => setOpen(!open)}>
        <span className={`pr-mark is-${mark.tone}`}><Icon name={mark.icon} label={T.verdicts[v]} /></span>
        <span className="pr-answer-main"><b>{check.title}{wound && <> <em className="pr-tag is-bad">{S.wound}</em></>}</b><span className={open ? undefined : 'pr-answer-why'}>{(open && listed ? S.flaws(flaws.length) : answer?.why) || (byTrial ? S.byTrial : check.by === 'owner' ? T.usage.byForm : S.none)}</span>{notes.length > 0 && <span className="pr-notes">{notes.map((n) => <em key={n} className="pr-tag">{n}</em>)}</span>}</span>
        {answer && <Icon name={open ? 'chevronDown' : 'chevronRight'} className="pr-chevron" />}
      </button>
      {open && answer && (
        <div className="pr-answer-more">
          <div className="pr-facts"><small>{S.judged}: {T.verdicts[v]} · {judgeName(answer.judge)} · {S.at(day(answer.at))}</small><p><b>{S.need}.</b> {check.proof}.</p></div>
          {answer.before && !own && <p>{S.was(T.verdicts[answer.before.verdict], answer.before.why)}</p>}
          {answer.second && <p>{S.second}: {answer.second}</p>}
          {flaws.length > 0 && <Proofs hero={hero} list={flaws} own={own} flaws />}
          {answer.probe && <Hunt probe={answer.probe} />}
          {flaws.length > 0 && rest.length > 0 && <details className="pr-hunt pr-fold"><summary>{S.rest(rest.length)}</summary><Proofs hero={hero} list={rest} own={own} /></details>}
          {flaws.length === 0 && (rest.length > 0 || !own) && <Proofs hero={hero} list={rest} own={own} />}
          {own ? <div className="pr-row"><Button size="sm" onClick={onData}>{T.usage.editData}</Button></div> : arguing ? <Dispute hero={hero} check={check} answer={answer} onDone={() => setArguing(false)} /> : (
            <div className="pr-row">
              {mine ? <Button size="sm" onClick={() => go({ at: 'quest', id: hero.id })}>{T.hero.openQuest}</Button> : quest && <Button size="sm" onClick={() => void takeQuest(hero, 'takeQuest', check.id)}>{S.quest}</Button>}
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
export function StatPanel({ hero, stat, notices }: { hero: HeroView; stat: Stat; notices: ReactNode }) {
  const { go, state } = useApp();
  const [data, setData] = useState(0);
  const openData = (open: boolean): void => setData((n) => (open ? n + 1 : 0));
  const level = hero.level.stats[stat];
  const fresh = level.level === null && !level.na;
  const tests = stat === 'tst';
  const moved = hero.changes.findLast((c) => c.stat === stat);
  const busy = state.jobs.some((j) => j.heroId === hero.id);
  const again = (): void => go(tests ? { at: 'trial', id: hero.id, fresh: true } : { at: 'assess', id: hero.id, stats: [stat] });
  const checks = checksOf(stat);
  const models = checks.map((c) => hero.answers[c.id]?.judge).filter((j) => j?.by === 'model').map((j) => (j as { model: string }).model);
  const main = models.sort((a, b) => models.filter((m) => m === b).length - models.filter((m) => m === a).length)[0] ?? null;
  const rank = (c: Check): number => (level.wounds.includes(c.id) ? 0 : RANK[hero.answers[c.id]?.verdict ?? 'unknown']);
  return (
    <div className="pr-stat">
      <div className="pr-stat-head">
        <Back />
        {hero.canAssess && !busy && !fresh && <Button size="sm" icon="refresh" onClick={again}>{tests ? T.trial.again : S.check(STAT_NAMES[stat])}</Button>}
      </div>
      {notices}
      <div className="pr-stat-title"><h2>{STAT_NAMES[stat]}</h2><small>{GEAR_NAMES[stat]}</small><strong>{levelText(level)}</strong></div>
      <Bar hero={hero} stat={stat} size="lg" />
      {moved?.items && moved.to === level.level && <WhyChanged key={moved.at} change={moved} />}
      {hero.summaries[stat] && <p className="pr-summary">{hero.summaries[stat]}</p>}
      {stat === 'use' && hero.canAssess && <Usage hero={hero} open={data} onOpen={openData} />}
      {fresh
        ? <Proof mood="unknown" action={hero.canAssess && !busy && <Button variant="primary" onClick={again}>{tests ? T.hero.toTrial : S.check(STAT_NAMES[stat])}</Button>}><h3>{tests ? S.noneTests : S.none}</h3><p>{hero.canAssess ? (tests ? S.noneTestsText : S.noneText(plural(checksOf(stat).length, 'проверка', 'проверки', 'проверок'))) : T.noChecks}</p></Proof>
        : <>
            {level.wounds.length > 0 && <Proof mood="wound"><p>{S.broken(checkById(level.wounds[0]!)!.title)}</p></Proof>}
            <ul className="pr-answers">{[...checks].sort((a, b) => rank(a) - rank(b)).map((c) => <Row key={c.id} hero={hero} check={c} answer={hero.answers[c.id]} wound={level.wounds.includes(c.id)} main={main} onData={() => openData(true)} />)}</ul>
          </>}
    </div>
  );
}

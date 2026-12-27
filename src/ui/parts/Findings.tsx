import { useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { isPending, isSealed, isSpot, KINDS, objectionTo, type Accepted, type Kind, type Objection } from '../../core/accepted.ts';
import type { Answer, Flaw } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { day } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { byRank, proofOf } from '../proofs.ts';
import { T } from '../texts.ts';
import { Chips } from './common.tsx';
import { Proofs } from './Proofs.tsx';

const S = T.stat;
/** Столько находок видно сразу. */
const SHOWN = 8;
/** Причина длиннее не помещается рядом с кнопками: они встают под ней. */
const LONG = 160;

/** Принять находку: почему это не нарушение. */
function Accept({ hero, check, flaw, onDone }: { hero: HeroView; check: string; flaw: Flaw; onDone: () => void }) {
  const { ask } = useApp();
  const [kind, setKind] = useState<Kind>('meant');
  const [why, setWhy] = useState('');
  return (
    <form className="pr-dispute" onSubmit={(e) => { e.preventDefault(); void ask('acceptFlaw', hero.id, check, flaw, kind, why).then((r) => { if (r) onDone(); }); }}>
      <Chips label={S.acceptAs} value={kind} onPick={setKind} options={KINDS.map((k) => ({ value: k, label: S.kinds[k] }))} />
      <Field label={S.disputeWhy} hint={S.acceptHint}>{({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} autoFocus maxLength={400} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
      <div className="pr-row"><Button type="submit" size="sm" disabled={!why.trim()}>{S.acceptSave}</Button><Button variant="ghost" size="sm" onClick={onDone}>{T.cancel}</Button></div>
    </form>
  );
}

/** Возражение агента: его слова простым текстом и ответ человека. На весь ответ правильный выбирает сам человек. */
export function Objected({ hero, said, onAnswer }: { hero: HeroView; said: Objection; onAnswer?: () => void }) {
  const { ask } = useApp();
  const answer = (agree: boolean): void => void ask('decideObjection', hero.id, said.check, said.at, agree);
  return (
    <div className={`pr-notice pr-said ${said.why.length > LONG ? 'is-long' : ''}`}>
      <p><b>{said.agent}: {said.flaw === null && said.kind === 'wrong' ? S.wrongCheck : S.said[said.kind]}.</b> {said.why}</p>
      <span>{onAnswer ? <Button size="sm" onClick={onAnswer}>{said.kind === 'checked' ? S.agreeChecked : S.answerOwn}</Button> : <Button size="sm" onClick={() => answer(true)}>{said.kind === 'checked' ? S.agreeChecked : S.agree}</Button>}<Button variant="ghost" size="sm" onClick={() => answer(false)}>{S.refuse}</Button></span>
    </div>
  );
}

/** Приняли при прежних условиях проверки: теперь надо подтвердить или вернуть. */
function Moved({ hero, was, flaw }: { hero: HeroView; was: Accepted; flaw: Flaw }) {
  const { ask } = useApp();
  return (
    <div className="pr-notice pr-said">
      <p><b>{S.rulesMoved}. {S.kinds[was.kind]}.</b> {was.why}</p>
      <span><Button size="sm" onClick={() => void ask('acceptFlaw', hero.id, was.check, flaw, was.kind, was.why)}>{S.confirm}</Button><Button variant="ghost" size="sm" onClick={() => void ask('returnFlaw', hero.id, was.check, was.at)}>{S.giveBack}</Button></span>
    </div>
  );
}
const oldOf = (hero: HeroView, a: Answer, f: Flaw): Accepted | undefined => hero.accepted?.find((x) => x.check === a.id && x.version !== a.checkVersion && isSpot(x.flaw, f));

/** Находки, которые понижают ответ: место и что о нём решить. `answer` — ответ программы. `bare` — что не так и чем грозит, сказано выше. */
export function Findings({ hero, answer, list, bare = false }: { hero: HeroView; answer: Answer; list: readonly Flaw[]; bare?: boolean }) {
  const [taking, setTaking] = useState<Flaw | null>(null);
  const [all, setAll] = useState(false);
  // То, что ждёт ответа, — первым: иначе уведомление привело бы к списку, где его не видно.
  const waits = (f: Flaw): boolean => { const o = objectionTo(hero, answer, f); return o !== undefined && isPending(o); };
  const sorted = byRank(list).sort((a, b) => Number(waits(b)) - Number(waits(a)));
  const isTaking = (f: Flaw): boolean => taking?.file === f.file && taking.line === f.line && taking.quote === f.quote && taking.what === f.what;
  const long = list.length > SHOWN;
  const items = (long && !all ? sorted.slice(0, SHOWN) : sorted).map((f) => {
    const said = objectionTo(hero, answer, f);
    const old = oldOf(hero, answer, f);
    const free = answer.judge.by === 'model' && !isSealed(f) && !(said && isPending(said)) && !old;
    return {
      ...proofOf(f), ...(bare ? { note: '', under: [] } : {}),
      act: free && !isTaking(f) && <Button variant="ghost" size="sm" onClick={() => setTaking(f)}>{S.accept}</Button>,
      foot: said && isPending(said) ? <Objected hero={hero} said={said} /> : old ? <Moved hero={hero} was={old} flaw={f} /> : <>{said && <small>{S.refused}</small>}{free && isTaking(f) && <Accept hero={hero} check={answer.id} flaw={f} onDone={() => setTaking(null)} />}</>,
    };
  });
  return (
    <>
      <Proofs hero={hero} list={items} own={false} flaws={!bare} />
      {long && <Button variant="ghost" size="sm" className="pr-flaws-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? S.hide : T.quest.allFlaws(list.length)}</Button>}
    </>
  );
}

/** Что человек принял у этой проверки: почему, когда и как вернуть. */
export function Taken({ hero, answer }: { hero: HeroView; answer: Answer }) {
  const { ask } = useApp();
  const live = answer.probe?.taken ?? [];
  const force = answer.probe?.flaws ?? [];
  const list = (hero.accepted ?? []).filter((x) => x.check === answer.id && !force.some((f) => oldOf(hero, answer, f) === x));
  if (list.length === 0) return null;
  return (
    <details className="pr-hunt pr-fold">
      <summary>{S.takenList(list.length)}</summary>
      <Proofs hero={hero} own={false} flaws list={list.map((x) => {
        const now = live.find((t) => isSpot(t.flaw, x.flaw))?.flaw;
        return {
          ...proofOf(now ?? x.flaw), rank: null, under: [],
          act: <Button variant="ghost" size="sm" onClick={() => void ask('returnFlaw', hero.id, x.check, x.at)}>{S.giveBack}</Button>,
          foot: <><p><b>{S.whySo}</b> {x.why}</p><small>{[S.kinds[x.kind], S.byWord(day(x.at)), x.agent && S.byAgent(x.agent), x.version !== answer.checkVersion ? S.rulesMoved : !now && S.placeGone].filter(Boolean).join(' · ')}</small></>,
        };
      })} />
    </details>
  );
}

/** Мелочи: видны, но ничего не требуют. Метки у них нет: о важности сказано в заголовке. */
export function Trifles({ hero, list }: { hero: HeroView; list: readonly Flaw[] }) {
  const [all, setAll] = useState(false);
  if (list.length === 0) return null;
  const long = list.length > SHOWN;
  return (
    <details className="pr-hunt pr-fold">
      <summary>{S.minor(list.length)}</summary>
      <p className="pr-muted">{S.minorText}</p>
      <Proofs hero={hero} own={false} flaws list={(long && !all ? list.slice(0, SHOWN) : list).map((f) => ({ ...proofOf(f), rank: null }))} />
      {long && <Button variant="ghost" size="sm" className="pr-flaws-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? S.hide : S.allMinor(list.length)}</Button>}
    </details>
  );
}

/** Новое на прежнем коде, что не подтвердилось: ответ не понижает, но видно, о чём модель спорила. */
export function Doubted({ hero, list }: { hero: HeroView; list: readonly Flaw[] }) {
  return (
    <details className="pr-hunt pr-fold">
      <summary>{S.doubted(list.length)}</summary>
      <p className="pr-muted">{S.doubtedText}</p>
      <Proofs hero={hero} own={false} flaws list={list.map((f) => ({ ...proofOf(f), rank: null, under: [], ...(f.doubt ? { foot: <p>{f.doubt.why}</p> } : {}) }))} />
    </details>
  );
}

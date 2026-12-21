import type { HeroView } from '../../contract/state.ts';
import { useApp } from '../app.ts';
import { day } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Proof } from '../parts/common.tsx';
import { T } from '../texts.ts';

const R = T.trial;
export const scoreOf = (t: { attacks: { outcome: string }[] }): { blocked: number; of: number } => {
  const blocked = t.attacks.filter((a) => a.outcome === 'blocked').length;
  return { blocked, of: blocked + t.attacks.filter((a) => a.outcome === 'missed').length };
};

/** Прошлые испытания на карточке героя. */
export function Trials({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  const open = (fresh: boolean): void => go({ at: 'trial', id: hero.id, fresh });
  if (hero.trials.length === 0) return <Proof mood="unknown" quiet action={<Button variant="primary" onClick={() => open(true)}>{T.hero.toTrial}</Button>}><h3>{R.none}</h3><p>{R.noneText}</p></Proof>;
  return (
    <>
      <div className="pr-row"><Button variant="primary" icon="refresh" onClick={() => open(true)}>{R.again}</Button><Button onClick={() => open(false)}>{R.last}</Button></div>
      <ul className="pr-quests">
        {[...hero.trials].reverse().map((t) => { const s = scoreOf(t); return (
          <li key={t.id}><div><span className={`pr-mark ${t.refused ? 'is-bad' : ''}`}><Icon name={t.refused ? 'alert' : 'flag'} /></span>
            <span className="pr-answer-main"><b>{t.refused ? R.refused : s.of === 0 ? R.empty : R.result(s.blocked, s.of)}</b><span>{t.refused ?? (s.of === 0 ? R.emptyText : s.of < 12 ? R.short(s.of) : R.betLine(t.bet, s.blocked))}</span></span><small>{day(t.at)}</small></div></li>
        ); })}
      </ul>
    </>
  );
}

import type { Attack, HeroView } from '../../contract/state.ts';
import { useApp } from '../app.ts';
import { day } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Head, Proof } from '../parts/common.tsx';
import { counts, FIGHT, Pips } from '../parts/Pips.tsx';
import { T } from '../texts.ts';

const R = T.trial;
export const scoreOf = (t: { attacks: Pick<Attack, 'outcome'>[] }): { blocked: number; of: number } => {
  const blocked = t.attacks.filter((a) => a.outcome === 'blocked').length;
  return { blocked, of: t.attacks.filter((a) => counts(a)).length };
};

/** Прошлые испытания на карточке героя. */
export function Trials({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  const fresh = (): void => go({ at: 'trial', id: hero.id, fresh: true });
  if (hero.trials.length === 0) return <Proof mood="unknown" quiet action={<Button variant="primary" onClick={fresh}>{T.hero.toTrial}</Button>}><h3>{R.none}</h3><p>{R.noneText}</p></Proof>;
  return (
    <section>
      <Head title={R.past} hint={<Button variant="primary" size="sm" onClick={fresh}>{R.again}</Button>} />
      <ul className="pr-quests">
        {[...hero.trials].reverse().map((t) => { const s = scoreOf(t); return (
          <li key={t.id}><button type="button" onClick={() => go({ at: 'trial', id: hero.id, trial: t.id })}><span className={`pr-mark ${t.refused ? 'is-bad' : ''}`}><Icon name={t.refused ? 'alert' : 'flag'} /></span>
            <span className="pr-answer-main"><b>{t.refused ? R.refused : s.of === 0 ? R.empty : R.result(s.blocked, s.of)}</b><span>{t.refused ?? (s.of === 0 ? R.emptyText : s.of < FIGHT ? R.short(s.of) : R.betLine(t.bet, s.blocked))}</span>{!t.refused && s.of > 0 && <Pips attacks={t.attacks} small />}</span><small>{day(t.at)}</small><Icon name="chevronRight" className="pr-chevron" /></button></li>
        ); })}
      </ul>
    </section>
  );
}

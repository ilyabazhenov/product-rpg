import { useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { kitFor } from '../../core/checks.ts';
import { unasked } from '../../core/levels.ts';
import { STAGE_NAMES } from '../../core/names.ts';
import { STAGES, type HeroType, type Stage } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { jobOf, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { T } from '../texts.ts';
import { Chips, Head } from './common.tsx';

const R = T.ready;
const count = (type: HeroType, stage: Stage): number => kitFor({ type, stage }).checks.length;

/** Для кого продукт: от этого зависит набор проверок. Пока не выбрали, ни одна ступень не отмечена. */
export function Whom({ type, value, onPick }: { type: HeroType; value: Stage | null; onPick: (s: Stage) => void }) {
  return (
    <>
      <Head level={3} title={R.whom} hint={value ? plural(count(type, value), ...R.checks) : undefined} />
      <Chips label={R.whom} value={value} options={STAGES.map((s) => ({ value: s, label: STAGE_NAMES[s] }))} onPick={onPick} />
      <p className="pr-whom-hint">{value ? R.about[value] : R.unset}</p>
    </>
  );
}

/** Смена ступени у героя. Изученному сперва показываем, каким станет уровень. */
export function Restage({ hero }: { hero: HeroView }) {
  const { state, ask } = useApp();
  const [want, setWant] = useState<Stage | null>(null);
  const busy = jobOf(state.jobs, hero.id) !== undefined;
  const next = want !== null && want !== hero.stage ? want : null;
  const set = async (stage: Stage): Promise<void> => { if (await ask('updateHero', hero.id, { stage })) setWant(null); };
  const pick = (s: Stage): void => { if (busy) return; if (hero.level.level === null && s !== hero.stage) void set(s); else setWant(s); };
  const more = next === null ? 0 : unasked(kitFor({ type: hero.type, stage: next }), hero.answers).length;
  return (
    <section>
      <Whom type={hero.type} value={next ?? hero.stage} onPick={pick} />
      {next && !busy && (
        <div className="pr-notice" role="status">
          <p><b>{R.move(hero.level.level!, hero.ready.find((r) => r.stage === next)?.level ?? 0)}</b> {R.moveText(plural(count(hero.type, next), ...R.checks), count(hero.type, hero.stage))}{more > 0 && ` ${R.moveMore(plural(more, ...R.checks))}`}</p>
          <Button size="sm" variant="primary" onClick={() => void set(next)}>{R.change}</Button><Button size="sm" variant="ghost" onClick={() => setWant(null)}>{T.cancel}</Button>
        </div>
      )}
    </section>
  );
}

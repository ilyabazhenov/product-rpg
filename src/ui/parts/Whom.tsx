import { useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { kitFor } from '../../core/checks.ts';
import { ENOUGH } from '../../core/grade.ts';
import { unasked } from '../../core/levels.ts';
import { STAGE_NAMES } from '../../core/names.ts';
import { STAGES, type HeroType, type Stage, type Stat } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { big, jobOf, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';
import { Chips, Head } from './common.tsx';

const R = T.ready;
const count = (type: HeroType, stage: Stage, off: readonly Stat[] = []): number => kitFor({ type, stage, off }).checks.length;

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

/** Каким был бы уровень ступенью выше. Продукт уже открыт всем, а цель прежняя — спрашиваем, не пора ли её сменить. */
export function Goal({ hero }: { hero: HeroView }) {
  const { state, ask, toast } = useApp();
  const next = STAGES[STAGES.indexOf(hero.stage) + 1];
  if (!next) return null;
  const at = (s: Stage): string => { const r = hero.ready.find((x) => x.stage === s); return r && r.level !== null ? R.next(big(T.level.goal[s]), r.checked < ENOUGH ? null : r.level, r.checked) : ''; };
  const open = hero.keptStage !== hero.stage && hero.sourceViews.some((s) => s.open) && !jobOf(state.jobs, hero.id);
  if (!open) return at(next) ? <p className="pr-goal">{at(next)}</p> : null;
  return (
    <div className="pr-notice"><Icon name="info" /><p><b>{R.open}</b> {R.openText(T.level.goal[hero.stage])} {at('all')}</p>
      <Button size="sm" onClick={() => void ask('updateHero', hero.id, { stage: 'all' })}>{R.toAll}</Button>
      <Button size="sm" variant="ghost" onClick={() => void (async () => { if (await ask('updateHero', hero.id, { keepStage: true })) toast({ text: R.kept, tone: 'info' }); })()}>{R.keep}</Button></div>
  );
}

/** Смена ступени у героя. Изученному сперва показываем, каким станет уровень. */
export function Restage({ hero }: { hero: HeroView }) {
  const { state, ask } = useApp();
  const [want, setWant] = useState<Stage | null>(null);
  const busy = jobOf(state.jobs, hero.id) !== undefined;
  const next = want !== null && want !== hero.stage ? want : null;
  const set = async (stage: Stage): Promise<void> => { if (await ask('updateHero', hero.id, { stage })) setWant(null); };
  const pick = (s: Stage): void => { if (busy) return; if (hero.grade === null && s !== hero.stage) void set(s); else setWant(s); };
  const then = hero.ready.find((r) => r.stage === next);
  const more = next === null ? 0 : unasked(kitFor({ type: hero.type, stage: next, off: hero.off }), hero.answers).length;
  return (
    <section>
      <Whom type={hero.type} value={next ?? hero.stage} onPick={pick} />
      {next && !busy && (
        <div className="pr-notice" role="status">
          <p><b>{R.move(hero.level.level, then?.level ?? null)}</b> {R.moveText(plural(count(hero.type, next, hero.off), ...R.checks), count(hero.type, hero.stage, hero.off))}{more > 0 && ` ${R.moveMore(plural(more, ...R.checks))}`}{then && then.level !== null && then.checked < ENOUGH && ` ${R.few(then.checked)}`}</p>
          <Button size="sm" variant="primary" onClick={() => void set(next)}>{R.change}</Button><Button size="sm" variant="ghost" onClick={() => setWant(null)}>{T.cancel}</Button>
        </div>
      )}
    </section>
  );
}

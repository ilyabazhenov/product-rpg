import { useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { kitFor, type Kit } from '../../core/checks.ts';
import { ENOUGH } from '../../core/grade.ts';
import { heroLevel, unasked } from '../../core/levels.ts';
import { inPhrase, STAT_NAMES } from '../../core/names.ts';
import type { HeroType, Stage, Stat } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { big, day, jobOf, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { hasFound, isUnstudied, mustOf, offOf } from '../picks.ts';
import { T } from '../texts.ts';
import { Head } from './common.tsx';

const P = T.picks;
const checks = (n: number): string => plural(n, ...T.ready.checks);

/** Обязательное из выключенного: его убрать нельзя, и об этом говорим сразу. */
const mustText = (kit: Kit, off: readonly Stat[]): string | null => {
  const must = mustOf(kit, off);
  return must.length === 0 ? null : P.must(must.map((s) => `${inPhrase(STAT_NAMES[s])}, ${checks(kit.of(s).length)}`).join('; '));
};

/** Что прокачиваем: характеристики, которые можно включить и выключить. Последнюю включённую не снять. */
export function Picks({ title, type, stage, off, onPick }: { title: string; type: HeroType; stage: Stage; off: readonly Stat[]; onPick: (off: Stat[]) => void }) {
  const whole = kitFor({ type, stage, off: [] });
  const kit = kitFor({ type, stage, off });
  const on = whole.stats.filter((s) => !off.includes(s));
  const must = mustText(kit, off);
  return (
    <>
      <Head level={3} title={title} hint={on.length === whole.stats.length ? P.hint : P.count(checks(kit.checks.length), whole.checks.length)} />
      <div className="pr-tags" role="group" aria-label={title}>
        {whole.stats.map((s) => {
          const is = on.includes(s);
          const last = is && on.length === 1;
          return <button key={s} type="button" aria-pressed={is} aria-disabled={last || undefined} data-tip={last ? P.last : undefined} data-tip-side="top" data-tip-align="start" onClick={() => { if (!last) onPick(is ? [...off, s] : off.filter((x) => x !== s)); }}><Icon name={is ? 'check' : 'plus'} size={12} />{STAT_NAMES[s]}</button>;
        })}
      </div>
      {must && <p className="pr-whom-hint">{must}</p>}
    </>
  );
}

/** Смена выбора у героя. Изученному сперва показываем, каким станет уровень. */
export function Repick({ hero }: { hero: HeroView }) {
  const { state, ask, go } = useApp();
  const [want, setWant] = useState<Stat[] | null>(null);
  const busy = jobOf(state.jobs, hero.id) !== undefined;
  const off = want ?? hero.off;
  const same = off.length === hero.off.length && off.every((s) => hero.off.includes(s));
  const set = async (next: Stat[]): Promise<boolean> => { const r = await ask('updateHero', hero.id, { off: next }); if (r) setWant(null); return r !== null; };
  const pick = (next: Stat[]): void => {
    if (busy) return;
    setWant(next);
    // Ответов ещё нет: спрашивать не о чем. Выбор держим здесь, чтобы быстрые нажатия не стирали друг друга.
    if (isUnstudied(hero)) void ask('updateHero', hero.id, { off: next }).then((r) => { if (!r) setWant(null); });
  };
  const kit = kitFor({ ...hero, off });
  const then = heroLevel(kit, hero.answers);
  const more = unasked(kit, hero.answers).length;
  // Прежние ответы снова в счёте, а код с тех пор могли поменять.
  const back = kit.assessed.filter((s) => hero.off.includes(s) && !off.includes(s));
  const since = back.flatMap((s) => kit.of(s)).flatMap((c) => hero.answers[c.id]?.at ?? []).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const change = async (again: boolean): Promise<void> => { if (await set(off) && again) go({ at: 'assess', id: hero.id, stats: back }); };
  return (
    <section>
      <Picks title={P.now} type={hero.type} stage={hero.stage} off={off} onPick={pick} />
      {!same && !busy && !isUnstudied(hero) && (
        <div className="pr-notice" role="status">
          <p><b>{then.level === null ? P.noLevel : T.ready.move(hero.level.level, then.level)}</b> {P.moveText}{more > 0 && ` ${T.ready.moveMore(checks(more))}`}{then.level !== null && then.checked < ENOUGH && ` ${T.ready.few(then.checked)}`}{since && ` ${P.old(day(since))}`}</p>
          <Button size="sm" variant="primary" onClick={() => void change(false)}>{T.ready.change}</Button>{since && <Button size="sm" onClick={() => void change(true)}>{P.again}</Button>}<Button size="sm" variant="ghost" onClick={() => setWant(null)}>{T.cancel}</Button>
        </div>
      )}
    </section>
  );
}

/** Чего в уровне нет, потому что так решил человек: без этой строки выросшее число обманывало бы. */
export function Skipped({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  const off = offOf(hero);
  if (off.length === 0) return null;
  const kit = kitFor(hero);
  const text = [mustText(kit, off), hasFound(hero) && P.found].filter(Boolean).join(' ');
  return <div className="pr-doubts"><Icon name="info" /><p><b>{P.skipped(off.map((s) => inPhrase(STAT_NAMES[s])).join(', '))}</b> {text || big(P.skippedText)}</p><Button size="sm" onClick={() => go({ at: 'tune', id: hero.id })}>{P.edit}</Button></div>;
}

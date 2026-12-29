import type { HeroView } from '../contract/state.ts';
import { kitFor, type Kit } from '../core/checks.ts';
import { inPhrase, STAT_NAMES } from '../core/names.ts';
import type { Stat } from '../core/types.ts';
import { T } from './texts.ts';

type Picked = Pick<HeroView, 'type' | 'stage' | 'off' | 'answers'>;

/** Выключенное из того, что есть у продукта на этой ступени. */
export const offOf = (h: Pick<HeroView, 'type' | 'stage' | 'off'>): Stat[] => (h.off.length === 0 ? [] : kitFor({ type: h.type, stage: h.stage, off: [] }).stats.filter((s) => h.off.includes(s)));
/** Какие из выключенных остались в наборе своими обязательными проверками. */
export const mustOf = (kit: Kit, off: readonly Stat[]): Stat[] => kit.stats.filter((s) => off.includes(s));

/** Критичное из выключенного: в уровень не идёт, а выпуск держит. */
export const hasFound = (h: Picked): boolean => { const kit = kitFor(h); return kit.checks.length > kit.stats.reduce((n, s) => n + kit.of(s).length, 0); };
/** Героя ещё не изучали: показывать нечего. Оценили только выключенное и нашли критичное — задания и ответ о выпуске уже есть, хотя уровня нет. */
export const isUnstudied = (h: Picked & Pick<HeroView, 'grade'>): boolean => h.grade === null && !hasFound(h);

/** Почему выключенная характеристика всё равно в списке. null — она включена. */
export const whyKept = (h: Picked, s: Stat): string | null => (!h.off.includes(s) ? null : kitFor(h).stats.includes(s) ? T.picks.onlyMust : T.picks.onlyFound);
/** Название в списке того, что проверим. */
export const nameWith = (h: Picked, s: Stat): string => { const why = whyKept(h, s); return why ? `${STAT_NAMES[s]}: ${inPhrase(why)}` : STAT_NAMES[s]; };

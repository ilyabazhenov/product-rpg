import { gradeOf, rankOf } from './rank.ts';
import { isSpot, sameText } from './refute.ts';
import type { Answer, Flaw } from './types.ts';

/** Находки проверки глазами задания. */
export interface Divided {
  /** Названо в задании и не исправлено. */
  left: Flaw[];
  /** Критичное, которое появилось вместе с правкой, и то, чью важность не узнали. */
  broke: Flaw[];
  /** Появилось вместе с правкой, но задание не проваливает. */
  brought: Flaw[];
  /** Было и раньше, в задании не названо. */
  others: Flaw[];
  /** Названо в задании, но оказалось мелочью: исправлять не нужно. */
  small: Flaw[];
}

/** Держит ли хоть одно из этих мест ответ. */
export const inPlay = (a: Answer | undefined, places: readonly Flaw[]): boolean => places.some((p) => (a?.probe?.flaws ?? []).some((f) => sameText(p, f)));
const passed = (a: Answer | undefined): boolean => a?.verdict === 'yes' || a?.verdict === 'na';
/** Приняли именно это место, а не соседнее с такой же строкой. */
const isTaken = (a: Answer, p: Flaw): boolean => (a.probe?.taken ?? []).some((t) => isSpot(p, t.flaw));
/**
 * Решил ли человек судьбу мест задания: часть из них он принял, и ни одно больше не в силе. Ответ проверки при этом может остаться «почти» из-за чужих мест.
 * Мест у задания нет — нужен сам ответ.
 */
export const isSettled = (a: Answer | undefined, places: readonly Flaw[] = []): boolean =>
  passed(a) || ((a?.verdict === 'no' || a?.verdict === 'almost') && places.some((p) => isTaken(a, p)) && !inPlay(a, places.filter((p) => !isTaken(a, p))));

/**
 * Чем решается судьба задания. `closed` — номера исправленных мест, `old` — находки, которые лежали в коде до его начала.
 * Сомнение — против задания: не доказано, что место было раньше, — его принесла правка.
 */
export function divide(places: readonly Flaw[], closed: readonly number[], flaws: readonly Flaw[], old: ReadonlySet<Flaw>, minor: readonly Flaw[] = []): Divided {
  const kept = places.filter((_, i) => !closed.includes(i + 1));
  const small = kept.filter((p) => minor.some((m) => sameText(p, m)));
  const open = kept.filter((p) => !small.includes(p));
  const mine = (f: Flaw): boolean => open.some((p) => sameText(p, f));
  const rest = flaws.filter((f) => !mine(f));
  const fresh = rest.filter((f) => !old.has(f));
  const heavy = (f: Flaw): boolean => rankOf(f) === 'critical' || !gradeOf(f);
  return {
    // Строки может уже не быть, а исправленным место не назвали: тогда говорим о нём прежними словами.
    left: open.map((p) => flaws.find((f) => sameText(p, f)) ?? p),
    broke: fresh.filter(heavy),
    brought: fresh.filter((f) => !heavy(f)),
    others: rest.filter((f) => old.has(f)),
    small,
  };
}

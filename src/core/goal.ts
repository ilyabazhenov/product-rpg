import { sameText } from './refute.ts';
import type { Flaw } from './types.ts';

/** Находки проверки глазами задания. */
export interface Divided {
  /** Названо в задании и не исправлено. */
  left: Flaw[];
  /** Появилось вместе с правкой. */
  broke: Flaw[];
  /** Было и раньше, в задании не названо. */
  others: Flaw[];
  /** Названо в задании, но оказалось мелочью: исправлять не нужно. */
  small: Flaw[];
}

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
  return {
    // Строки может уже не быть, а исправленным место не назвали: тогда говорим о нём прежними словами.
    left: open.map((p) => flaws.find((f) => sameText(p, f)) ?? p),
    broke: rest.filter((f) => !old.has(f)),
    others: rest.filter((f) => old.has(f)),
    small,
  };
}

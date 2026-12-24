import type { HeroLevel } from './levels.ts';
import { NOTES } from './cause.ts';
import type { Step } from './path.ts';

/** Уровень одним словом. `few` — проверено меньше половины, и судить рано. */
export type Grade = 'top' | 'good' | 'fair' | 'weak' | 'few';

/** Ниже этой доли проверенного слова нет. */
export const ENOUGH = 50;
const BANDS: readonly { grade: Exclude<Grade, 'few'>; from: number }[] = [{ grade: 'top', from: 85 }, { grade: 'good', from: 65 }, { grade: 'fair', from: 40 }, { grade: 'weak', from: 0 }];
/** На столько уровень должен уйти за границу, чтобы сменить слово: без правок в коде он сам гуляет на пару баллов. */
const SLACK = 3;

const bandOf = (level: number): number => BANDS.findIndex((b) => level >= b.from);
/** Слово держится, пока уровень рядом с его границей. */
function hold(was: number, level: number): number {
  const [low, high] = [BANDS[was]!.from, was === 0 ? Infinity : BANDS[was - 1]!.from];
  return level <= low - SLACK || level >= high + SLACK ? bandOf(level) : was;
}

/** `path` — прежние уровни героя: по ним слово не мигает у границы. Другая формула и другой набор проверок начинают счёт заново, а уровень, которому не хватало данных, слова не держит. null — героя не изучали. */
export function gradeOf(l: Pick<HeroLevel, 'level' | 'checked' | 'studied' | 'failed'>, path: readonly Step[] = []): Grade | null {
  if (!l.studied) return null;
  if (l.level === null || l.checked < ENOUGH) return 'few';
  const start = path.findLastIndex((s) => s.note === NOTES.scale || s.stage !== undefined);
  const levels = [...path.slice(Math.max(0, start)).flatMap((s) => (s.scale && s.to !== null && (s.checked ?? 100) >= ENOUGH ? [s.to] : [])), l.level];
  const band = levels.slice(1).reduce(hold, bandOf(levels[0]!));
  // Невыполненное обязательное и «отлично» рядом не стоят.
  return band === 0 && l.failed.length > 0 ? 'good' : BANDS[band]!.grade;
}

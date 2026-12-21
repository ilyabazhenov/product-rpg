import { checksOf } from './checks.ts';
import { STATS, type Answers, type Stat, type Verdict } from './types.ts';

export interface StatLevel {
  stat: Stat;
  /** null — характеристику ещё не оценивали. */
  level: number | null;
  unknown: number;
  wounds: string[];
}

const POINTS: Record<Verdict, number> = { yes: 1, almost: 0.5, no: 0, unknown: 0, na: 0 };

export interface LevelOptions {
  /** Нынешняя версия ещё не выходила: проверки релиза ранением не считаются. */
  unreleased?: boolean;
}

export function statLevel(stat: Stat, answers: Answers, opts: LevelOptions = {}): StatLevel {
  const checks = checksOf(stat);
  const given = checks.filter((c) => answers[c.id]);
  if (given.length === 0) return { stat, level: null, unknown: 0, wounds: [] };
  let sum = 0;
  let applicable = 0;
  let unknown = 0;
  const wounds: string[] = [];
  for (const c of checks) {
    const v = answers[c.id]?.verdict ?? 'unknown';
    if (v === 'na') continue;
    applicable += 1;
    sum += POINTS[v];
    if (v === 'unknown') unknown += 1;
    if (v === 'no' && c.wound && !(stat === 'rel' && opts.unreleased)) wounds.push(c.id);
  }
  return { stat, level: applicable === 0 ? null : Math.floor((sum * 10) / applicable), unknown, wounds };
}

export interface HeroLevel {
  stats: Record<Stat, StatLevel>;
  /** Средний уровень по оценённым характеристикам; null — герой не изучен. */
  average: number | null;
  level: number | null;
  unknown: number;
  wounds: string[];
}

export function heroLevel(answers: Answers, opts: LevelOptions = {}): HeroLevel {
  const list = STATS.map((s) => statLevel(s, answers, opts));
  const known = list.filter((l) => l.level !== null);
  const average = known.length === 0 ? null : Math.round((known.reduce((a, l) => a + l.level!, 0) / known.length) * 10) / 10;
  return {
    stats: Object.fromEntries(list.map((l) => [l.stat, l])) as Record<Stat, StatLevel>,
    average,
    level: average === null ? null : Math.round(average),
    unknown: list.reduce((a, l) => a + l.unknown, 0),
    wounds: list.flatMap((l) => l.wounds),
  };
}

/** Каким станет уровень, если эти проверки получат «да». */
export function levelAfter(stat: Stat, answers: Answers, fixed: readonly string[], opts: LevelOptions = {}): number | null {
  const next: Answers = { ...answers };
  for (const id of fixed) {
    const a = next[id];
    if (a) next[id] = { ...a, verdict: 'yes' };
  }
  return statLevel(stat, next, opts).level;
}

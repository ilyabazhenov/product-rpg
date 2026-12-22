import { kitFor, weightOf, type Kit } from './checks.ts';
import { STAGES, STATS, type Answers, type Check, type HeroType, type Stage, type Stat, type Verdict } from './types.ts';

export interface StatLevel {
  stat: Stat;
  /** null — характеристику ещё не оценивали или она не подходит (`na`). */
  level: number | null;
  /** Ни одна проверка не подходит продукту: уровня нет и не будет. */
  na: boolean;
  unknown: number;
  wounds: string[];
}

export const POINTS: Record<Verdict, number> = { yes: 1, almost: 0.5, no: 0, unknown: 0, na: 0 };

/** Сколько уровня не хватает из-за ответа: вес × недоказанное. По этому числу и стоят задания. */
export const lostBy = (id: string, v: Verdict): number => (v === 'na' ? 0 : weightOf(id) * (1 - POINTS[v]));

const read = (kit: Kit, stat: Stat, answers: Answers): boolean => kit.of(stat).some((c) => answers[c.id] !== undefined && answers[c.id]!.judge.by !== 'owner');
/** Одной формы владельца для уровня мало: пока характеристику не оценивали, его числа ждут. Отвечает только форма — ждут первой оценки героя. */
const studied = (kit: Kit, stat: Stat, answers: Answers): boolean => {
  const checks = kit.of(stat);
  return checks.length > 0 && checks.every((c) => c.by === 'owner') ? kit.assessed.some((s) => read(kit, s, answers)) : read(kit, stat, answers);
};

export function statLevel(kit: Kit, stat: Stat, answers: Answers): StatLevel {
  const checks = kit.of(stat);
  if (!studied(kit, stat, answers)) return { stat, level: null, na: false, unknown: 0, wounds: [] };
  let sum = 0;
  let applicable = 0;
  let unknown = 0;
  const wounds: string[] = [];
  for (const c of checks) {
    const v = answers[c.id]?.verdict ?? 'unknown';
    if (v === 'na') continue;
    applicable += c.weight;
    sum += c.weight * POINTS[v];
    if (v === 'unknown') unknown += 1;
    if (v === 'no' && c.wound) wounds.push(c.id);
  }
  return { stat, level: applicable === 0 ? null : Math.floor((sum * 10) / applicable), na: applicable === 0, unknown, wounds };
}

export interface HeroLevel {
  stats: Record<Stat, StatLevel>;
  /** Из 100: доля доказанного среди всех подходящих проверок с учётом веса. null — герой не изучен. */
  level: number | null;
  /** Проверки без ответа, вместе с характеристиками, которые ещё не оценивали. */
  unknown: number;
  /** Сколько из них ответит только испытание: его ещё не было. Остальным не хватило данных. */
  awaitTrial: number;
  wounds: string[];
}

interface Vote { v: Verdict; w: number; c: Check }
const votesOf = (kit: Kit, stats: readonly Stat[], answers: Answers): Vote[] => stats.flatMap((s) => { const known = studied(kit, s, answers); return kit.of(s).map((c): Vote => ({ v: (known ? answers[c.id]?.verdict : undefined) ?? 'unknown', w: c.weight, c })); }).filter((x) => x.v !== 'na');
const weigh = (votes: readonly Vote[]): number => votes.reduce((a, x) => a + x.w, 0);
/** 100 — только когда доказано всё: 99,5 до сотни не округляем. */
function share(votes: readonly Vote[]): number {
  const [sum, all] = [votes.reduce((a, x) => a + x.w * POINTS[x.v], 0), weigh(votes)];
  return sum === all ? 100 : Math.min(99, Math.round((sum * 100) / all));
}

/** Сумма весов проверок в счёте уровня героя. */
export const inCount = (kit: Kit, answers: Answers): number => weigh(votesOf(kit, kit.stats, answers));

/**
 * Уровень героя считаем по самим проверкам, а не по уровням характеристик: каждая доказанная видна в числе.
 * Непроверенное ничего не даёт, поэтому первая оценка характеристики уровень не уронит.
 */
export function heroLevel(kit: Kit, answers: Answers): HeroLevel {
  const list = STATS.map((s) => statLevel(kit, s, answers));
  const votes = votesOf(kit, kit.stats, answers);
  return {
    stats: Object.fromEntries(list.map((l) => [l.stat, l])) as Record<Stat, StatLevel>,
    level: list.some((l) => l.level !== null) ? share(votes) : null,
    unknown: votes.filter((x) => x.v === 'unknown').length,
    awaitTrial: kit.checks.filter((c) => (c.stat === 'tst' || c.by === 'trial') && !answers[c.id]).length,
    wounds: list.flatMap((l) => l.wounds),
  };
}

/** Уровень, если выбрать эту ступень. «Не подходит» не считается. */
export interface Readiness {
  stage: Stage;
  /** Из 100, той же формулой, что и уровень. null — на этой ступени ничего не подходит. */
  level: number | null;
  /** Без ответа: заданием они не станут. */
  unknown: string[];
}

/** Готовность для себя, для своих и для всех, каждая по набору своей ступени: у выбранной это и есть уровень героя. Не изучен — пусто. */
export function readiness(type: HeroType, answers: Answers): Readiness[] {
  const list = STAGES.map((stage): Readiness & { known: boolean } => {
    const kit = kitFor({ type, stage });
    const votes = votesOf(kit, kit.stats, answers);
    return {
      stage, known: heroLevel(kit, answers).level !== null, level: votes.length === 0 ? null : share(votes),
      unknown: votes.filter((x) => x.v === 'unknown').map((x) => x.c.id),
    };
  });
  return list.some((r) => r.known) ? list.map(({ known: _, ...r }) => r) : [];
}

/** Обязательные проверки набора — те, где «нет» ранит. «Не подходит» в счёт не идёт. */
export interface Gate { total: number; no: Check[]; almost: Check[]; unknown: Check[]; /** День самого давнего ответа: перепроверили одну характеристику — остальные отвечены по старому коду. */ since: string | null }

/** Что мешает пользоваться продуктом или отдать его тем, для кого он сделан. Пусты все три списка — ничего. */
export function gate(kit: Kit, answers: Answers): Gate {
  const said = (c: Check): Verdict => answers[c.id]?.verdict ?? 'unknown';
  const must = kit.checks.filter((c) => c.wound && said(c) !== 'na');
  const of = (v: Verdict): Check[] => must.filter((c) => said(c) === v);
  const since = must.flatMap((c) => answers[c.id]?.at ?? []).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  return { total: must.length, no: of('no'), almost: of('almost'), unknown: of('unknown'), since };
}

/** О чём ещё ни разу не спрашивали: герой перешёл на ступень выше или в наборе появились проверки. Испытание и форма владельца не в счёт. */
export const unasked = (kit: Kit, answers: Answers): Check[] => kit.checks.filter((c) => kit.assessed.includes(c.stat) && c.by !== 'owner' && c.by !== 'trial' && !answers[c.id]);

/**
 * Характеристики, которые ещё ни разу не оценивали, и уровень по остальным: по нему видно, что герой не стал хуже.
 * «Тесты» сюда не входят: у них своё испытание. null — говорить не о чем.
 */
export function unassessed(kit: Kit, l: HeroLevel, answers: Answers): { stats: Stat[]; rest: number } | null {
  const stats = l.level === null ? [] : kit.assessed.filter((s) => l.stats[s].level === null && !l.stats[s].na);
  return stats.length > 0 ? { stats, rest: share(votesOf(kit, kit.stats.filter((s) => !stats.includes(s)), answers)) } : null;
}

/** Каким станет уровень, если эти проверки получат «да». */
export function levelAfter(kit: Kit, stat: Stat, answers: Answers, fixed: readonly string[]): number | null {
  const next: Answers = { ...answers };
  for (const id of fixed) {
    const a = next[id];
    if (a) next[id] = { ...a, verdict: 'yes' };
  }
  return statLevel(kit, stat, next).level;
}

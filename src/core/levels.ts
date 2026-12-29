import { kitFor, weightOf, type Kit, type KitOf } from './checks.ts';
import { isWound } from './rank.ts';
import { STAGES, STATS, type Answers, type Check, type Stage, type Stat, type Verdict } from './types.ts';

export interface StatLevel {
  stat: Stat;
  /** null — характеристику ещё не оценивали, она не подходит (`na`) или ответов слишком мало (`thin`). */
  level: number | null;
  /** Ни одна проверка не подходит продукту: уровня нет и не будет. */
  na: boolean;
  /** Оценивали, но без ответа больше половины проверок: число по остальным обманывало бы. */
  thin: boolean;
  /** Сколько проверок подходит продукту и на сколько из них нет ответа. */
  total: number;
  unknown: number;
  wounds: string[];
}
/** Ещё не оценивали. */
export const isFresh = (l: Pick<StatLevel, 'level' | 'na' | 'thin'>): boolean => l.level === null && !l.na && !l.thin;

export const POINTS: Record<Verdict, number> = { yes: 1, almost: 0.5, no: 0, unknown: 0, na: 0 };

const answered = (v: Verdict): number => (v === 'na' || v === 'unknown' ? 0 : 1);
/** На сколько сменившийся ответ сдвинул уровень, если считать в весах отвеченных проверок. `level` — уровень до смены, от 0 до 1: новый ответ хуже него тянет вниз, лучше — вверх. */
export const shift = (from: Verdict, to: Verdict, level: number): number => POINTS[to] - POINTS[from] - level * (answered(to) - answered(from));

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
  if (!studied(kit, stat, answers)) return { stat, level: null, na: false, thin: false, total: checks.length, unknown: 0, wounds: [] };
  let sum = 0;
  let known = 0;
  let total = 0;
  let unknown = 0;
  const wounds: string[] = [];
  for (const c of checks) {
    const v = answers[c.id]?.verdict ?? 'unknown';
    if (v === 'na') continue;
    total += 1;
    if (v === 'unknown') { unknown += 1; continue; }
    known += c.weight;
    sum += c.weight * POINTS[v];
    if (isWound(c, answers[c.id])) wounds.push(c.id);
  }
  const thin = total > 0 && unknown * 2 > total;
  return { stat, level: total === 0 || thin ? null : Math.floor((sum * 10) / known), na: total === 0, thin, total, unknown, wounds };
}

export interface HeroLevel {
  stats: Record<Stat, StatLevel>;
  /** Из 100: доля выполненного среди проверенного с учётом веса. null — ни одного ответа ещё нет. */
  level: number | null;
  /** Оценивали хоть одну характеристику, пусть и без единого ответа. */
  studied: boolean;
  /** Из 100: на какую долю проверок есть ответ, с учётом веса. По ней видно, насколько уровню можно верить. */
  checked: number;
  /** Проверки без ответа, вместе с характеристиками, которые ещё не оценивали. */
  unknown: number;
  /** Сколько из них ответит только испытание: его ещё не было. Остальным не хватило данных. */
  awaitTrial: number;
  wounds: string[];
  /** Обязательные проверки с ответом «нет», и ранения, и остальные. */
  failed: string[];
}

interface Vote { v: Verdict; w: number; c: Check }
const votesOf = (kit: Kit, stats: readonly Stat[], answers: Answers): Vote[] => stats.flatMap((s) => { const known = studied(kit, s, answers); return kit.of(s).map((c): Vote => ({ v: (known ? answers[c.id]?.verdict : undefined) ?? 'unknown', w: c.weight, c })); }).filter((x) => x.v !== 'na');
const weigh = (votes: readonly Vote[]): number => votes.reduce((a, x) => a + x.w, 0);
const knownOf = (votes: readonly Vote[]): Vote[] => votes.filter((x) => x.v !== 'unknown');
/** 100 — только когда целиком: 99,5 до сотни не округляем. */
const part = (sum: number, all: number): number => (sum === all ? 100 : Math.min(99, Math.round((sum * 100) / all)));
/** Доля выполненного среди отвеченного. null — ответов нет. */
const share = (votes: readonly Vote[]): number | null => { const known = knownOf(votes); return known.length === 0 ? null : part(known.reduce((a, x) => a + x.w * POINTS[x.v], 0), weigh(known)); };
const checkedOf = (votes: readonly Vote[]): number => (votes.length === 0 ? 0 : part(weigh(knownOf(votes)), weigh(votes)));

/** Сумма весов отвеченных проверок: из них складывается уровень героя. */
export const inCount = (kit: Kit, answers: Answers): number => weigh(knownOf(votesOf(kit, kit.stats, answers)));

/**
 * Уровень героя считаем по самим проверкам, а не по уровням характеристик: каждая доказанная видна в числе.
 * Непроверенное его не двигает ни вверх, ни вниз: сколько его, говорит `checked`. Поэтому новый ответ может уровень и понизить.
 */
export function heroLevel(kit: Kit, answers: Answers): HeroLevel {
  const list = STATS.map((s) => statLevel(kit, s, answers));
  const votes = votesOf(kit, kit.stats, answers);
  return {
    stats: Object.fromEntries(list.map((l) => [l.stat, l])) as Record<Stat, StatLevel>,
    level: share(votes),
    studied: list.some((l) => !isFresh(l)),
    checked: checkedOf(votes),
    unknown: votes.filter((x) => x.v === 'unknown').length,
    awaitTrial: kit.checks.filter((c) => (c.stat === 'tst' || c.by === 'trial') && !answers[c.id]).length,
    wounds: list.flatMap((l) => l.wounds),
    failed: votes.filter((x) => x.c.wound && x.v === 'no').map((x) => x.c.id),
  };
}

/** Выше этого уровень сейчас не поднимется: всё остальное доказано, а `waiting` ждут первого выпуска. null — ждать нечего. */
export function ceiling(kit: Kit, answers: Answers, waiting: readonly string[]): number | null {
  if (waiting.length === 0) return null;
  const votes = votesOf(kit, kit.stats, answers);
  return part(weigh(votes.filter((x) => !waiting.includes(x.c.id))), weigh(votes));
}

/** Уровень, если выбрать эту ступень. «Не подходит» не считается. */
export interface Readiness {
  stage: Stage;
  /** Из 100, той же формулой, что и уровень. null — на этой ступени ответов нет. */
  level: number | null;
  checked: number;
  /** Без ответа: заданием они не станут. */
  unknown: string[];
}

/** Готовность для себя, для своих и для всех, каждая по набору своей ступени: у выбранной это и есть уровень героя. Не изучен — пусто. */
export function readiness({ type, off, answers }: Omit<KitOf, 'stage'> & { answers: Answers }): Readiness[] {
  const list = STAGES.map((stage): Readiness => {
    const kit = kitFor({ type, stage, off });
    const votes = votesOf(kit, kit.stats, answers);
    return {
      stage, level: share(votes), checked: checkedOf(votes),
      unknown: votes.filter((x) => x.v === 'unknown').map((x) => x.c.id),
    };
  });
  return list.some((r) => r.level !== null) ? list : [];
}

/** Обязательные проверки набора — те, где «нет» ранит. «Не подходит» в счёт не идёт. */
export interface Gate { total: number; no: Check[]; /** Какие из них ранения. */ wounds: Check[]; almost: Check[]; unknown: Check[]; /** День самого давнего ответа: перепроверили одну характеристику — остальные отвечены по старому коду. */ since: string | null }

/** Что мешает пользоваться продуктом или отдать его тем, для кого он сделан. Пусты все три списка — ничего. */
export function gate(kit: Kit, answers: Answers): Gate {
  const said = (c: Check): Verdict => answers[c.id]?.verdict ?? 'unknown';
  const must = kit.checks.filter((c) => c.wound && said(c) !== 'na');
  const of = (v: Verdict): Check[] => must.filter((c) => said(c) === v);
  const since = must.flatMap((c) => answers[c.id]?.at ?? []).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  return { total: must.length, no: of('no'), wounds: must.filter((c) => isWound(c, answers[c.id])), almost: of('almost'), unknown: of('unknown'), since };
}

/** О чём ещё ни разу не спрашивали: герой перешёл на ступень выше или в наборе появились проверки. Испытание и форма владельца не в счёт. */
export const unasked = (kit: Kit, answers: Answers): Check[] => kit.checks.filter((c) => kit.assessed.includes(c.stat) && c.by !== 'owner' && c.by !== 'trial' && !answers[c.id]);

/** Характеристики, которые ещё ни разу не оценивали. «Тесты» сюда не входят: у них своё испытание. */
export const unassessed = (kit: Kit, l: HeroLevel): Stat[] => (!l.studied ? [] : kit.assessed.filter((s) => kit.stats.includes(s) && isFresh(l.stats[s])));

/** Каким станет уровень характеристики, если эти проверки получат «да». */
export function levelAfter(kit: Kit, stat: Stat, answers: Answers, fixed: readonly string[]): number | null {
  const next: Answers = { ...answers };
  for (const id of fixed) {
    const a = next[id];
    if (a) next[id] = { ...a, verdict: 'yes' };
  }
  return statLevel(kit, stat, next).level;
}

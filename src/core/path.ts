import { CAUSES, isItem, type ChangeItem } from './cause.ts';
import { weightOf } from './checks.ts';
import { POINTS } from './levels.ts';
import { STAGES, type Stage } from './types.ts';

/**
 * `own` — ответ сменила работа над кодом. Остальное двигает линию, но прогрессом не считается.
 * `w` — вес проверки в тот день, нет — единица: вес потом могут сменить, а сделанное остаётся сделанным.
 */
export interface PathItem extends ChangeItem { own?: true; w?: number }
/** Шаг пути героя: уровень из 100 до и после. `of` — сумма весов проверок в счёте, по ней видно долю одной. Готовый прогресс не храним: правило можно поправить и для прошлого. */
export interface Step { at: string; from: number | null; to: number | null; note: string; title: string; run?: string; /** Продукт теперь для неё: сменился набор проверок, а не ответы. */ stage?: Stage; of: number; items: PathItem[] }

export const DAY = 86_400_000;
/** За сколько дней считаем прогресс и сколько дней показывает линия. */
export const MONTH = 30;
export const SHOWN_DAYS = 90;
const KEEP = 200;
/** Точка, с которой начинается путь, если уровень уже был: сама по себе не событие. */
export const START = 'Начало';

/** На сколько сменился ответ: от −1 до 1. */
export const diff = (x: ChangeItem): number => (x.from === 'na' || x.to === 'na' ? 0 : POINTS[x.to] - POINTS[x.from]);
/** То же с весом проверки: столько ответ сдвинул в уровне. */
export const pull = (x: PathItem): number => diff(x) * (x.w ?? 1);
/** Ответы вне уровня: смена «нет» на «неизвестно» его не двигает. */
export const moving = (list: readonly PathItem[]): PathItem[] => list.filter((x) => diff(x) !== 0 || x.from === 'na' || x.to === 'na');

/** Что из сменившегося — работа: сделанное задание и новый бой знает сценарий, остальное видно по причине. */
export function marked(items: readonly ChangeItem[], mine: ReadonlySet<string> = new Set()): PathItem[] {
  return items.map((x) => {
    const w = weightOf(x.check);
    const own = diff(x) !== 0 && ((mine.has(x.check) && diff(x) > 0) || (x.cause === 'code' && x.from !== 'unknown'));
    return { ...x, ...(w === 1 ? {} : { w }), ...(own ? { own: true } : {}) };
  });
}

/** Два шага одного дела — один: оценка пишет характеристики по очереди. null — всё вернулось, шага не было. */
export function glue(was: Step, now: Step, note = was.note): Step | null {
  const items = new Map(was.items.map((x) => [x.check, x]));
  for (const x of now.items) {
    const old = items.get(x.check);
    items.set(x.check, old ? { ...x, from: old.from, ...(old.own || x.own ? { own: true } : {}) } : x);
  }
  const left = [...items.values()].filter((x) => x.from !== x.to);
  return was.from === now.to && left.length === 0 ? null : { ...now, from: was.from, note, title: was.title || now.title, items: left };
}

export const keep = (path: readonly Step[]): Step[] => path.slice(-KEEP);

/** Последние три месяца и точка до них: линии нужно, с чего начаться. */
export function recent(path: readonly Step[], now: number): Step[] {
  const i = path.findIndex((s) => now - Date.parse(s.at) <= SHOWN_DAYS * DAY);
  return i < 0 ? path.slice(-1) : path.slice(Math.max(0, i - 1));
}

export interface Growth { /** Прогресс за месяц в уровнях героя. */ sum: number; /** За сколько дней: путь бывает короче месяца. */ days: number; /** Когда работа последний раз подняла уровень. */ grewAt: string | null }

/** Сменившиеся проверки объясняют весь шаг. Нет — в нём есть и первая оценка характеристики: её в списке проверок не бывает. */
export const whole = (s: Step): boolean => s.from !== null && s.to !== null && s.items.every((x) => x.from !== 'na' && x.to !== 'na')
  && Math.abs(s.to - s.from - (s.items.reduce((a, x) => a + pull(x), 0) * 100) / s.of) <= 1;

/**
 * Прогресс: вклад каждой проверки, которую сменила работа за этот месяц. Упала потом по любой причине — вклад снимается, вернулась —
 * возвращается: мигающая проверка считается один раз. Заработанное раньше месяца в нём не было, поэтому и не снимается.
 */
export function growth(path: readonly Step[], now: number): Growth {
  const credit = new Map<string, number>();
  const lost = new Map<string, number>();
  const start = path[0] ? Date.parse(path[0].at) : now;
  const since = now - MONTH * DAY;
  let sum = 0;
  let grewAt: string | null = null;
  for (const s of path) {
    const at = Date.parse(s.at);
    if (s.items.some((x) => x.own && diff(x) > 0)) grewAt = s.at;
    // Шаг из будущего записали при сбитых часах: в месяц он не входит.
    if (at < since || at > now + DAY) continue;
    let step = 0;
    let pure = s.items.length > 0 && whole(s);
    for (const x of s.items) {
      const d = diff(x);
      const [has, gone] = [credit.get(x.check) ?? 0, lost.get(x.check) ?? 0];
      let add = 0;
      if (x.own) { add = d; lost.set(x.check, Math.max(0, gone - Math.max(0, d))); }
      else if (d < 0 && has > 0) { add = -Math.min(has, -d); lost.set(x.check, gone - add); }
      else if (d > 0 && gone > 0) { add = Math.min(gone, d); lost.set(x.check, gone - add); }
      else if (d > 0 && has < 0) add = Math.min(-has, d);
      if (add !== d) pure = false;
      credit.set(x.check, has + add);
      step += add * (x.w ?? 1);
    }
    // В шаге только работа — берём разницу уровней: иначе число спорило бы с линией из-за округления.
    sum += pure ? s.to! - s.from! : (step * 100) / s.of;
  }
  return { sum: Math.round(sum) || 0, days: Math.min(MONTH, Math.max(1, Math.ceil((now - start) / DAY))), grewAt };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLevel = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** Путь из файла. Испорченный шаг отбрасывается, герой открывается. Дату из будущего оставляем: часы могли сбиться, а путь не восстановить. */
export function savedPath(v: unknown): Step[] {
  return keep((Array.isArray(v) ? v : []).flatMap((s: unknown): Step[] => {
    if (!isObj(s) || !isText(s.at, 40) || Number.isNaN(Date.parse(s.at)) || !isLevel(s.from) || !isLevel(s.to) || !isText(s.note, 200) || !isText(s.title, 200)) return [];
    if (typeof s.of !== 'number' || !Number.isInteger(s.of) || s.of < 1 || !Array.isArray(s.items) || s.items.length > 200 || !s.items.every(isItem)) return [];
    const items = s.items.map((x: ChangeItem & { own?: unknown; w?: unknown }): PathItem => ({ check: x.check, from: x.from, to: x.to, cause: CAUSES.includes(x.cause) ? x.cause : 'unsure', ...(x.own === true ? { own: true } : {}), ...(x.w === 2 || x.w === 3 ? { w: x.w } : {}) }));
    return [{ at: s.at, from: s.from, to: s.to, note: s.note, title: s.title, ...(isText(s.run, 60) ? { run: s.run } : {}), ...((STAGES as readonly unknown[]).includes(s.stage) ? { stage: s.stage as Stage } : {}), of: s.of, items }];
  }));
}

import { CAUSES, isItem, NOTES, type Cause, type ChangeItem } from './cause.ts';
import { weightOf } from './checks.ts';
import { POINTS, shift } from './levels.ts';
import { STAGES, type Stage } from './types.ts';

/**
 * `own` — ответ сменила работа над кодом. Остальное двигает линию, но прогрессом не считается.
 * `w` — вес проверки в тот день, нет — единица: вес потом могут сменить, а сделанное остаётся сделанным.
 */
export interface PathItem extends ChangeItem { own?: true; w?: number }
/** Шаг пути героя: уровень из 100 до и после. `of` — сумма весов проверок в счёте, по ней видно долю одной. `scale` — уровень посчитан по проверенному; у старых шагов его нет, и «неизвестно» в них весит как «нет». Готовый прогресс не храним: правило можно поправить и для прошлого. */
export interface Step { at: string; from: number | null; to: number | null; note: string; title: string; run?: string; /** Продукт теперь для неё: сменился набор проверок, а не ответы. */ stage?: Stage; scale?: 2; /** Из 100: сколько было проверено. */ checked?: number; of: number; items: PathItem[] }

/** Сменился набор проверок, а не ответы: ступень или то, что прокачиваем. */
export const isReset = (s: { note: string; stage?: Stage }): boolean => s.stage !== undefined || s.note === NOTES.picked;

export const DAY = 86_400_000;
/** За сколько дней считаем прогресс и сколько дней показывает линия. */
export const MONTH = 30;
export const SHOWN_DAYS = 90;
const KEEP = 200;
/** Точка, с которой начинается путь, если уровень уже был: сама по себе не событие. */
export const START = 'Начало';

/** На сколько сменился ответ: от −1 до 1. */
export const diff = (x: ChangeItem): number => (x.from === 'na' || x.to === 'na' ? 0 : POINTS[x.to] - POINTS[x.from]);
/** На сколько ответ сдвинул уровень в этом шаге, без веса. */
const moved = (x: ChangeItem, s: Pick<Step, 'from' | 'scale'>): number => (s.scale ? shift(x.from, x.to, (s.from ?? 0) / 100) : diff(x));
/** То же с весом проверки. */
export const pull = (x: PathItem, s: Pick<Step, 'from' | 'scale'>): number => moved(x, s) * (x.w ?? 1);
const OUT: readonly unknown[] = ['unknown', 'na'];
/** Ответы, которые уровень двигают: «неизвестно» и «не подходит» одинаково стоят вне счёта. */
export const moving = (list: readonly PathItem[]): PathItem[] => list.filter((x) => x.from !== x.to && !(OUT.includes(x.from) && OUT.includes(x.to)));

/** Что из сменившегося — работа: сделанное задание и новый бой знает сценарий, остальное видно по причине. */
export function marked(items: readonly ChangeItem[], mine: ReadonlySet<string> = new Set()): PathItem[] {
  return items.map((x) => {
    const w = weightOf(x.check);
    const own = diff(x) !== 0 && ((mine.has(x.check) && diff(x) > 0 && x.cause !== 'rank') || (x.cause === 'code' && x.from !== 'unknown'));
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
  && Math.abs(s.to - s.from - (s.items.reduce((a, x) => a + pull(x, s), 0) * 100) / s.of) <= 1;

/** Откуда взялся сдвиг: правка кода, другой ответ модели на тот же код, новые условия, слово владельца, остальное. */
export const SOURCES = ['code', 'model', 'rules', 'you', 'rest'] as const;
export type Source = (typeof SOURCES)[number];
const SOURCE: Record<Cause, Source> = {
  code: 'code', trial: 'code', split: 'model', missed: 'model', judge: 'model', again: 'model', rank: 'model', rules: 'rules', strict: 'rules', search: 'rules', cut: 'rules',
  said: 'you', form: 'you', proved: 'rest', lost: 'rest', learned: 'rest', data: 'rest', unsure: 'rest',
};

/**
 * Сдвиг уровня за одно дело по частям; в сумме они всегда дают `total`. Вклад проверок считается приближённо, а уровни целые,
 * поэтому единицу округления получает часть, которой она ближе. Чего проверки не объясняют — первая оценка характеристики, чужой шаг между своими, — уходит в «остальное».
 */
export function split(steps: readonly Step[], total: number): Partial<Record<Source, number>> {
  const raw = new Map<Source, number>();
  for (const s of steps) for (const x of s.items) { const k = x.own ? 'code' : SOURCE[x.cause]; raw.set(k, (raw.get(k) ?? 0) + (pull(x, s) * 100) / s.of); }
  const out = new Map([...raw].map(([k, v]) => [k, Math.round(v) || 0]));
  let left = total - [...out.values()].reduce((a, n) => a + n, 0);
  // Единицу берёт или отдаёт только часть, которая уже движется в ту же сторону: знак у неё не меняется.
  const fair = (k: Source, way: number): boolean => { const next = out.get(k)! + way; return Math.abs(next - raw.get(k)!) < 1 && next * raw.get(k)! >= 0; };
  while (left !== 0) {
    const way = Math.sign(left);
    const best = [...out.keys()].filter((k) => fair(k, way)).sort((a, b) => (raw.get(b)! - out.get(b)! - raw.get(a)! + out.get(a)!) * way)[0];
    if (!best) break;
    out.set(best, out.get(best)! + way);
    left -= way;
  }
  if (left !== 0) out.set('rest', (out.get('rest') ?? 0) + left);
  return Object.fromEntries(SOURCES.flatMap((k) => (out.get(k) ? [[k, out.get(k)!]] : [])));
}

/**
 * Прогресс: вклад каждой проверки, которую сменила работа за этот месяц. Упала потом по любой причине — вклад снимается, вернулась —
 * возвращается: мигающая проверка считается один раз. Заработанное раньше месяца в нём не было, поэтому и не снимается.
 */
export function growth(path: readonly Step[], now: number): Growth {
  const credit = new Map<string, number>();
  const lost = new Map<string, number>();
  /** Сколько уровней дала проверка: без ответа снимаем ровно их, хотя сумма весов уже другая. */
  const gave = new Map<string, number>();
  /** Насколько шаг из одной проверки сдвинул число иначе, чем её вклад: уровни целые. Снимаем и возвращаем вместе с этим остатком, иначе после отката остался бы хвост. */
  const odd = new Map<string, number>();
  /** Остаток, снятый вместе с проверкой: вернётся, только если вернётся она сама, без новой работы. */
  const out = new Map<string, number>();
  const start = path[0] ? Date.parse(path[0].at) : now;
  const since = now - MONTH * DAY;
  let sum = 0;
  let grewAt: string | null = null;
  for (const s of path) {
    const at = Date.parse(s.at);
    if (s.items.some((x) => x.own && diff(x) > 0)) grewAt = s.at;
    // Шаг из будущего записали при сбитых часах: в месяц он не входит.
    if (at < since || at > now + DAY) continue;
    let taken = 0;
    let last = 0;
    let pure = s.items.length > 0 && whole(s);
    for (const x of s.items) {
      // Первый ответ на проверку прогрессом не бывает со знаком минус: работа ничего не сломала.
      const raw = moved(x, s);
      const d = x.own && x.from === 'unknown' ? Math.max(0, raw) : raw;
      if (d !== raw) pure = false;
      const [has, gone] = [credit.get(x.check) ?? 0, lost.get(x.check) ?? 0];
      let add = 0;
      let back: number | null = null;
      if (s.scale && OUT.includes(x.to)) {
        // Ответа больше нет: сделанное не доказано, и «нет», ставшее «неизвестно», его не возвращает.
        if (has > 0) { add = -has; back = -(gave.get(x.check) ?? 0); lost.set(x.check, gone + has); }
      } else if (s.scale && !x.own && OUT.includes(x.from) && gone > 0) { add = gone * POINTS[x.to]; lost.set(x.check, gone - add); }
      else if (x.own) { add = d; lost.set(x.check, Math.max(0, gone - Math.max(0, d))); }
      else if (d < 0 && has > 0) { add = -Math.min(has, -d); lost.set(x.check, gone - add); }
      else if (d > 0 && gone > 0) { add = Math.min(gone, d); lost.set(x.check, gone - add); }
      else if (d > 0 && has < 0) add = Math.min(-has, d);
      if (add !== d) pure = false;
      credit.set(x.check, has + add);
      const plain = back ?? (add * (x.w ?? 1) * 100) / s.of;
      let level = plain;
      const [kept, off] = [odd.get(x.check) ?? 0, out.get(x.check) ?? 0];
      if (has > 0 && add === -has) { level -= kept; odd.delete(x.check); out.set(x.check, kept + off); }
      else if (!x.own && gone > 0 && add === gone) { level += off; out.delete(x.check); odd.set(x.check, kept + off); }
      else if (x.own && add > 0) out.delete(x.check);
      gave.set(x.check, (gave.get(x.check) ?? 0) + plain);
      taken += level;
      last = plain;
    }
    if (pure && s.items.length === 1 && last > 0) odd.set(s.items[0]!.check, s.to! - s.from! - last);
    // В шаге только работа — берём разницу уровней: иначе число спорило бы с линией из-за округления.
    sum += pure ? s.to! - s.from! : taken;
  }
  return { sum: Math.round(sum) || 0, days: Math.min(MONTH, Math.max(1, Math.ceil((now - start) / DAY))), grewAt };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLevel = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** Путь из файла. Испорченный шаг отбрасывается, герой открывается. Дату из будущего оставляем: часы могли сбиться, а путь не восстановить. */
export function savedPath(v: unknown): Step[] {
  return (Array.isArray(v) ? v : []).flatMap((s: unknown): Step[] => {
    if (!isObj(s) || !isText(s.at, 40) || Number.isNaN(Date.parse(s.at)) || !isLevel(s.from) || !isLevel(s.to) || !isText(s.note, 200) || !isText(s.title, 200)) return [];
    if (typeof s.of !== 'number' || !Number.isInteger(s.of) || s.of < 1 || !Array.isArray(s.items) || s.items.length > 200 || !s.items.every(isItem)) return [];
    const items = s.items.map((x: ChangeItem & { own?: unknown; w?: unknown }): PathItem => ({ check: x.check, from: x.from, to: x.to, cause: CAUSES.includes(x.cause) ? x.cause : 'unsure', ...(x.own === true ? { own: true } : {}), ...(x.w === 2 || x.w === 3 ? { w: x.w } : {}) }));
    return [{ at: s.at, from: s.from, to: s.to, note: s.note, title: s.title, ...(isText(s.run, 60) ? { run: s.run } : {}), ...(s.scale === 2 ? { scale: 2 as const } : {}), ...(typeof s.checked === 'number' && Number.isInteger(s.checked) && s.checked >= 0 && s.checked <= 100 ? { checked: s.checked } : {}), ...((STAGES as readonly unknown[]).includes(s.stage) ? { stage: s.stage as Stage } : {}), of: s.of, items }];
  });
}

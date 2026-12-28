import type { HeroView } from '../contract/state.ts';
import { headline, NOTES } from '../core/cause.ts';
import { statOf } from '../core/checks.ts';
import { STAT_NAMES } from '../core/names.ts';
import { DAY, pull, SHOWN_DAYS, whole, type PathItem, type Step } from '../core/path.ts';
import { STATS } from '../core/types.ts';
import { big, day, plural, sinceText, small } from './format.ts';
import { noteText, T } from './texts.ts';

const P = T.path;

/** Точка линии: один день и его последний уровень. */
export interface Dot { at: string; from: number | null; to: number; steps: Step[]; /** За день была засчитанная работа. */ own: boolean; /** Точка до показанных дней: линия от неё начинается, кружка нет. */ before: boolean }

const midnight = (t: number): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
/** Сколько полуночей между днями. Округляем: сутки перевода часов короче или длиннее. */
const between = (a: number, b: number): number => Math.round((midnight(b) - midnight(a)) / DAY);

export function dotsOf(path: readonly Step[], now: number): Dot[] {
  const out: Dot[] = [];
  for (const s of path) {
    if (s.to === null) continue;
    const before = now - Date.parse(s.at) > SHOWN_DAYS * DAY;
    const own = s.items.some((x) => x.own);
    // Линию сдвинул новый способ подсчёта: сплошной она быть не может, даже если в тот же день была и работа.
    const scaled = s.note === NOTES.scale;
    const last = out.at(-1);
    // Начальная точка с днём не склеивается: иначе в первый день роста не видно.
    if (last && last.from !== null && !last.before && !before && between(Date.parse(last.at), Date.parse(s.at)) === 0) { last.at = s.at; last.to = s.to; last.steps.push(s); last.own = !last.steps.some((x) => x.note === NOTES.scale) && (last.own || own); }
    else if (last?.before && before) out[out.length - 1] = { at: s.at, from: s.from, to: s.to, steps: [s], own: own && !scaled, before };
    else out.push({ at: s.at, from: s.from, to: s.to, steps: [s], own: own && !scaled, before });
  }
  return out;
}

/** Кружки ближе друг к другу сливаются в пятно. */
const NEAR = 12;
export interface Drawn { x: number; y: number; shown: boolean }
export interface Line { dots: Drawn[]; /** Сплошная линия и пунктир там, где уровень сдвинула не работа. */ line: string; dash: string; area: string }
export interface Frame { left: number; right: number; top: number; bottom: number }
/** Уровень меньше десяти делений не растягиваем: шаг в единицу не должен выглядеть скачком. */
const RANGE = 10;

/** Высоты линии на отрезке: точки на нём и уровень, с которым линия в него входит. */
const heights = (dots: readonly Drawn[], from: number, to: number): number[] => {
  const enter = dots.filter((d) => d.x < from).at(-1);
  return [...(enter ? [enter] : []), ...dots.filter((d) => d.x >= from && d.x <= to)].map((d) => d.y);
};
/** Высота подписи у края: выше всей линии, над которой стоит число. */
export const above = (dots: readonly Drawn[], own: Drawn, from: number, to: number): number => Math.min(own.y, ...heights(dots, from, to)) - 11;

/** Число у края: ширина цифры, высота и просвет до линии. */
const DIGIT = 8;
const TALL = 9;
const AIR = 5;
/** Дальше этого число уже не читается как подпись точки. */
const FAR = 30;
/** Где стоит нынешний уровень: ближайшее к точке место, где линия не проходит сквозь число. Сначала над точкой, потом слева от неё. */
export function nowLabel(dots: readonly Drawn[], w: number, level: number): { x: number; y: number } {
  const own = dots.at(-1)!;
  const wide = String(level).length * DIGIT;
  const free = (p: { x: number; y: number }): boolean => dots.every((d, i) => {
    const [l, r, t, b] = [p.x - wide - AIR, p.x + AIR, p.y - TALL - AIR, p.y + AIR];
    const next = dots[i + 1];
    const flat = d.y > t && d.y < b && d.x < r && (next?.x ?? w) > l;
    const step = next !== undefined && next.x > l && next.x < r && Math.min(d.y, next.y) < b && Math.max(d.y, next.y) > t;
    return !flat && !step;
  });
  const beside = own.x > w - FAR ? dots.slice(1).reverse().filter((d) => own.x - d.x < FAR).map((d) => ({ x: d.x - (d === own ? 10 : 7), y: own.y + 4 })) : [];
  return [{ x: w, y: own.y - 11 }, ...beside].find(free) ?? { x: w, y: above(dots, own, w - wide - AIR, w) };
}

export function draw(dots: readonly Dot[], f: Frame, now: number): Line {
  const start = dots[0]!.before ? now - SHOWN_DAYS * DAY : Date.parse(dots[0]!.at);
  const days = Math.max(1, between(start, now));
  const levels = dots.map((d) => d.to);
  const [lo, hi] = [Math.min(...levels), Math.max(...levels)];
  const span = Math.max(RANGE, hi - lo);
  const base = Math.max(0, lo - (span - (hi - lo)) / 2);
  const xs = dots.map((d, i) => (i === 0 ? f.left : f.left + (Math.min(days, between(start, Date.parse(d.at))) / days) * (f.right - f.left)));
  // Всё за один день: начало слева, нынешний уровень справа.
  if (dots.length === 2 && xs[1] === f.left) xs[1] = between(start, now) === 0 ? f.right : f.left + 2 * NEAR;
  for (let i = 1; i < xs.length; i++) xs[i] = Math.min(f.right, Math.max(xs[i]!, xs[i - 1]! + (i === 1 ? NEAR : 0)));
  const drawn = dots.map((d, i): Drawn => ({ x: xs[i]!, y: f.bottom - ((d.to - base) / span) * (f.bottom - f.top), shown: false }));
  const end = drawn.at(-1)!;
  let near = -Infinity;
  drawn.forEach((d, i) => {
    if (dots[i]!.before) return;
    if (i === 0 || d === end || (d.x - near >= NEAR && end.x - d.x >= NEAR)) { d.shown = true; near = d.x; }
  });
  let line = `M${drawn[0]!.x} ${drawn[0]!.y}`;
  let dash = '';
  let area = `M${drawn[0]!.x} ${f.bottom}V${drawn[0]!.y}`;
  drawn.slice(1).forEach((d, i) => {
    const was = drawn[i]!;
    line += `H${d.x}`;
    if (dots[i + 1]!.own) line += `V${d.y}`;
    else { dash += `M${d.x} ${was.y}V${d.y}`; line += `M${d.x} ${d.y}`; }
    area += `H${d.x}V${d.y}`;
  });
  return { dots: drawn, line: `${line}H${f.right}`, dash, area: `${area}H${f.right}V${f.bottom}Z` };
}

const statsOf = (items: readonly PathItem[]): string => STATS.filter((s) => items.some((x) => statOf(x.check) === s)).map((s) => STAT_NAMES[s]).join(', ');
const said = (what: string, items: readonly PathItem[]): string => { const s = statsOf(items); return s ? `${what}: ${s}` : what; };

/** Одинокая точка. `few` — ответов мало: числа не называем. */
export const lone = (d: Pick<Dot, 'at' | 'from' | 'to'>, few: boolean, now: number): string => { const when = day(d.at, now); return few ? (d.from === null ? P.few : P.fewSince)(when) : (d.from === null ? P.begun : P.since)(when, d.to); };

/** Что показать у точки: «3 декабря: 17 → 13» и отчего. Работу и остальное называем по отдельности. */
export function dotText(d: Dot, now: number): { title: string; lines: string[] } {
  const when = big(day(d.at, now));
  if (d.from === null) return { title: P.from(when, d.to), lines: [] };
  const scale = d.steps.at(-1)!.scale;
  const items = d.steps.flatMap((s) => s.items);
  const own = items.filter((x) => x.own);
  const rest = items.filter((x) => !x.own);
  const lines: string[] = [];
  if (d.steps.some((s) => s.note === NOTES.scale)) lines.push(`${P.scaled}. ${P.apart}`);
  // Другой набор проверок двигает линию сам по себе: называем его отдельно и первым.
  const staged = d.steps.findLast((s) => s.stage);
  if (staged) lines.push(`${P.staged(noteText(staged.note, staged.stage))}. ${P.apart}`);
  if (own.length > 0) {
    const names = [...new Set(d.steps.filter((s) => s.items.some((x) => x.own)).map((s) => (s.title === '' ? P.work : s.title === s.note ? noteText(s.title) : P.task(s.title))))];
    lines.push(said(names.join(', '), own));
  }
  if (rest.length > 0) {
    const way = Math.sign(rest.reduce((a, x) => a + pull(x, { from: d.from, ...(scale ? { scale } : {}) }), 0));
    const { causes, wait } = headline({ from: d.from / 10, to: d.from / 10 + way, items: rest, ...(scale ? { scale } : {}) });
    lines.push(`${said(big(wait ? T.why.wait : [...new Set(causes.map((c) => T.why.main[c]))].join(T.why.and)), rest)}. ${P.apart}`);
  }
  else if (own.length > 0 && !items.some((x) => x.from === 'na' || x.to === 'na') && !d.steps.every((s) => s.stage !== undefined || s.note === NOTES.scale || whole(s))) lines.push(`${P.first}. ${P.apart}`);
  if (lines.length === 0) lines.push([...new Set(d.steps.map((s) => noteText(s.note, s.stage)))].join(', '));
  return { title: d.from === d.to ? P.same(when, d.to) : P.move(when, d.from, d.to), lines };
}

/** С какого дня молчание о проверке и об отсутствии роста становится новостью. */
const LONG = 14 * DAY;
const WEEK = 7 * DAY;
/** Самый короткий месяц: «за 29 дней» точнее, но читается как другая мера. */
const NEARLY = 28;
/** Последняя проверка любого рода: оценка, задание или испытание. Сорванная не в счёт. */
export const checkedAt = (h: Pick<HeroView, 'assessedAt' | 'runs' | 'trials'>): string | null => (h.assessedAt === null ? null : [h.assessedAt, ...h.runs.filter((r) => r.stats.length > 0).map((r) => r.at), ...h.trials.map((t) => t.at)].reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a)));
/** Строка под уровнем: прогресс, а если его нет — почему. */
export function growthText(h: Pick<HeroView, 'growth' | 'path' | 'assessedAt' | 'runs' | 'trials'>, now = Date.now()): { text: string; kind: 'up' | 'down' | 'still' | 'date' } | null {
  const seen = checkedAt(h);
  if (seen === null) return null;
  const { sum, days, grewAt } = h.growth;
  if (sum !== 0) return { text: P.sum(sum, days >= NEARLY ? P.month : days === 1 ? P.oneDay : plural(days, ...T.units.days)), kind: sum > 0 ? 'up' : 'down' };
  const checked = now - Date.parse(seen);
  if (checked > LONG) return { text: P.unchecked(sinceText(checked)), kind: 'still' };
  const since = grewAt ?? h.path[0]?.at;
  if (since !== undefined && now - Date.parse(since) >= WEEK) return { text: P.still(sinceText(now - Date.parse(since))), kind: 'still' };
  return { text: small(T.hero.checkedAt(day(seen, now))), kind: 'date' };
}

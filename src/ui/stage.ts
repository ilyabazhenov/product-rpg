import type { HeroView } from '../contract/state.ts';

/** Поля ряда по бокам, промежуток между героями и сколько неба над самым высоким. */
const SIDE = 24, GAP = 4, SKY = 24;
/** Уже этого подпись не читается, а при такой ширине и шире «72 из 100, проверено 61%» стоит в одну строку. */
const NARROW = 136, WIDE = 188;
/** Клетка сетки: герой и текст рядом. */
const CELL = 250, SMALL = 0.31;
/** Высота рисунка к его ширине. */
const RATIO = 326 / 290;
/** Больше рядов сетка сама не показывает: задания уехали бы вниз. */
const ROWS = 2;

/** Рост героя — его уровень из 100, а не сравнение с соседями. Неизученный стоит самым маленьким: первая оценка его только вырастит. */
export const tallOf = (hero: Pick<HeroView, 'level'>): number => 132 + 1.12 * (hero.level.level ?? 0);

export type Stage =
  /** `k` — во сколько раз все меньше обычного, `col` — ширина места; `null` — у каждого своя. */
  | { as: 'row'; k: number; col: number | null; pic: number }
  /** `shown` — сколько героев видно, пока не попросят всех. */
  | { as: 'grid'; k: number; cols: number; shown: number };

/** Как встать отряду, чтобы видно было всех без прокрутки вбок: обычный ряд, ряд поменьше, а не влезли и так — сетка. */
export function stageOf(width: number, talls: readonly number[]): Stage {
  const n = talls.length;
  const room = width - SIDE - GAP * (n - 1);
  const top = Math.max(...talls);
  const row = (k: number, col: number | null): Stage => ({ as: 'row', k, col, pic: Math.ceil(top * k * RATIO) + SKY });
  if (talls.reduce((a, t) => a + Math.max(WIDE, t), 0) <= room) return row(1, null);
  const col = Math.floor(room / n);
  if (col >= NARROW) return row(Math.min(1, col / top), col);
  const cols = Math.max(1, Math.floor((width - SIDE + GAP) / (CELL + GAP)));
  return { as: 'grid', k: SMALL, cols, shown: Math.min(n, cols * ROWS) };
}
/** Подпись в таком месте идёт в столбик. */
export const isTight = (s: Stage): boolean => s.as === 'row' && s.col !== null && s.col < WIDE;

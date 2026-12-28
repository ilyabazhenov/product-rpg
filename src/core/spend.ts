import { peakShare, priceAt, type Price, type PriceRow, type Service } from './prices.ts';

/** `own` — модель на этом Mac или в своей сети: за неё не платят. */
export const PAYS = ['subscription', 'key', 'own'] as const;
export type Pays = (typeof PAYS)[number];

/** Токены: `cached` — сколько из `input` взято из кэша, null — не сказано. */
export interface Tokens { input: number; output: number; cached: number | null }
/** Что записано о запуске. */
export interface Spent extends Omit<Tokens, 'cached'> {
  /** Начало и сколько шёл, мс. */
  at: number; ms: number;
  usd: number | null;
  turns?: number | null;
  cached?: number | null;
  /** За эти токены сумму не назвали, хотя за остальные назвали. */
  unpriced?: Tokens;
  /** Сколько входа пришло без сведений о кэше, хотя у остального они есть. */
  uncounted?: number;
}
export interface Payer {
  pays: Pays;
  /** Чьи цены брать; null — сервиса в таблице нет. */
  service: Service | null;
  /** Имена модели, от точного к тому, что выбирал человек. */
  models: readonly string[];
  /** Исполнитель кладёт в кэш всё, что взял не оттуда: такой вход дороже обычного. */
  writes?: boolean;
  /** Цена, которую вписал человек. */
  own?: Price | null;
}
/** Почему суммы нет: цены модели не знаем; сервис молчит о кэше или назвал невозможное; не назвал токены вовсе. */
export type Unknown = 'model' | 'cache' | 'tokens';
/** `low` — сумма известна не вся, на деле больше. */
export interface Cost { usd: number | null; why?: Unknown; low?: true }

/** Модель хоть раз ответила. Токены при этом могли и не назвать. */
export const isPaid = (s: Pick<Spent, 'input' | 'output' | 'turns'>): boolean => s.input + s.output > 0 || (s.turns ?? 0) > 0;

function byPrice(t: Tokens, s: Spent, p: Payer, rows?: readonly PriceRow[]): Cost {
  if (t.input + t.output === 0) return { usd: null, why: 'tokens' };
  const row = p.own || !p.service ? null : p.models.map((m) => priceAt(p.service!, m, s.at, rows)).find((x) => x !== null) ?? null;
  const price: Price | null = p.own ?? row;
  if (!price) return { usd: null, why: 'model' };
  const hit = price.cached ?? price.input;
  const miss = p.writes && row?.write !== undefined ? row.write : price.input;
  if (t.cached !== null && t.cached > t.input) return { usd: null, why: 'cache' };
  if (t.cached === null && t.input > 0 && hit !== miss) return { usd: null, why: 'cache' };
  const cached = t.cached ?? 0;
  const times = row?.peak ? 1 + peakShare(s.at, s.ms) * (row.peak - 1) : 1;
  return { usd: ((cached * hit + (t.input - cached) * miss + t.output * price.output) / 1e6) * times };
}

/** Во что обошёлся запуск. Сумма исполнителя главнее своей цены, своя — главнее таблицы. */
export function costOf(s: Spent, p: Payer, rows?: readonly PriceRow[]): Cost {
  if (p.pays === 'own') return { usd: 0 };
  if (s.usd === null) return byPrice({ input: s.input, output: s.output, cached: s.uncounted ? null : s.cached ?? null }, s, p, rows);
  if (!s.unpriced) return { usd: s.usd };
  const rest = byPrice(s.unpriced, s, p, rows);
  return rest.usd === null ? { usd: s.usd, low: true } : { usd: s.usd + rest.usd };
}

/** День по часам этого Mac: 2026-12-28. */
export const isoDay = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export interface Total { runs: number; tokens: number; /** Сумма того, что известно. null — не известно ничего. */ usd: number | null; /** Сколько запусков в сумму не вошли. */ unknown: number; low: boolean }
export const totalOf = (list: readonly (Cost & Omit<Tokens, 'cached'>)[]): Total => ({
  runs: list.length, tokens: list.reduce((n, x) => n + x.input + x.output, 0),
  usd: list.some((x) => x.usd !== null) ? list.reduce((n, x) => n + (x.usd ?? 0), 0) : null,
  unknown: list.filter((x) => x.usd === null).length, low: list.some((x) => x.low),
});
/** Разложить по ключу, порядок сохраняем. */
export function groupBy<T>(list: readonly T[], key: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of list) { const k = key(x); const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); }
  return [...m];
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Spending, SpendRun } from '../contract/state.ts';
import { groupBy, isoDay, totalOf, type Total, type Unknown } from '../core/spend.ts';
import { decimal, locale } from '../lang/index.ts';
import { messageOf, useApp } from './app.ts';
import { big, day, plural, tokensText, type PartNote } from './format.ts';
import { T } from './texts.ts';

const S = T.spend;

/** `value: null` — ещё считаем; `error` — не вышло совсем. */
export interface Counted { value: Spending | null; error: string | null; again(): void }
/** Расход спрашиваем, когда он мог измениться: закончилась работа, удалили героя, вписали цену. Прежний ответ до нового остаётся на экране. */
export function useSpending(): Counted {
  const { state } = useApp();
  const [now, setNow] = useState<Omit<Counted, 'again'>>({ value: null, error: null });
  const last = useRef(0);
  const again = useCallback((): void => {
    const mine = last.current += 1;
    const put = (x: Omit<Counted, 'again'>): void => { if (mine === last.current) setNow(x); };
    window.prpg.call('spending').then((value) => put({ value, error: null }), (e: unknown) => put({ value: null, error: messageOf(e) }));
  }, []);
  const mark = JSON.stringify([state.jobs.map((j) => j.id), state.heroes.map((h) => [h.id, h.name]), state.settings.prices, state.settings.apis.length]);
  useEffect(again, [again, mark]);
  useEffect(() => () => { last.current += 1; }, []);
  return { ...now, again };
}

/** Подписку и деньги не складываем. Своя модель стоит ноль, поэтому она рядом с ключами. */
export type Purse = 'subscription' | 'key';
export type Metric = 'usd' | 'tokens';
export const purseOf = (r: Pick<SpendRun, 'pays'>): Purse => (r.pays === 'subscription' ? 'subscription' : 'key');

export const usd = (n: number): string => (n > 0 && n < 0.01 ? S.cent : `$${n >= 1000 ? Math.round(n).toLocaleString(locale()) : decimal(n.toFixed(2)).replace(/^0[.,]00$/, '0')}`);
type Sum = Pick<Total, 'usd' | 'low'>;
/** «≈ $7,42», «не меньше $7,42», «цена неизвестна». Бесплатно — только когда платить было не за что. */
export function sumText(t: Sum, runs: readonly Pick<SpendRun, 'pays'>[]): string {
  if (t.usd === null) return S.unknown;
  // Известна только часть, и она около нуля: «$0» было бы неправдой.
  if (t.low) return t.usd < 0.01 ? S.partly : S.least(usd(t.usd));
  if (t.usd === 0) return runs.every((r) => r.pays === 'own') ? S.free : usd(0);
  return t.usd < 0.01 ? usd(t.usd) : S.about(usd(t.usd));
}

const WHYS: readonly Unknown[] = ['cache', 'model', 'tokens'];
/** Почему у части проверок нет суммы. */
export const whyText = (runs: readonly SpendRun[]): string => WHYS.flatMap((w) => { const n = runs.filter((r) => r.usd === null && r.why === w).length; return n > 0 ? [S.why[w](n, n === runs.length)] : []; }).join('. ');

export const PERIOD = 30;
export interface Day { day: string; at: Date; runs: SpendRun[]; total: Total }
/** Последние 30 дней подряд, и пустые тоже. Дни считаем по календарю: в день перевода часов суток не 24 часа. */
export function lastDays(runs: readonly SpendRun[], now = Date.now()): Day[] {
  const by = new Map(groupBy(runs, (r) => r.day));
  const t = new Date(now);
  return Array.from({ length: PERIOD }, (_, i) => {
    const at = new Date(t.getFullYear(), t.getMonth(), t.getDate() - (PERIOD - 1 - i), 12);
    const list = by.get(isoDay(at.getTime())) ?? [];
    return { day: isoDay(at.getTime()), at, runs: list, total: totalOf(list) };
  });
}
/** «Сегодня», «22 декабря»: дню хватает полудня. */
export const dayName = (iso: string, now = Date.now()): string => big(day(`${iso}T12:00`, now));

/** Круглые деления шкалы: три-четыре от нуля, верхнее не ниже самого высокого столбика. */
export function ticksOf(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 3;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * ten).find((s) => Math.ceil(max / s - 1e-9) <= 4)!;
  return Array.from({ length: Math.max(2, Math.ceil(max / step - 1e-9) + 1) }, (_, i) => Number((i * step).toPrecision(6)));
}
export const tickText = (n: number, metric: Metric): string => (metric === 'tokens' ? tokensText(n, false) : `$${decimal(String(n))}`);

export const runsText = (n: number): string => plural(n, ...S.runForms);
/** «≈ $0,43 по ключу без 7 проверок». Проверки здесь оплачены одинаково. */
export function paidText(list: readonly SpendRun[]): string {
  const t = totalOf(list);
  const text = sumText(t, list);
  if (list.length === 0 || t.usd === null || text === S.free) return list.length === 0 ? '' : text;
  const by = purseOf(list[0]!) === 'key' ? S.byKey : S.byPrices;
  return text === S.partly ? S.partlyBy(by) : `${text} ${by}${t.unknown > 0 ? ` ${S.less(plural(t.unknown, ...S.withoutForms))}` : ''}`;
}
/** День в «Истории» героя: «≈ $5,10 по ценам API, ≈ $0,43 по ключу, 34 млн токенов». Подписка и ключ отдельно: складывать их нельзя. */
export function dayText(runs: readonly SpendRun[]): string {
  const { tokens } = totalOf(runs);
  return [...(['subscription', 'key'] as const).map((p) => paidText(runs.filter((r) => purseOf(r) === p))), tokens > 0 ? tokensText(tokens) : ''].filter(Boolean).join(', ');
}
/** «без 7 проверок: их цена неизвестна». */
export const withoutText = (n: number): string => S.without(plural(n, ...S.withoutForms), n === 1);

/** Под названием раздела — токены, а не деньги: подписку с ключом складывать нельзя. */
export function spendNote({ value, error }: Pick<Counted, 'value' | 'error'>, now = Date.now()): PartNote | null {
  const N = T.settings.note;
  if (error !== null) return { text: N.spentUnread, tone: 'bad' };
  if (!value) return null;
  if (value.runs.length === 0) return { text: N.spentNever };
  const today = isoDay(now);
  const { tokens } = totalOf(value.runs.filter((r) => r.day === today));
  return { text: tokens > 0 ? N.spent(tokensText(tokens)) : N.spentNot };
}

/** Число из поля: запятая или точка. null — не число или вне пределов. */
export function priceNumber(text: string): number | null {
  const t = text.trim().replace(',', '.');
  const n = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  return n <= 10_000 ? n : null;
}

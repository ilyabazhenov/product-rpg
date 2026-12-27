import { describe, expect, it } from 'vitest';
import { peakShare, priceAt, serviceOf, type PriceRow } from '../src/core/prices.ts';
import { paysOf } from '../src/app/spend.ts';
import type { ApiLink } from '../src/contract/state.ts';
import { costOf, groupBy, isPaid, totalOf, type Payer, type Spent } from '../src/core/spend.ts';
import { addUsage, NO_USAGE, type Usage } from '../src/runners/types.ts';

const HOUR = 3_600_000;
/** Среда. */
const at = (time: string, day = '2026-12-23'): number => Date.parse(`${day}T${time}:00Z`);
const spent = (more: Partial<Spent> = {}): Spent => ({ at: at('12:00'), ms: HOUR, input: 1_000_000, output: 100_000, usd: null, cached: 900_000, ...more });
const deepseek: Payer = { pays: 'key', service: 'deepseek', models: ['deepseek-flash'] };
const claude: Payer = { pays: 'subscription', service: 'anthropic', models: ['opus'], writes: true };
const FLAT = 0.9 * 0.003 + 0.1 * 0.15 + 0.1 * 0.6;
const usd = (s: Spent, p: Payer, rows?: readonly PriceRow[]): number => costOf(s, p, rows).usd!;

describe('стоимость запуска', () => {
  it('сумма исполнителя главнее своей цены, своя — главнее таблицы', () => {
    const own = { input: 1, output: 2 };
    expect(costOf(spent({ usd: 3 }), { ...deepseek, own })).toEqual({ usd: 3 });
    expect(usd(spent(), { ...deepseek, own })).toBeCloseTo(1.2);
    expect(usd(spent(), deepseek)).toBeCloseTo(FLAT);
  });
  it('Claude Code: вход мимо кэша стоит как запись в кэш, а имя бывает коротким, с датой и с пометкой', () => {
    const want = 0.9 * 0.2 + 0.1 * 5 + 0.1 * 20;
    for (const m of ['opus', 'opus[1m]', 'claude-opus-5-6', 'claude-opus-5-6-20261201']) expect(usd(spent(), { ...claude, models: [m] })).toBeCloseTo(want);
    expect(usd(spent(), { ...claude, models: ['незнакомая', 'opus'] })).toBeCloseTo(want);
  });
  it('своя модель бесплатна, даже если токенов не назвали', () => {
    expect(costOf(spent({ input: 0, output: 0, turns: 2 }), { pays: 'own', service: null, models: ['qwen'] })).toEqual({ usd: 0 });
  });
  it('чего не знаем, то не выдумываем', () => {
    expect(costOf(spent(), { ...deepseek, models: ['новая'] })).toEqual({ usd: null, why: 'model' });
    expect(costOf(spent(), { ...deepseek, service: null })).toEqual({ usd: null, why: 'model' });
    expect(costOf(spent({ cached: null }), deepseek)).toEqual({ usd: null, why: 'cache' });
    expect(costOf(spent({ uncounted: 5 }), deepseek)).toEqual({ usd: null, why: 'cache' });
    expect(costOf(spent({ cached: 1_000_001 }), deepseek)).toEqual({ usd: null, why: 'cache' });
    expect(costOf(spent({ input: 0, output: 0, turns: 3 }), deepseek)).toEqual({ usd: null, why: 'tokens' });
  });
  it('своя цена без цены кэша считает и там, где сервис о кэше молчит', () => {
    expect(usd(spent({ cached: null }), { ...deepseek, own: { input: 1, output: 2 } })).toBeCloseTo(1.2);
    expect(costOf(spent({ cached: null }), { ...deepseek, own: { input: 1, cached: 0.1, output: 2 } })).toEqual({ usd: null, why: 'cache' });
  });
  it('вопросы без суммы досчитываем, а не вышло — говорим, что сумма неполная', () => {
    const s = spent({ usd: 3, unpriced: { input: 1_000_000, output: 100_000, cached: 900_000 } });
    expect(usd(s, claude)).toBeCloseTo(3 + 0.18 + 0.5 + 2);
    expect(costOf(s, { ...claude, models: ['новая'] })).toEqual({ usd: 3, low: true });
  });
  it('новая цена не меняет прошлые дни', () => {
    const row = priceAt('deepseek', 'deepseek-v4-pro', 0)!;
    const rows: PriceRow[] = [{ ...row, since: '2026-12-25', input: 100 }, row];
    expect(priceAt('deepseek', 'deepseek-v4-pro', at('23:59', '2026-12-24'), rows)!.input).toBe(row.input);
    expect(priceAt('deepseek', 'deepseek-v4-pro', at('00:00', '2026-12-25'), rows)!.input).toBe(100);
  });
  it('сервис узнаём по точному имени узла', () => {
    expect(serviceOf('api.deepseek.com')).toBe('deepseek');
    for (const h of ['deepseek.com.example.org', 'openrouter.ai', 'constructor']) expect(serviceOf(h)).toBeNull();
  });
});

describe('часы пик DeepSeek', () => {
  it('в пик вдвое дороже, вне пика и в выходной — обычная цена', () => {
    expect(usd(spent({ at: at('02:00') }), deepseek)).toBeCloseTo(2 * FLAT);
    expect(usd(spent({ at: at('04:00') }), deepseek)).toBeCloseTo(FLAT);
    expect(usd(spent({ at: at('02:00', '2026-12-26') }), deepseek)).toBeCloseTo(FLAT);
  });
  it('на границе считаем долю времени', () => {
    expect(peakShare(at('03:30'), HOUR)).toBeCloseTo(0.5);
    expect(peakShare(at('00:00'), 24 * HOUR)).toBeCloseTo(7 / 24);
    expect(peakShare(at('23:00', '2026-12-27'), 3 * HOUR)).toBeCloseTo(1 / 3);
    expect(peakShare(at('01:00'), 0)).toBe(1);
    expect(peakShare(at('10:00'), 0)).toBe(0);
  });
});

describe('сложение', () => {
  it('без цены — в счёте, но не в сумме, и по дням их столько же, сколько всего', () => {
    const one = { input: 10, output: 1 };
    const list = [{ ...one, day: 'a', usd: 1 }, { ...one, day: 'a', usd: null }, { ...one, day: 'b', usd: null }, { ...one, day: 'c', usd: 2, low: true as const }];
    expect(totalOf(list)).toEqual({ runs: 4, tokens: 44, usd: 3, unknown: 2, low: true });
    const days = groupBy(list, (x) => x.day).map(([, l]) => totalOf(l));
    expect(days.map((d) => d.usd)).toEqual([1, null, 2]);
    expect(days.reduce((n, d) => n + d.unknown, 0)).toBe(totalOf(list).unknown);
  });
  it('проверка — это запуск, где модель ответила', () => {
    expect([{ input: 0, output: 0 }, { input: 0, output: 0, turns: 1 }, { input: 5, output: 0, turns: null }].map(isPaid)).toEqual([false, true, true]);
  });
});

describe('что запоминаем о расходе', () => {
  const u = (input: number, usd: number | null, cached: number | null): Usage => ({ input, output: 1, usd, turns: 1, cached });
  const sum = (...l: Usage[]): Usage => l.reduce(addUsage, NO_USAGE);
  it('всё названо — лишних полей нет', () => {
    expect(sum(u(10, 1, 4), u(10, 2, 0))).toEqual({ input: 20, output: 2, usd: 3, turns: 2, cached: 4 });
    expect(sum(u(10, null, null), u(10, null, null))).toEqual({ input: 20, output: 2, usd: null, turns: 2, cached: null });
  });
  it('у части нет суммы: помним её токены, в каком бы порядке ни пришли', () => {
    const want = { input: 30, output: 3, usd: 1, turns: 3, cached: 9, unpriced: { input: 20, output: 2, cached: 5 } };
    for (const l of [[u(10, 1, 4), u(10, null, 2), u(10, null, 3)], [u(10, null, 2), u(10, null, 3), u(10, 1, 4)]]) expect(sum(...l)).toEqual(want);
    expect(addUsage(sum(u(10, 1, 4), u(10, null, 2)), sum(u(10, null, 3)))).toEqual(want);
  });
  it('у части нет сведений о кэше: помним, у скольких', () => {
    expect(sum(u(10, null, 4), u(7, null, null))).toMatchObject({ cached: 4, uncounted: 7 });
    expect(sum(u(10, 1, 4), u(7, null, null), u(3, null, 3))).toMatchObject({ unpriced: { input: 10, output: 2, cached: null }, uncounted: 7 });
  });
  it('чем платим: подписка, ключ, своя модель, а не знаем — молчим', () => {
    const link = (id: string, url: string, key: boolean): ApiLink => ({ id: id as ApiLink['id'], name: id, url, model: 'm', key });
    const c = { settings: { apis: [link('api-key', 'https://api.deepseek.com', true), link('api-own', 'http://localhost:11434/v1', false), link('api-lock', 'http://localhost:4000/v1', true), link('api-open', 'https://example.org', false)] }, runnerViews: [{ id: 'claude', pays: 'subscription' }, { id: 'codex', pays: null }] } as unknown as Parameters<typeof paysOf>[0];
    const of = (runner: string): unknown => paysOf(c, { runner: runner as 'claude', model: 'm', effort: 'high' }).pays;
    expect(['claude', 'codex', 'api-key', 'api-own', 'api-lock', 'api-open', 'api-gone'].map(of)).toEqual(['subscription', undefined, 'key', 'own', 'key', 'key', undefined]);
    expect(paysOf(c, null)).toEqual({});
  });
});

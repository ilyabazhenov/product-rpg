import { expect, it } from 'vitest';
import type { RunRecord, SpendRun } from '../src/contract/state.ts';
import { groupBy, isoDay, totalOf } from '../src/core/spend.ts';
import { tokensText } from '../src/ui/format.ts';
import { costText } from '../src/ui/history.ts';
import { dayText, lastDays, priceNumber, spendNote, sumText, ticksOf, tickText, usd, whyText, withoutText } from '../src/ui/spend.ts';

const NOW = new Date(2026, 11, 28, 15).getTime();
const spent = (id: string, more: Partial<SpendRun> = {}): SpendRun => ({ id, hero: { id: 'h', name: 'Демо' }, at: '2026-12-28T10:00:00.000Z', day: '2026-12-28', pays: 'subscription', runner: 'claude', model: 'opus', input: 900, output: 100, cached: 0, usd: 1, ...more });

it('суммы: примерно, не меньше, бесплатно и неизвестно — разные слова', () => {
  const say = (n: number | null, low = false, pays: SpendRun['pays'] = 'key') => sumText({ usd: n, low }, [{ pays }]);
  expect([say(7.42), say(7.42, true), say(0.004), say(0), say(0, false, 'own'), say(null)]).toEqual(['≈ $7,42', 'не меньше $7,42', 'меньше $0,01', '$0', 'бесплатно', 'цена неизвестна']);
  // Назвали почти ноль и не за всё: ни «$0», ни «не меньше меньше».
  expect([say(0, true), say(0.004, true)]).toEqual(['сумма известна не вся', 'сумма известна не вся']);
  // Одна бесплатная не делает бесплатным день, где за остальное заплачено.
  expect(sumText({ usd: 0, low: false }, [{ pays: 'own' }, { pays: 'key' }])).toBe('$0');
  expect(usd(1234.5).replace(/\s/g, ' ')).toBe('$1 235');
  expect([withoutText(1), withoutText(2), withoutText(10)]).toEqual(['без 1 проверки: её цена неизвестна', 'без 2 проверок: их цена неизвестна', 'без 10 проверок: их цена неизвестна']);
});

it('токены: миллиарды, и 999,9 млн не превращаются в «1000 млн»', () => {
  expect([2_900_000_000, 999_900_000, 14_000_000_000, 9_960_000, 1_300_000, 999_700].map((n) => tokensText(n))).toEqual(['2,9 млрд токенов', '1 млрд токенов', '14 млрд токенов', '10 млн токенов', '1,3 млн токенов', '1 млн токенов']);
});

it('тридцать дней подряд, и пустые тоже; день перевода часов не теряется и не двоится', () => {
  const days = lastDays([spent('a'), spent('b', { day: '2026-11-29' }), spent('old', { day: '2026-11-28' })], NOW);
  expect([days.length, days[0]!.day, days.at(-1)!.day]).toEqual([30, '2026-11-29', '2026-12-28']);
  expect(days.filter((d) => d.runs.length > 0).map((d) => d.runs.map((r) => r.id))).toEqual([['b'], ['a']]);
  for (const t of [new Date(2026, 2, 30, 0, 5), new Date(2026, 10, 2, 23, 55)]) expect(new Set(lastDays([], t.getTime()).map((d) => d.day)).size).toBe(30);
});

it('шкала круглая, верхнее деление не ниже столбика, делений немного', () => {
  expect([ticksOf(114.8), ticksOf(18.5), ticksOf(0.07), ticksOf(0)]).toEqual([[0, 50, 100, 150], [0, 5, 10, 15, 20], [0, 0.02, 0.04, 0.06, 0.08], [0, 1]]);
  for (let n = 0.003; n < 3e9; n *= 1.7) { const t = ticksOf(n); expect(t.at(-1)!).toBeGreaterThanOrEqual(n * 0.999999); expect(t.length).toBeLessThanOrEqual(5); }
  expect([tickText(2.5, 'usd'), tickText(0, 'usd'), tickText(60_000_000, 'tokens'), tickText(0, 'tokens')]).toEqual(['$2,5', '$0', '60 млн', '0']);
});

it('почему нет цены — по каждой причине отдельно', () => {
  const no = (id: string, why: NonNullable<SpendRun['why']>) => spent(id, { usd: null, why });
  expect(whyText([spent('a'), no('b', 'cache'), no('c', 'cache')])).toBe('У 2 сервис не сказал, сколько взято из кэша');
  expect(whyText([no('a', 'model')])).toBe('Цены модели в программе нет');
  expect(whyText([no('a', 'model'), no('b', 'tokens')])).toBe('У 1 цены модели в программе нет. У 1 сервис не назвал токены');
  expect(whyText([spent('a')])).toBe('');
});

it('подпись раздела — токены за сегодня: подписку с ключом не складываем', () => {
  const say = (runs: SpendRun[]) => spendNote({ value: { runs, missing: [] }, error: null }, NOW)?.text;
  expect([say([]), say([spent('a', { day: '2026-12-27' })]), say([spent('a', { input: 3_300_000, output: 100_000 }), spent('b', { day: '2026-12-27' })])]).toEqual(['проверок ещё не было', 'сегодня проверок не было', 'сегодня 3,4 млн токенов']);
  expect(spendNote({ value: null, error: null })).toBeNull();
  expect(spendNote({ value: null, error: 'x' })).toEqual({ text: 'Не посчитан', tone: 'bad' });
});

it('«История»: день считает подписку и ключ отдельно, неизвестное называет', () => {
  const key = { pays: 'key' as const, runner: 'api-1' as const };
  expect(dayText([])).toBe('');
  expect(dayText([spent('a', { usd: 5.1, input: 2_000_000 }), spent('b', { ...key, usd: 0.43 })])).toBe('≈ $5,10 по ценам API, ≈ $0,43 по ключу, 2 млн токенов');
  expect(dayText([spent('a', { ...key, usd: 2.34 }), spent('b', { ...key, usd: null, why: 'cache' })])).toBe('≈ $2,34 по ключу без 1 проверки, 2 тыс. токенов');
  expect(dayText([spent('a', { ...key, usd: null, why: 'model' })])).toBe('цена неизвестна, 1 тыс. токенов');
  expect(dayText([spent('a', { usd: 5.1 }), spent('b', { ...key, usd: 0.001, low: true })])).toBe('≈ $5,10 по ценам API, по ключу сумма известна не вся, 2 тыс. токенов');
  expect(dayText([spent('a', { ...key, pays: 'own', usd: 0 })])).toBe('бесплатно, 1 тыс. токенов');
});

it('семьдесят проверок и старая оценка: день в «Истории» и в «Расходе» — одна сумма, и она складывается из проверок', () => {
  const runs = [...Array.from({ length: 70 }, (_, i) => spent(`r${i}`, { usd: 0.11 + i / 100 })), spent('old', { usd: 18.4 })];
  const inList = totalOf(groupBy(runs, (r) => r.day)[0]![1]);
  const inChart = lastDays(runs, NOW).at(-1)!.total;
  expect(inChart).toEqual(inList);
  expect(inList.usd).toBeCloseTo(runs.reduce((n, r) => n + totalOf([r]).usd!, 0));
  expect(dayText(runs)).toContain(sumText(inList, runs));
});

it('раскрытая проверка берёт цену из «Расхода», когда исполнитель её не назвал', () => {
  const run: RunRecord = { id: 'a', reason: 'assess', at: new Date(NOW).toISOString(), ms: 5, by: { runner: 'api-1', model: 'm', effort: 'default' }, stats: ['ui'], input: 940, output: 10, usd: null };
  const key = { pays: 'key' as const, runner: 'api-1' as const, day: isoDay(NOW) };
  const say = (r: RunRecord, s?: SpendRun) => costText(r, [], s);
  expect(say(run, spent('a', { ...key, usd: 0.43 }))).toBe('Отвечала модель m. Прочитано 940 токенов. ≈ $0,43 по ключу');
  expect(say(run, spent('a', { ...key, usd: null, why: 'cache' }))).toBe('Отвечала модель m. Прочитано 940 токенов. Цена неизвестна. Сервис не сказал, сколько взято из кэша');
  expect(say(run, spent('a', { ...key, pays: 'own', usd: 0 }))).toBe('Отвечала модель m. Прочитано 940 токенов. Бесплатно');
  // Сервис назвал сумму не за всё: одна она была бы неправдой.
  expect(say({ ...run, usd: 2, unpriced: { input: 5, output: 1, cached: null } }, spent('a', { ...key, usd: 2, low: true }))).toContain('Не меньше $2,00 по ключу');
  expect(say({ ...run, usd: 2 }, spent('a', { ...key, usd: 2 }))).toContain('$2,00 по подсчёту сервиса');
  // Модель ответила, а токенов сервис не назвал: причина видна и здесь.
  expect(say({ ...run, input: 0, output: 0, turns: 2 }, spent('a', { ...key, usd: null, why: 'tokens' }))).toBe('Отвечала модель m. Цена неизвестна. Сервис не назвал токены');
  expect(say(run)).toBe('Отвечала модель m. Прочитано 940 токенов');
});

it('число из поля: запятая и точка годятся, остальное — нет', () => {
  expect(['0,22', ' 1.5 ', '0', '10000', '', '-1', '1e3', '10001', '1,2,3', 'abc'].map(priceNumber)).toEqual([0.22, 1.5, 0, 10_000, null, null, null, null, null, null]);
});

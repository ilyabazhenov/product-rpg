import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { RunRecord, Settings } from '../../src/contract/state.ts';
import { put } from '../helpers.ts';
import { failed, hero, launch, plan, sample, seed, world, type Running, type World } from './world.ts';

/** «Расход» и суммы в «Истории»: одни и те же записи, одна и та же сумма. */
let open: Running | null = null;
afterEach(async (t) => { if (open && t.task.result?.state === 'fail') await failed(open, t.task.name); await open?.close().catch(() => undefined); open = null; });
const button = (r: Running, name: string | RegExp) => r.page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) }).first();
const text = (r: Running, t: string | RegExp) => r.page.getByText(t).first();
const total = (r: Running) => r.page.locator('.pr-spend-total strong');
const row = (r: Running, name: string) => r.page.locator('.pr-spend-days > li').filter({ has: r.page.getByText(name, { exact: true }) });

const noon = (ago: number): string => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() - ago, 12).toISOString(); };
const claude = { runner: 'claude' as const, model: 'opus', effort: 'medium' };
const run = (id: string, ago: number, more: Partial<RunRecord> = {}): RunRecord => ({ id, reason: 'assess', at: noon(ago), ms: 60_000, by: claude, stats: ['ui'], input: 900_000, output: 100_000, cached: 500_000, usd: 5, turns: 3, pays: 'subscription', end: { how: 'done' }, ...more });
/** Адрес этого Mac, где никто не слушает: наружу тест не ходит. */
const API = { id: 'api-qwen', name: 'Qwen', url: 'http://127.0.0.1:9/v1', model: 'qwen', key: true };
const own = (id: string, ago: number): RunRecord => run(id, ago, { by: { runner: 'api-qwen', model: 'qwen', effort: 'default' }, usd: null, cached: null, pays: 'key', input: 1_000_000, output: 1_000_000 });
const SETTINGS = { welcomed: true, net: false, last: claude, apis: [API] };
function make(name: string, runs: RunRecord[]): World {
  const w = world(name);
  plan(w, {});
  seed(w, [hero('demo', { name: 'Демо', answers: sample('c'), assessedAt: noon(1), runs })], SETTINGS);
  return w;
}
async function start(w: World): Promise<Running> {
  const r = open = await launch(w);
  await button(r, 'Настройки').click();
  await button(r, /^Расход/).click();
  return r;
}

it('переключить, раскрыть день, вписать и убрать цену, показать раньше; в «Истории» та же сумма', async () => {
  const w = make('spend', [run('old', 40, { usd: 7 }), own('k1', 2), run('a', 1, { usd: 5 }), run('b', 1, { usd: 2.5 })]);
  put(w.data, { 'archive/hero-demo.jsonl': `${JSON.stringify({ list: 'runs', ...run('c', 1, { usd: 1 }) })}\n` });
  const r = await start(w);
  await expect.poll(() => total(r).textContent()).toBe('≈ $8,50');
  // График с клавиатуры: в фокусе один столбик, стрелка ведёт на вчера, Enter открывает день.
  const last = r.page.locator('.pr-spend-plot button').last();
  await last.focus();
  await r.page.keyboard.press('ArrowLeft');
  expect(await r.page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Вчера: ≈ $8,50, 3 проверки, 3 млн токенов');
  await r.page.keyboard.press('Enter');
  await row(r, 'Вчера').getByRole('cell', { name: 'Демо, 3 проверки' }).waitFor();
  await button(r, 'Токены').click();
  await expect.poll(() => total(r).textContent()).toBe('3 млн токенов');
  await button(r, 'Деньги').click();
  await button(r, 'Показать раньше').click();
  await text(r, '≈ $7,00').waitFor();
  expect(await r.page.evaluate(() => document.activeElement?.textContent)).toContain('≈ $7,00');

  await button(r, 'Ключи API').click();
  await expect.poll(() => total(r).textContent()).toBe('цена неизвестна');
  await text(r, /Цены модели в программе нет/).click();
  await button(r, 'Указать цену qwen').click();
  await button(r, 'Сохранить').click();
  await text(r, 'Впишите число от 0 до 10 000').waitFor();
  await r.page.getByLabel('Вход', { exact: true }).fill('0,5');
  await r.page.getByLabel('Ответ', { exact: true }).fill('2');
  await button(r, 'Сохранить').click();
  await expect.poll(() => total(r).textContent()).toBe('≈ $2,50');
  expect((JSON.parse(readFileSync(join(w.data, 'settings.json'), 'utf8')) as Settings).prices).toEqual([{ host: '127.0.0.1:9', model: 'qwen', input: 0.5, output: 2 }]);
  await button(r, 'Изменить цену qwen').click();
  await button(r, 'Убрать свою цену').click();
  await expect.poll(() => total(r).textContent()).toBe('цена неизвестна');

  await button(r, /^Демо/).click();
  await button(r, 'История').click();
  const day = r.page.locator('.pr-log-day').filter({ hasText: 'Вчера' }).locator('.pr-log-head');
  await expect.poll(() => day.textContent()).toBe('Вчера≈ $8,50 по ценам API, 3 млн токенов');
  // Фильтр прячет строки, а день стоил столько же: проверяем там, где день остался.
  await button(r, 'Оценки').click();
  await expect.poll(() => day.textContent()).toContain('≈ $8,50');
});

it('проверок не было — так и сказано; архив не прочитался — сказано чей, «Повторить» читает снова', async () => {
  const w = make('spend-empty', []);
  const file = join(w.data, 'archive/hero-demo.jsonl');
  put(w.data, { 'archive/hero-demo.jsonl': '' });
  writeFileSync(file, `${JSON.stringify({ list: 'runs', ...run('c', 1) })}\n`);
  chmodSync(file, 0);
  const r = await start(w);
  await text(r, /Прочитались не все прошлые проверки: «Демо»/).waitFor();
  await text(r, /Проверок ещё не было/).waitFor();
  chmodSync(file, 0o644);
  await button(r, 'Повторить').click();
  await expect.poll(() => total(r).textContent()).toBe('≈ $5,00');
  expect(await r.page.getByText('Прочитались не все').count()).toBe(0);
});

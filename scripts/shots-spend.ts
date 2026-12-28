/** Снимки раздела «Расход» и сумм в «Истории» на выдуманных данных: npx vite-node scripts/shots-spend.ts <папка> [light|dark] [ширина] [высота] [ru|en] */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Hero, RunRecord } from '../src/contract/state.ts';
import { put } from '../tests/helpers.ts';
import { hero, launch, plan, project, sample, seed, world, type Running, type World } from '../tests/e2e/world.ts';

const [dir = '.e2e/spend', scheme = 'light', width = '1280', height = '820', lang = 'ru'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const DAY = 86_400_000;
const at = (d: number, h: number, m = 0): string => { const t = new Date(Date.now() - d * DAY); t.setHours(h, m, 0, 0); return new Date(Math.min(t.getTime(), Date.now() - (24 - h) * 60_000)).toISOString(); };
const claude = { runner: 'claude' as const, model: 'opus', effort: 'medium' };
const flash = { runner: 'api-deep' as const, model: 'deepseek-flash', effort: 'default' };
const qwen = { runner: 'api-home' as const, model: 'qwen3-coder', effort: 'default' };
let n = 0;
const run = (when: string, more: Partial<RunRecord>): RunRecord => ({ id: `run-${n += 1}`, reason: 'recheck', at: when, ms: 300_000, by: claude, stats: ['ui'], input: 1_400_000, output: 60_000, cached: 1_000_000, usd: 2.9, turns: 9, pays: 'subscription', end: { how: 'done' }, ...more });
const key = (when: string, more: Partial<RunRecord> = {}): RunRecord => run(when, { by: flash, usd: null, pays: 'key', input: 58_000_000, cached: 54_000_000, output: 400_000, ...more });
/** Сколько проверок в какой день назад: подписка и ключ. */
const SUB: Record<number, number> = { 0: 3, 1: 19, 2: 34, 3: 33, 4: 6, 8: 5, 11: 3, 13: 9, 14: 20, 15: 6, 19: 13, 20: 7, 24: 3, 26: 4, 34: 8, 41: 2 };
const KEY: Record<number, number> = { 1: 2, 4: 27, 6: 24, 7: 6, 12: 4, 16: 2, 21: 5, 25: 1, 33: 3 };
const spread = (days: Record<number, number>, one: (when: string, i: number) => RunRecord): RunRecord[] => Object.entries(days).flatMap(([d, count]) => Array.from({ length: count }, (_, i) => one(at(Number(d), 9 + (i % 12), i % 60), i)));
const all = [...spread(SUB, (t, i) => run(t, i % 9 === 0 ? { reason: 'assess', usd: 9.4, input: 6_800_000, cached: 4_900_000 } : {})), ...spread(KEY, (t) => key(t)), ...Array.from({ length: 7 }, (_, i) => key(at(7, 10 + i), { cached: null })), ...Array.from({ length: 3 }, (_, i) => key(at(9, 12 + i), { by: qwen, input: 4_000_000, cached: null, output: 30_000 }))];
const names: [string, string, Hero['beast'], Hero['hue'], 'c' | 'a' | 'd'][] = lang === 'en' ? [['recorder', 'Recorder', 'owl', 'violet', 'c'], ['planner', 'Planner', 'fox', 'blue', 'a'], ['guide', 'A travel guide with a very long name', 'hare', 'teal', 'd']] : [['recorder', 'Диктофон', 'owl', 'violet', 'c'], ['planner', 'Планировщик', 'fox', 'blue', 'a'], ['guide', 'Путеводитель с очень длинным названием', 'hare', 'teal', 'd']];
const link = (id: string, name: string, url: string, model: string) => ({ id, name, url, model, key: true });
const SETTINGS = { welcomed: true, net: false, last: claude, language: lang, apis: [link('api-deep', 'DeepSeek', 'https://api.deepseek.com', 'deepseek-flash'), link('api-home', 'Qwen', 'https://llm.example.test/v1', 'qwen3-coder')] };

function make(name: string, runs: readonly RunRecord[]): World {
  const w = world(`${name}-${scheme}-${width}-${lang}`);
  plan(w, {});
  const sorted = [...runs].sort((a, b) => a.at.localeCompare(b.at));
  seed(w, names.map(([id, title, beast, hue, k], i) => hero(id, { name: title, beast, hue, answers: sample(k), assessedAt: at(0, 9), createdAt: at(50 - i, 9), readers: ['claude'], sources: [{ id: `s-${id}`, kind: 'folder', path: project(w, id, { 'a.ts': 'export const a = 1;\n' }), remote: null }], runs: sorted.filter((_, j) => j % 3 === i) })), SETTINGS);
  return w;
}
async function open(w: World): Promise<Running> {
  const r = await launch(w, { width: Number(width), height: Number(height), scheme: scheme as 'light', env: { PRPG_LANG: lang } });
  r.page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  return r;
}
const shot = async ({ page }: Running, name: string): Promise<void> => {
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(dir, `${name}.png`) });
  const wide = await page.evaluate(() => [...document.querySelectorAll('main, main *')].filter((e) => e.scrollWidth > e.clientWidth + 12 && e.clientWidth > 0 && !e.matches('[data-tip], :has([data-tip])') && getComputedStyle(e).overflowX === 'visible' && !(e instanceof SVGElement)).map((e) => e.className || e.tagName).slice(0, 5));
  if (wide.length > 0) console.log(name, 'за край:', wide);
  if (lang === 'en') { const ru = (await page.locator('main').innerText()).match(/[^\n]*[а-яё][^\n]*/gi); if (ru) console.log(name, 'по-русски:', ru); }
};
const section = async ({ page }: Running): Promise<void> => { await page.locator('.pr-rail-item').last().click(); await page.locator('.pr-set-nav button').nth(1).click(); };

const r = await open(make('spend', all));
const { page } = r;
await section(r);
await page.locator('.pr-spend-chart').waitFor();
await shot(r, '01-subscription');
const cols = page.locator('.pr-spend-plot button');
await cols.first().hover(); await shot(r, '02-tip-first');
await cols.last().hover(); await shot(r, '03-tip-last');
const [purse, metric] = [page.locator('.pr-spend-tools .hx-seg').first(), page.locator('.pr-spend-tools .hx-seg').last()];
await metric.locator('button').last().click(); await page.mouse.move(0, 0); await shot(r, '04-tokens');
await metric.locator('button').first().click();
await page.locator('.pr-spend-days li > button').nth(1).click(); await shot(r, '05-day');
await purse.locator('button').last().click(); await shot(r, '06-key');
const row = page.locator('.pr-spend-days li').filter({ hasText: lang === 'en' ? 'no price' : 'Цены модели' });
await row.locator('button').first().click(); await row.scrollIntoViewIfNeeded(); await shot(r, '07-no-price');
await row.locator('.pr-spend-more .hx-btn').click(); await shot(r, '08-price');
await row.locator('input').first().fill('x'); await row.locator('button[type=submit]').click(); await shot(r, '09-price-bad');
await page.keyboard.press('Escape');
await page.locator('.pr-set-body > section:last-of-type > .hx-btn').click(); await page.locator('.pr-spend-note').scrollIntoViewIfNeeded(); await shot(r, '10-earlier');
await page.locator('.pr-rail-item').nth(1).click(); await page.locator('.pr-tabs nav button').last().click(); await page.locator('.pr-log-day').first().waitFor(); await shot(r, '11-history');
await page.locator('.pr-log-day').nth(1).scrollIntoViewIfNeeded(); await page.locator('.pr-log-day li > button').first().click(); await shot(r, '12-history-open');
await r.close();

const old = await open(make('spend-old', all.filter((x) => Date.now() - Date.parse(x.at) > 31 * DAY)));
await section(old); await old.page.locator('.pr-spend-note').waitFor(); await shot(old, '13-quiet'); await old.close();
const none = make('spend-none', []);
put(none.data, { 'removed/hero-bad.json': '{' });
const e = await open(none);
await section(e); await e.page.locator('.pr-set-body .pr-muted').waitFor(); await shot(e, '14-empty-missing'); await e.close();

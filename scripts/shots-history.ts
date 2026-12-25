/** История проверок: все виды итогов, раскрытая строка, идущая проверка, фильтры и герой, у которого первая проверка сорвалась. `npx vite-node scripts/shots-history.ts .e2e/history dark 1435 840`. Перед этим `npm run build`. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HeroView, RunRecord } from '../src/contract/state.ts';
import type { ChangeItem } from '../src/core/cause.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Stat } from '../src/core/types.ts';
import { hero, launch, plan, project, sample, seed, world } from '../tests/e2e/world.ts';

const [dir = '.e2e/history', scheme = 'dark', width = '1435', height = '840'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const w = world(`history-${scheme}-${width}`);
plan(w, { answers: { '*': { verdict: 'да', why: 'Найдено в коде' } } });
const at = (days: number, h: number, m: number): string => { const d = new Date(); d.setDate(d.getDate() - days); d.setHours(h, m, 0, 0); return d.toISOString(); };
const deep = { runner: 'api-demo1', model: 'DeepSeek-V4.1-Flash', effort: 'default' } as const;
const opus = { runner: 'claude', model: 'opus', effort: 'medium' } as const;
const all = [...kitOf('app').assessed];
const run = (id: string, reason: RunRecord['reason'], when: string, s: number, more: Partial<RunRecord>): RunRecord => ({ id, reason, at: when, ms: s * 1000, by: opus, stats: [], input: 1_300_000, output: 9_000, usd: null, cached: 820_000, ...more });
const net = { id: 'q-net', title: 'Показывать, что делать, когда нет сети' };
const task = (title: string): RunRecord['quest'] => ({ id: 'q-gone', title });
const same = (n: number): RunRecord['level'] => ({ from: n, to: n });
const runs: RunRecord[] = [
  run('r0', 'assess', at(6, 20, 50), 9, { by: deep, asked: all.length, input: 0, output: 0, cached: null, level: { from: null, to: null }, end: { how: 'failed', why: 'Сервис не отвечает. Проверьте адрес подключения' } }),
  run('r1', 'assess', at(6, 21, 18), 464, { by: deep, stats: all, asked: all.length, input: 53_000_000, level: { from: null, to: 31 }, end: { how: 'done' } }),
  run('r2', 'recheck', at(5, 16, 44), 408, { by: deep, stats: ['arm'], agent: 'Claude Code', input: 7_200_000 }),
  run('r3', 'assess', at(1, 9, 15), 540, { by: deep, stats: all, asked: all.length, input: 40_000_000, level: { from: 31, to: 38 }, end: { how: 'done' } }),
  run('r4', 'recheck', at(1, 19, 12), 9, { by: deep, agent: 'Codex', quest: task('Записать, как вернуться на прошлую версию'), input: 41_000, cached: null, level: same(37), end: { how: 'failed', why: 'Кончился лимит DeepSeek. Попытку агенту вернули' } }),
  run('r5', 'trial', at(1, 21, 40), 840, { stats: ['tst'], score: { hit: 9, of: 12 }, usd: 1.9, level: { from: 37, to: 39 }, end: { how: 'done' } }),
  run('r6', 'assess', at(0, 0, 5), 6, { by: null, stats: all, asked: all.length, changes: true, input: 0, output: 0, cached: null, reread: { files: 0, again: 0, kept: 40 }, level: same(39), end: { how: 'done' } }),
  run('r7', 'recheck', at(0, 0, 31), 22, { quest: task('Убрать ключ сервиса расшифровки из кода и хранить его в Связке ключей'), input: 94_000, cached: null, level: same(39), end: { how: 'stopped', why: 'Вы остановили проверку' } }),
  run('r8', 'recheck', at(0, 0, 58), 77, { by: deep, stats: ['arm'], agent: 'Claude Code', quest: net, input: 806_000, level: same(39), end: { how: 'refused', why: 'На экране расшифровки по-прежнему только «Ошибка 500», без совета, что делать дальше. В окне записи совет появился, но кнопки «Повторить» в нём нет, поэтому человеку придётся закрыть окно и начать запись заново, а уже записанное при этом пропадёт' } }),
  run('r9', 'recheck', at(0, 1, 20), 108, { by: deep, stats: ['arm'], agent: 'Claude Code', quest: net, input: 2_600_000, level: { from: 39, to: 40 }, end: { how: 'accepted' } }),
  run('ra', 'assess', at(0, 1, 40), 200, { stats: all, asked: all.length, changes: true, usd: 4.83, reread: { files: 6, again: 9, kept: 31 }, level: { from: 40, to: 43 }, end: { how: 'done' } }),
];
const item = (check: string, cause: ChangeItem['cause'], up: boolean): ChangeItem => ({ check, from: up ? 'no' : 'yes', to: up ? 'yes' : 'no', cause });
const row = (id: string | null, when: string, stat: Stat, from: number, to: number, check: string, cause: ChangeItem['cause'], note = 'Оценка'): HeroView['changes'][number] => ({ at: when, stat, from, to, note, items: [item(check, cause, to > from)], ...(id ? { run: id } : {}), ...(cause === 'again' ? { code: 'same' as const } : {}), scale: 2 });
const step = (id: string | null, when: string, from: number | null, to: number, note: string): HeroView['path'][number] => ({ at: when, from, to, note, title: '', of: 60, items: [], scale: 2, ...(id ? { run: id } : {}) });
const quest: HeroView['tasks'][number] | object = { id: net.id, plan: { key: 'Н1', checks: ['Н1'], title: net.title, why: 'Человек не поймёт, что делать', wound: false, gains: [] }, text: 'Текст', state: 'done', openedAt: at(1, 8, 0), base: {}, run: 'r9' };
seed(w, [
  hero('demo', {
    name: 'Диктофон', about: 'Записывает и расшифровывает голосовые заметки', hue: 'green', beast: 'owl', sources: [{ id: 's', kind: 'folder', path: project(w, 'demo', { 'src/a.ts': 'export const a = 1;\n' }), remote: null }], answers: sample('c'), assessedAt: at(0, 1, 40), readers: ['claude'], runs, tasks: [quest] as never,
    changes: [
      ...all.map((stat) => ({ at: at(6, 21, 22), stat, from: null, to: 3, note: 'Оценка', run: 'r1', scale: 2 as const })),
      row('r3', at(1, 9, 20), 'sec', 3, 5, 'Б3', 'code'), row('r3', at(1, 9, 20), 'sp', 1, 3, 'С2', 'code'), row('r3', at(1, 9, 20), 'arm', 3, 4, 'Н1', 'code'), row('r3', at(1, 9, 21), 'ui', 5, 4, 'И8', 'again'),
      row(null, at(1, 18, 30), 'sec', 5, 4, 'Б5', 'rules', 'Новые условия'), row(null, at(1, 20, 2), 'use', 2, 1, 'Ц1', 'said', 'Ваш ответ'),
      row('r5', at(1, 21, 54), 'tst', 4, 6, 'К6', 'trial', 'Испытание'), row('r9', at(0, 1, 21), 'arm', 4, 5, 'Н1', 'code', 'Задание'),
      row('ra', at(0, 1, 43), 'arm', 5, 6, 'Н2', 'code'), row('ra', at(0, 1, 43), 'sec', 3, 4, 'Б5', 'code'), row('ra', at(0, 1, 43), 'ui', 4, 3, 'И2', 'again'),
    ],
    path: [step('r1', at(6, 21, 22), null, 31, 'Оценка'), step('r3', at(1, 9, 21), 31, 38, 'Оценка'), step(null, at(1, 18, 30), 38, 37, 'Новые условия'), step('r5', at(1, 21, 54), 37, 39, 'Испытание'), step('r9', at(0, 1, 21), 39, 40, 'Задание'), step('ra', at(0, 1, 43), 40, 43, 'Оценка')],
  }),
  hero('new', { name: 'Планировщик', about: 'Напоминает о делах', hue: 'blue', beast: 'fox', sources: [{ id: 's2', kind: 'folder', path: project(w, 'new', { 'src/a.ts': 'x\n' }), remote: null }], readers: ['claude'], runs: [{ ...runs[0]!, at: at(0, 0, 5) }] }),
]);
const r = await launch(w, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const { page } = r;
page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
const shot = async (n: string): Promise<void> => {
  await page.waitForTimeout(300); await page.screenshot({ path: join(dir, `${n}.png`) });
  const wide = await page.evaluate(() => [...document.querySelectorAll('.pr-tabs, .pr-tabs *, main, main *')].filter((e) => e.scrollWidth > e.clientWidth + 12 && !e.matches('[data-tip], :has([data-tip])') && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0 && !(e instanceof SVGElement)).map((e) => e.className).slice(0, 3));
  if (wide.length > 0) console.log(n, 'не помещается:', wide);
};
const tab = (name: string): Promise<void> => page.locator('.pr-tabs nav button').filter({ hasText: name }).click();
const open = async (name: string): Promise<void> => { await page.locator('.pr-rail-item').first().click(); await page.locator('.pr-hero-col').filter({ hasText: name }).click(); };
const chip = (name: string): Promise<void> => page.locator('.pr-chip').filter({ hasText: name }).click();
await open('Диктофон'); await shot('00-stats');
await tab('История'); await shot('01-feed');
const rows = page.locator('.pr-log-day li');
await rows.first().locator('button').click(); await rows.nth(2).locator('button').click(); await page.mouse.move(5, 5); await shot('02-open');
await rows.first().locator('button').first().click(); await rows.nth(2).locator('button').first().click();
await rows.last().scrollIntoViewIfNeeded(); await page.mouse.move(5, 5); await shot('03-end');
await chip('Задания'); await shot('04-tasks');
writeFileSync(join(w.bin, 'hold'), '');
await page.evaluate(() => window.prpg.call('assess', 'hero-demo', ['sec', 'ui'], { runner: 'claude', model: 'opus', effort: 'medium' }, true));
await chip('Все'); await page.waitForTimeout(1500); await shot('05-live');
await open('Планировщик'); await tab('История'); await shot('06-first-failed');
await chip('Испытания'); await shot('07-empty');
await r.close();

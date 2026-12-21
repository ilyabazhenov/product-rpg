/** Снимки экранов на данных продуктов-образцов: npx vite-node scripts/shots.ts <папка> [light|dark] [ширина] [высота] */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hero } from '../src/contract/state.ts';
import { checksOf } from '../src/core/checks.ts';
import type { Answer, Stat } from '../src/core/types.ts';
import { hero, launch, plan, project, sample, seed, world } from '../tests/e2e/world.ts';

const [dir = '.e2e/shots', scheme = 'light', width = '1200', height = '820'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const w = world(`shots-${scheme}-${width}`);
plan(w, {});
const files = { 'package.json': '{"name":"demo"}', 'src/sum.ts': Array.from({ length: 40 }, (_, i) => (i === 0 ? 'export const sum = (a: number, b: number): number => a + b;' : `// строка ${i + 1}`)).join('\n') };
const day = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
const by = { runner: 'claude' as const, model: 'opus', effort: 'medium' };
const make = (key: 'c' | 'a' | 'd' | 'b', id: string, more: Partial<Hero>): Hero => hero(id, {
  answers: sample(key), assessedAt: day(0), readers: ['claude'], mayTeach: true, sources: [{ id: `src-${id}`, kind: 'folder', path: project(w, id, files), remote: null }],
  runs: [{ id: 'r1', reason: 'assess', at: day(0), ms: 28 * 60_000, by, stats: ['ui', 'sp', 'sec', 'arm', 'rel', 'arc', 'stk'], input: 1, output: 1, usd: null }], createdAt: day(20 - id.length), ...more,
});
const attacks = ['Скидка прибавляется, а не вычитается', 'Пустой список считается ошибкой', 'Чужую запись можно открыть по номеру', 'Дата сдвигается на день', 'Сумма округляется в другую сторону', 'Обязательное поле не проверяется', 'Последняя страница не показывается', 'Повторное нажатие создаёт двойника', 'Удалённое возвращается после перезапуска', 'Поиск различает большие и малые буквы', 'Сбой сети выдаётся за пустой ответ', 'Старая настройка затирает новую']
  .map((title, i) => ({ id: `t1-${i + 1}`, title, file: `src/core/part${i}.ts`, before: 'a', after: 'b', outcome: [1, 8, 10].includes(i) ? 'missed' as const : 'blocked' as const, by: [1, 8, 10].includes(i) ? null : 'проверяет, что срок считается по дню' }));
/** Характеристик, которых не было в пробной оценке: `yes` доказанных, дальше «нет». */
const more = (stat: Stat, yes: number): Record<string, Answer> => Object.fromEntries(checksOf(stat).map((c, i) => [c.id, { id: c.id, verdict: i < yes ? 'yes' : 'no', why: i < yes ? 'Выполнено: нашли в коде.' : `${c.todo}: сейчас этого нет.`, at: day(0), checkVersion: c.version, judge: { by: 'model', runner: 'claude', model: 'claude-opus-5-5', effort: 'medium' }, evidence: [{ kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum', status: 'verified' }] } satisfies Answer]));
const list = [
  make('c', 'recorder', { name: 'Диктофон', about: 'Записывает и расшифровывает голосовые заметки', trials: [{ id: 't1', at: day(1), bet: 11, command: 'npm test', attacks, tests: 1840, flaky: [], broken: [], ms: 1_900_000, oneRunMs: 61_000, coverage: 71.4, by, spares: [] }], testCommand: 'npm test',
    changes: [{ at: day(2), stat: 'sec', from: 6, to: 7, note: 'Задание' }, { at: day(5), stat: 'stk', from: 7, to: 8, note: 'Оценка' }] }),
  make('a', 'planner', { name: 'Планировщик', beast: 'fox', hue: 'blue', answers: { ...sample('a'), ...more('agt', 8), ...more('prt', 3) } }),
  make('d', 'helper', { name: 'Помощник', beast: 'imp', hue: 'red' }),
  make('b', 'calendar', { name: 'Календарь', beast: 'hare', hue: 'teal', assessedAt: day(45) }),
  hero('tickets', { name: 'Билеты', beast: 'bear', hue: 'orange', sources: [{ id: 'src-tickets', kind: 'folder', path: project(w, 'tickets', files), remote: null }], createdAt: day(1) }),
  hero('guide', { name: 'Путеводитель с очень длинным названием', type: 'web', beast: 'deer', hue: 'green', sources: [{ id: 'src-guide', kind: 'folder', path: join(w.projects, 'нет такой'), remote: null }], createdAt: day(0) }),
];
for (const n of ['page-viewer', 'backup', 'shop', 'quiz-bot']) project(w, n, n.includes('viewer') ? { 'manifest.json': '{"manifest_version":3}' } : files);
seed(w, list);
const r = await launch(w, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const { page } = r;
page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
const shot = async (n: string): Promise<void> => { await page.waitForTimeout(250); await page.screenshot({ path: join(dir, `${n}.png`) }); const x = await page.evaluate(() => [...document.querySelectorAll('main, main *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0 && !(e instanceof SVGElement)).map((e) => `${e.className || e.tagName} ${e.scrollWidth}>${e.clientWidth}`).slice(0, 5)); if (x.length) console.log(n, 'выходит за край:', x); };
const back = (): Promise<void> => page.locator('.pr-top button').first().click();
await shot('01-armory');
await page.getByRole('button', { name: /Диктофон/ }).first().click(); await shot('02-hero');
await page.getByRole('button', { name: /^Щит/ }).click(); await shot('03-stat');
await page.locator('.pr-answer').first().click(); await page.getByRole('button', { name: 'Показать место' }).first().click(); await shot('04-evidence');
await back();
for (const [n, t] of [['05-quests', 'Задания'], ['06-lessons', 'Уроки'], ['07-trials', 'Испытания']] as const) { await page.getByRole('button', { name: t, exact: true }).click(); await shot(n); }
await page.getByRole('button', { name: 'Последний бой' }).click(); await shot('08-trial-result');
await page.getByRole('button', { name: 'Новое испытание' }).click(); await page.waitForTimeout(600); await shot('09-bet');
await back(); await page.getByRole('button', { name: /^Прокачать/ }).click(); await shot('10-quest');
await back(); await page.getByRole('button', { name: 'Проверить заново' }).click(); await shot('11-assess');
await back(); await page.getByRole('button', { name: 'Настроить героя' }).click(); await shot('12-tune');
await back(); await back(); await page.getByRole('button', { name: /Календарь/ }).first().click(); await shot('13-stale');
await back(); await page.getByRole('button', { name: /Планировщик/ }).first().click(); await page.getByRole('button', { name: /^Сумка/ }).click(); await shot('13a-bag');
await page.locator('.pr-answer').first().click(); await page.getByRole('button', { name: 'Взять задание' }).click(); await shot('13b-bag-quest'); await back();
await back(); await page.getByRole('button', { name: /Билеты/ }).first().click(); await shot('14-fresh');
await back(); await page.getByRole('button', { name: /Путеводитель/ }).first().click(); await shot('15-web');
await back(); await page.getByRole('button', { name: 'Настройки' }).click(); await shot('16-settings');
await back(); await page.getByRole('button', { name: 'Добавить продукт' }).click(); await page.waitForTimeout(800); await shot('17-add');
await page.locator('.pr-item').first().click(); await shot('18-add-form');
await page.getByRole('button', { name: 'GitHub', exact: true }).click(); await shot('19-github');
await back(); await page.getByRole('button', { name: /Билеты/ }).first().click(); await page.getByRole('button', { name: /^Изучить/ }).first().click();
await page.locator('.pr-form .pr-check').filter({ hasText: 'Anthropic' }).locator('input').check();
writeFileSync(join(w.bin, 'hold'), ''); await page.getByRole('button', { name: 'Начать оценку' }).click(); await page.locator('.pr-progress .is-running').first().waitFor(); await page.waitForTimeout(1500); await shot('19a-run');
rmSync(join(w.bin, 'hold')); await page.getByRole('button', { name: 'Остановить' }).click();
await r.close();
seed(w, [], { welcomed: false });
const first = await launch(world(`shots-first-${scheme}`), { width: Number(width), height: Number(height), scheme: scheme as 'light' });
await first.page.waitForTimeout(800); await first.page.screenshot({ path: join(dir, '20-welcome.png') });
await first.page.getByRole('button', { name: 'Войти в Оружейную' }).click(); await first.page.waitForTimeout(300); await first.page.screenshot({ path: join(dir, '21-empty.png') });
await first.close();

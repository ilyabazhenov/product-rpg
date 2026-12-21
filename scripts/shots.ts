/** Снимки экранов на данных продуктов-образцов: npx vite-node scripts/shots.ts <папка> [light|dark] [ширина] [высота] */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hero } from '../src/contract/state.ts';
import { ASSESSED_STATS, checkById, checksOf } from '../src/core/checks.ts';
import type { Cause, ChangeItem } from '../src/core/cause.ts';
import { statLevel } from '../src/core/levels.ts';
import type { Answer, Stat, Verdict } from '../src/core/types.ts';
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
  runs: [{ id: 'r1', reason: 'assess', at: day(0), ms: (20 + id.length) * 60_000, by, stats: [...ASSESSED_STATS], asked: ASSESSED_STATS.length, input: 1, output: 1, usd: null }], createdAt: day(20 - id.length), ...more,
});
/** Чем кончается поиск исключений: не нашли, нашли, не вышло. */
const hunted = (a: Record<string, Answer>): Record<string, Answer> => {
  const places = ['src/main/ipc.ts: сообщения окна', 'src/main/link.ts: ссылка из браузера', 'src/server/socket/очень-длинное-имя-файла-для-проверки-переноса-строки.ts: местный сокет', 'src/import/zip.ts: архив'];
  const flaw = { what: 'Адрес справочника не назван пользователю', harm: false, file: 'src/sum.ts', line: 1, quote: 'export const sum' };
  return {
    ...a, Б4: { ...a['Б4']!, probe: { outcome: 'clean', was: 'yes', places, flaws: [] } },
    Б5: { ...a['Б5']!, verdict: 'almost', why: 'Нашлось исключение: адрес справочника не назван пользователю.', evidence: [{ kind: 'quote', file: flaw.file, line: 1, quote: flaw.quote, status: 'verified', note: flaw.what }], probe: { outcome: 'found', was: 'yes', places, flaws: [flaw] } },
    Б3: { ...a['Б3']!, probe: { outcome: 'skipped', was: 'yes', places: [], flaws: [], note: 'модель не успела просмотреть всё' } },
  };
};
const attacks = ['Скидка прибавляется, а не вычитается', 'Пустой список считается ошибкой', 'Чужую запись можно открыть по номеру', 'Дата сдвигается на день', 'Сумма округляется в другую сторону', 'Обязательное поле не проверяется', 'Последняя страница не показывается', 'Повторное нажатие создаёт двойника', 'Удалённое возвращается после перезапуска', 'Поиск различает большие и малые буквы', 'Сбой сети выдаётся за пустой ответ', 'Старая настройка затирает новую']
  .map((title, i) => ({ id: `t1-${i + 1}`, title, file: `src/core/part${i}.ts`, before: 'a', after: 'b', outcome: [1, 8, 10].includes(i) ? 'missed' as const : 'blocked' as const, by: [1, 8, 10].includes(i) ? null : 'проверяет, что срок считается по дню' }));
/** Характеристик, которых не было в пробной оценке: `yes` доказанных, дальше «нет». */
const more = (stat: Stat, yes: number): Record<string, Answer> => Object.fromEntries(checksOf(stat).map((c, i) => [c.id, { id: c.id, verdict: i < yes ? 'yes' : 'no', why: i < yes ? 'Выполнено: нашли в коде.' : `${c.todo}: сейчас этого нет.`, at: day(0), checkVersion: c.version, judge: { by: 'model', runner: 'claude', model: 'claude-opus-5-5', effort: 'medium' }, evidence: [{ kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum', status: 'verified' }] } satisfies Answer]));
/** Первые `n` ответов характеристики стали хуже по одной причине. */
const moved = (stat: Stat, n: number, cause: Cause, to: Verdict = 'no'): ChangeItem[] => checksOf(stat).slice(0, n).map((c) => ({ check: c.id, from: 'yes', to, cause }));
/** Продукт без модели: на «ИИ» ответила программа. */
const noModel = Object.fromEntries(checksOf('ai').map((c) => [c.id, { id: c.id, verdict: 'na', why: 'Продукт не обращается к модели', at: day(0), checkVersion: c.version, judge: { by: 'program' }, evidence: [{ kind: 'measure', command: 'поиск библиотек, адресов и запуска моделей', output: 'прочитано: 212 файлов, найдено: 0', status: 'verified' }] } satisfies Answer]));
const list = [
  make('c', 'recorder', { name: 'Диктофон', answers: hunted(sample('c')), about: 'Записывает и расшифровывает голосовые заметки', trials: [{ id: 't1', at: day(1), bet: 11, command: 'npm test', attacks, tests: 1840, flaky: [], broken: [], ms: 1_900_000, oneRunMs: 61_000, coverage: 71.4, by, spares: [] }], testCommand: 'npm test',
    changes: [{ at: day(5), stat: 'stk', from: 7, to: 8, note: 'Оценка' }, { at: day(2), stat: 'rel', from: 3, to: 1, note: 'Ваш ответ', items: moved('rel', 2, 'said') }, { at: day(1), stat: 'ui', from: 0, to: 1, note: 'Задание', code: 'touched', items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code' }] },
      { at: day(0), stat: 'sec', from: 9, to: statLevel('sec', hunted(sample('c'))).level, note: 'Оценка', code: 'same', items: [...moved('sec', 3, 'search'), { check: 'Б8', from: 'almost', to: 'unknown', cause: 'split' }, { check: 'Б10', from: 'almost', to: 'no', cause: 'strict' }] },
      { at: day(0), stat: 'arc', from: 10, to: statLevel('arc', sample('c')).level, note: 'Новые условия', items: moved('arc', 10, 'rules', 'unknown') }] }),
  make('a', 'planner', { name: 'Планировщик', beast: 'fox', hue: 'blue', answers: { ...sample('a'), ...more('agt', 8), ...more('prt', 3), ...more('ai', 7), ...more('use', 7) }, usage: { own: false, free: false, weeks: null, active: 23, paid: 2, started: 14, returned: 6, at: day(1).slice(0, 10), from: 'Магазин и журнал сервера', goal: '10 оплат за месяц', due: '2027-01-31', result: '' } }),
  make('d', 'helper', { name: 'Помощник', beast: 'imp', hue: 'red' }),
  make('b', 'calendar', { name: 'Календарь', beast: 'hare', hue: 'teal', assessedAt: day(45), answers: { ...sample('b'), ...more('agt', 5), ...more('prt', 6), ...noModel, ...more('use', 2) }, usage: { own: true, free: false, weeks: 4, active: null, paid: null, started: null, returned: null, at: day(1).slice(0, 10), from: '', goal: '', due: null, result: '' } }),
  hero('tickets', { name: 'Билеты', beast: 'bear', hue: 'orange', sources: [{ id: 'src-tickets', kind: 'folder', path: project(w, 'tickets', files), remote: null }], createdAt: day(1) }),
  hero('guide', { name: 'Путеводитель с очень длинным названием', type: 'web', beast: 'deer', hue: 'green', sources: [{ id: 'src-guide', kind: 'folder', path: join(w.projects, 'нет такой'), remote: null }], createdAt: day(0) }),
];
for (const n of ['page-viewer', 'backup', 'shop', 'quiz-bot']) project(w, n, n.includes('viewer') ? { 'manifest.json': '{"manifest_version":3}' } : files);
seed(w, list);
const r = await launch(w, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const { page } = r;
page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
const shot = async (n: string): Promise<void> => { await page.waitForTimeout(250); await page.screenshot({ path: join(dir, `${n}.png`) }); const x = await page.evaluate(() => [...document.querySelectorAll('main, main *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0 && !(e instanceof SVGElement)).map((e) => `${e.className || e.tagName} ${e.scrollWidth}>${e.clientWidth}`).slice(0, 5)); if (x.length) console.log(n, 'выходит за край:', x); };
const back = (): Promise<void> => page.locator('.pr-crumbs button').last().click();
await shot('01-armory');
await page.getByRole('button', { name: /Диктофон/ }).first().click(); await shot('02-hero');
await page.locator('.pr-history summary').click(); await page.locator('.pr-history li').last().scrollIntoViewIfNeeded(); await shot('02a-history');
await page.getByRole('button', { name: /^Пояс/ }).click(); await page.locator('.pr-why summary').click(); await shot('02b-why-ten'); await back();
await page.getByRole('button', { name: /^Щит/ }).click(); await shot('03-stat');
await page.locator('.pr-why summary').click(); await shot('03a-why'); await page.locator('.pr-why summary').click();
await page.locator('.pr-answer').first().click(); await page.getByRole('button', { name: 'Показать место' }).first().click(); await shot('04-evidence');
await page.locator('.pr-answer').first().click();
for (const id of ['Б3', 'Б4', 'Б5']) await page.locator('.pr-answer').filter({ hasText: checkById(id)!.title }).click();
await page.locator('.pr-hunt summary').first().click(); await page.locator('.pr-hunt').first().scrollIntoViewIfNeeded(); await shot('04a-hunt');
await back();
for (const [n, t] of [['05-quests', 'Задания'], ['06-lessons', 'Уроки'], ['07-trials', 'Испытания']] as const) { await page.getByRole('button', { name: t, exact: true }).click(); await shot(n); }
await page.getByRole('button', { name: 'Последний бой' }).click(); await shot('08-trial-result');
await page.getByRole('button', { name: 'Новое испытание' }).click(); await page.waitForTimeout(600); await shot('09-bet');
await back(); await page.getByRole('button', { name: /^Прокачать/ }).click(); await shot('10-quest');
await back(); await page.getByRole('button', { name: 'Проверить заново' }).click(); await shot('11-assess');
await back(); await page.getByRole('button', { name: 'Настроить героя' }).click(); await shot('12-tune');
await back(); await back(); await page.getByRole('button', { name: /Календарь/ }).first().click(); await shot('13-stale');
await page.locator('.pr-stats li').last().scrollIntoViewIfNeeded(); await shot('13c-no-ai'); await page.locator('.pr-stats li').last().getByRole('button').click(); await page.locator('.pr-answer').first().click(); await shot('13d-no-ai-stat'); await back(); await page.getByRole('button', { name: /^Меч/ }).click(); await page.getByRole('button', { name: 'Изменить', exact: true }).click(); await shot('13j-use-own'); await back();
await back(); await page.getByRole('button', { name: /Планировщик/ }).first().click(); await shot('13e-lantern'); await page.getByRole('button', { name: /^Фонарь/ }).click(); await shot('13f-ai'); await back(); await page.getByRole('button', { name: /^Меч/ }).click(); await shot('13g-use'); await page.getByRole('button', { name: 'Изменить', exact: true }).click(); await shot('13h-use-form'); await page.getByLabel('Пользовались за 30 дней').fill('много'); await page.getByRole('button', { name: 'Сохранить' }).click(); await shot('13i-use-error'); await page.getByRole('button', { name: 'Отменить' }).click(); await back(); await page.getByRole('button', { name: /^Сумка/ }).click(); await shot('13a-bag');
await page.locator('.pr-answer').first().click(); await page.getByRole('button', { name: 'Взять задание' }).click(); await shot('13b-bag-quest'); await back();
await back(); await page.getByRole('button', { name: /Билеты/ }).first().click(); await shot('14-fresh');
await back(); await page.getByRole('button', { name: /Путеводитель/ }).first().click(); await shot('15-web');
await back(); await page.getByRole('button', { name: 'Настройки' }).click(); await shot('16-settings');
await page.getByRole('button', { name: 'Подключить модель по API' }).click(); await page.getByRole('button', { name: 'Другой', exact: true }).click(); await shot('16a-settings-api');
await page.getByRole('button', { name: /^Данные и сеть/ }).click(); await shot('16b-settings-data');
await page.getByRole('switch').click(); await page.getByRole('switch', { checked: true }).waitFor(); await shot('16c-settings-net'); await page.getByRole('switch').click(); await page.getByRole('switch', { checked: false }).waitFor();
await page.getByRole('button', { name: /^О программе/ }).click(); await shot('16d-settings-about');
await back(); await page.getByRole('button', { name: 'Добавить продукт' }).click(); await page.waitForTimeout(800); await shot('17-add');
await page.locator('.pr-item').first().click(); await shot('18-add-form');
await page.getByRole('button', { name: 'GitHub', exact: true }).click(); await shot('19-github');
await back(); await page.getByRole('button', { name: /Билеты/ }).first().click(); await page.getByRole('button', { name: /^Изучить/ }).first().click();
await page.locator('.pr-form .pr-check').filter({ hasText: 'Anthropic' }).locator('input').check();
const hold = join(w.bin, 'hold');
/** Довести оценку до вида, который нужен для снимка: кто держится, кто падает, сколько будто бы прошло. */
const run = async (n: string, held: string, broken: string, ready: number, later: number): Promise<void> => {
  writeFileSync(hold, held); plan(w, { broken });
  await page.getByRole('button', { name: 'Начать оценку' }).click();
  if (!broken) await page.locator('.pr-run-bar.is-prep').waitFor({ timeout: 5_000 }).then(() => page.screenshot({ path: join(dir, '19a-run-prep.png') }), () => console.log('подготовка прошла раньше снимка'));
  await page.waitForFunction((x) => document.querySelectorAll('.pr-run-bar .is-done').length === x, ready, { timeout: 60_000 });
  await page.evaluate((ms) => { const real = Date.now.bind(Date); Date.now = () => real() + ms; }, later);
  await page.waitForTimeout(1_200); await shot(n);
  await page.getByRole('button', { name: 'Остановить' }).click(); await page.getByRole('button', { name: 'Другой моделью' }).waitFor();
};
await run('19b-run', 'ИСГ', '', 5, 134_000);
await page.getByRole('button', { name: 'Другой моделью' }).click();
for (const c of await page.locator('.pr-aside input[type=checkbox]').all()) await c.check();
await run('19c-run-late', 'И', 'Н', 8, 40 * 60_000);
rmSync(hold);
await r.close();
seed(w, [], { welcomed: false });
const first = await launch(world(`shots-first-${scheme}`), { width: Number(width), height: Number(height), scheme: scheme as 'light' });
await first.page.waitForTimeout(800); await first.page.screenshot({ path: join(dir, '20-welcome.png') });
await first.page.getByRole('button', { name: 'Войти в Оружейную' }).click(); await first.page.waitForTimeout(300); await first.page.screenshot({ path: join(dir, '21-empty.png') });
await first.close();
const alone = world(`shots-solo-${scheme}`);
seed(alone, [hero('recorder', { name: 'Диктофон', beast: 'fox', hue: 'yellow', answers: sample('c'), assessedAt: day(0) })]);
const solo = await launch(alone, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
await solo.page.locator('.pr-solo-stats').waitFor(); await solo.page.screenshot({ path: join(dir, '22-solo.png') });
await solo.close();

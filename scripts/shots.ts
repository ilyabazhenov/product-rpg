/** Снимки экранов на данных продуктов-образцов: npx vite-node scripts/shots.ts <папка> [light|dark] [ширина] [высота] */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hero } from '../src/contract/state.ts';
import { kitFor, kitOf } from '../src/core/checks.ts';
import type { Cause, ChangeItem } from '../src/core/cause.ts';
import { statLevel } from '../src/core/levels.ts';
import type { Answer, Stat, Verdict } from '../src/core/types.ts';
import { agentUser } from '../tests/agentUser.ts';
import { g } from '../tests/helpers.ts';
import { hero, launch, plan, project, sample, seed, world } from '../tests/e2e/world.ts';

const KIT = kitOf('app');

const [dir = '.e2e/shots', scheme = 'light', width = '1280', height = '820'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const w = world(`shots-${scheme}-${width}`);
plan(w, {});
const files = { 'package.json': '{"name":"demo"}', 'src/sum.ts': Array.from({ length: 40 }, (_, i) => (i === 0 ? 'export const sum = (a: number, b: number): number => a + b;' : `// строка ${i + 1}`)).join('\n') };
const day = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
const by = { runner: 'claude' as const, model: 'opus', effort: 'medium' };
const make = (key: 'c' | 'a' | 'd' | 'b', id: string, more: Partial<Hero>): Hero => hero(id, {
  answers: sample(key), assessedAt: day(0), readers: ['claude'], mayTeach: true, sources: [{ id: `src-${id}`, kind: 'folder', path: project(w, id, files), remote: null }],
  runs: [{ id: 'r1', reason: 'assess', at: day(0), ms: (20 + id.length) * 60_000, by, stats: [...KIT.assessed], asked: KIT.assessed.length, input: 1, output: 1, usd: null }], createdAt: day(20 - id.length), ...more,
});
/** Чем кончается поиск исключений: не нашли, нашли, не вышло. */
const hunted = (a: Record<string, Answer>): Record<string, Answer> => {
  const places = ['src/main/ipc.ts: сообщения окна', 'src/main/link.ts: ссылка из браузера', 'src/server/socket/очень-длинное-имя-файла-для-проверки-переноса-строки.ts: местный сокет', 'src/import/zip.ts: архив'];
  const flaw = { what: 'Адрес справочника не назван пользователю', harm: false, file: 'src/sum.ts', line: 1, quote: 'export const sum' };
  const spots = [
    { what: 'Общая запись: ссылка открывает её по номеру, а чей это номер, сервер не сверяет — чужую запись увидит любой, кто поменяет цифру.', harm: true, file: 'src/sum.ts', line: 3, quote: "router.get('/notes/:id', openNote)" },
    { what: 'Общие папки: удалить папку может любой вошедший, и вместе с ней пропадут записи всех, кто ею пользовался, а вернуть их сможете только вы из копии.', harm: true, file: 'src/sum.ts', line: 9, quote: 'folders.remove(folder.id)' },
  ];
  const kept = ['if (note.deleted && note.canUndo) {\n                    show(tr("undo"), {\n                        onClick: restore,', 'const ask = dialog()\n        ask.kind = "warning"'];
  return {
    ...a, Б11: { ...a['Б11']!, verdict: 'no', why: `Нашлись исключения: ${spots.map((f) => f.what.slice(0, -1)).join('; ')}.`, probe: { outcome: 'found', was: 'yes', places, flaws: spots },
      evidence: [...spots.map((f) => ({ kind: 'quote' as const, file: f.file, line: f.line, quote: f.quote, status: 'verified' as const, note: f.what })), ...kept.map((quote, i) => ({ kind: 'quote' as const, file: 'src/sum.ts', line: 20 + i, quote, status: 'verified' as const }))] },
    Б4: { ...a['Б4']!, probe: { outcome: 'clean', was: 'yes', places: [...places, ...Array.from({ length: 20 }, (_, i) => `src/import/файл-${i + 1}.ts: запись файла`)], flaws: [], map: { total: 24, left: 0, missed: [] } } },
    // Настоящая карта бывает только у Б4: здесь показываем её второй вид.
    Б8: { ...a['Б8']!, verdict: 'unknown', why: `Опасных мест в коде 187, без ответа модели осталось 32: ${places.slice(0, 3).join('; ')} и ещё 29. Об остальном модель сказала: подпись сверяется до установки.`, probe: { outcome: 'clean', was: 'yes', places, flaws: [], map: { total: 187, left: 32, missed: Array.from({ length: 30 }, (_, i) => `src/import/часть-${i + 1}.ts: удаление файла`) } } },
    Б5: { ...a['Б5']!, verdict: 'almost', why: 'Нашлось исключение: адрес справочника не назван пользователю.', evidence: [{ kind: 'quote', file: flaw.file, line: 1, quote: flaw.quote, status: 'verified', note: flaw.what }], probe: { outcome: 'found', was: 'yes', places, flaws: [flaw] } },
    Б3: { ...a['Б3']!, probe: { outcome: 'skipped', was: 'yes', places: [], flaws: [], note: 'модель не успела просмотреть всё' } },
  };
};
const attacks = ['Скидка прибавляется, а не вычитается', 'Пустой список считается ошибкой', 'Чужую запись можно открыть по номеру', 'Дата сдвигается на день', 'Сумма округляется в другую сторону', 'Обязательное поле не проверяется', 'Последняя страница не показывается', 'Повторное нажатие создаёт двойника', 'Удалённое возвращается после перезапуска', 'Поиск различает большие и малые буквы', 'Сбой сети выдаётся за пустой ответ', 'Старая настройка затирает новую']
  .map((title, i) => ({ id: `t1-${i + 1}`, title, file: `src/core/part${i}.ts`, before: 'a', after: 'b', outcome: [1, 8, 10].includes(i) ? 'missed' as const : 'blocked' as const, by: [1, 8, 10].includes(i) ? null : 'проверяет, что срок считается по дню' }));
/** Характеристик, которых не было в пробной оценке: `yes` доказанных, дальше «нет». */
const more = (stat: Stat, yes: number): Record<string, Answer> => Object.fromEntries(KIT.of(stat).map((c, i) => [c.id, { id: c.id, verdict: i < yes ? 'yes' : 'no', why: i < yes ? 'Выполнено: нашли в коде.' : `${c.todo}: сейчас этого нет.`, at: day(0), checkVersion: c.version, judge: { by: 'model', runner: 'claude', model: 'claude-opus-5-5', effort: 'medium' }, evidence: [{ kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum', status: 'verified' }] } satisfies Answer]));
/** Первые `n` ответов характеристики стали хуже по одной причине. */
const moved = (stat: Stat, n: number, cause: Cause, to: Verdict = 'no'): ChangeItem[] => KIT.of(stat).slice(0, n).map((c) => ({ check: c.id, from: 'yes', to, cause }));
/** Продукт без модели: на «ИИ» ответила программа. */
const noModel = Object.fromEntries(KIT.of('ai').map((c) => [c.id, { id: c.id, verdict: 'na', why: 'Продукт не обращается к модели', at: day(0), checkVersion: c.version, judge: { by: 'program' }, evidence: [{ kind: 'measure', command: 'поиск библиотек, адресов и запуска моделей', output: 'прочитано: 212 файлов, найдено: 0', status: 'verified' }] } satisfies Answer]));
const list = [
  make('c', 'recorder', { name: 'Диктофон', answers: hunted(sample('c')), about: 'Записывает и расшифровывает голосовые заметки', trials: [{ id: 't1', at: day(1), bet: 11, command: 'npm test', attacks, tests: 1840, flaky: [], broken: [], ms: 1_900_000, oneRunMs: 61_000, by, spares: [] }], testCommand: 'npm test',
    path: [{ at: day(12), from: null, to: 18, note: 'Оценка', title: '', of: 60, items: [] }, { at: day(3), from: 18, to: 24, note: 'Оценка', title: '', run: 'r-3', of: 60, items: [{ check: 'Н1', from: 'no', to: 'yes', cause: 'code', own: true }] }, { at: day(1), from: 24, to: 26, note: 'Задание', title: 'Показать ход и дать отмену долгим операциям, чтобы человек не ждал вслепую', of: 60, items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code', own: true }] }],
    changes: [...(['ui', 'sec', 'arm', 'rel', 'arc', 'stk'] as const).map((stat, i) => ({ at: day(12), stat, from: null, to: i + 1, note: 'Оценка', run: 'r-0' })), ...(['arm', 'prt', 'agt'] as const).map((stat, i) => ({ at: day(8), stat, from: i + 4, to: i + 3, note: 'Новые условия' })), { at: day(5), stat: 'stk', from: 7, to: 8, note: 'Оценка' },
      ...(['arm', 'sp', 'prt', 'agt', 'use'] as const).map((stat, i) => ({ at: day(3), stat, from: i, to: i + 3, note: 'Оценка', run: 'r-3', code: 'touched' as const, items: [{ check: KIT.of(stat)[0]!.id, from: 'no' as const, to: 'yes' as const, cause: i < 3 ? 'code' as const : 'rules' as const }] })), { at: day(3), stat: 'ai', from: null, to: 3, note: 'Оценка', run: 'r-3' }, { at: day(2), stat: 'rel', from: 3, to: 1, note: 'Ваш ответ', items: moved('rel', 2, 'said') }, { at: day(1), stat: 'ui', from: 0, to: 1, note: 'Задание', code: 'touched', items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code' }] },
      { at: day(0), stat: 'sec', from: 9, to: statLevel(KIT, 'sec', hunted(sample('c'))).level, note: 'Оценка', code: 'same', items: [...moved('sec', 3, 'search'), { check: 'Б8', from: 'almost', to: 'unknown', cause: 'split' }, { check: 'Б9', from: 'almost', to: 'no', cause: 'strict' }] },
      { at: day(0), stat: 'arc', from: 10, to: statLevel(KIT, 'arc', sample('c')).level, note: 'Новые условия', code: 'same', items: moved('arc', 5, 'rules', 'unknown') }] }),
  make('a', 'planner', { name: 'Планировщик', beast: 'fox', hue: 'blue', answers: { ...sample('a'), ...more('agt', 5), ...more('prt', 2), ...more('ai', 5), ...more('use', 5) }, usage: { own: false, free: false, weeks: null, active: 23, paid: 2, started: 14, returned: 6, at: day(1).slice(0, 10), from: 'Магазин и журнал сервера' } }),
  make('d', 'helper', { name: 'Помощник', beast: 'imp', hue: 'red' }),
  make('b', 'calendar', { name: 'Календарь', beast: 'hare', hue: 'teal', assessedAt: day(45), answers: { ...sample('b'), ...more('agt', 3), ...more('prt', 3), ...noModel, ...more('use', 1) }, usage: { own: true, free: false, weeks: 4, active: null, paid: null, started: null, returned: null, at: day(1).slice(0, 10), from: '' } }),
  hero('tickets', { name: 'Билеты', beast: 'bear', hue: 'orange', sources: [{ id: 'src-tickets', kind: 'folder', path: project(w, 'tickets', files), remote: null }], createdAt: day(1) }),
  hero('guide', { name: 'Путеводитель с очень длинным названием', type: 'web', stage: 'all', off: [], beast: 'deer', hue: 'green', sources: [{ id: 'src-guide', kind: 'folder', path: join(w.projects, 'нет такой'), remote: null }], createdAt: day(0) }),
];
for (const n of ['page-viewer', 'backup', 'shop', 'quiz-bot']) project(w, n, n.includes('viewer') ? { 'manifest.json': '{"manifest_version":3}' } : files);
seed(w, list);
const r = await launch(w, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const { page } = r;
page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
/** Подложка строки под курсором шире самой строки на 12 px, а скрытая подсказка шире кнопки: это не ошибка. */
const shot = async (n: string): Promise<void> => { await page.waitForTimeout(250); await page.screenshot({ path: join(dir, `${n}.png`) }); const x = await page.evaluate(() => [...document.querySelectorAll('main, main *')].filter((e) => e.scrollWidth > e.clientWidth + 12 && !e.matches('[data-tip], :has([data-tip])') && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0 && !(e instanceof SVGElement)).map((e) => `${e.className || e.tagName} ${e.scrollWidth}>${e.clientWidth}`).slice(0, 5)); if (x.length) console.log(n, 'выходит за край:', x); };
/** Герои — в полосе, поэтому снимки не зависят от того, где мы сейчас: сперва Оружейная, потом герой с «Характеристик». */
const home = (): Promise<void> => page.locator('.pr-rail-item').first().click();
const open = async (name: string): Promise<void> => { await home(); const rest = page.locator('.pr-stage-more[aria-expanded=false]'); if (await rest.count() > 0) await rest.click(); await page.locator('.pr-hero-col').filter({ hasText: name }).click(); };
const back = (): Promise<void> => page.locator('.pr-back').click();
/** Имя целиком: «ИИ» без этого находится и в слове «версии». */
const gear = (stat: string): Promise<void> => page.locator('.pr-stats button').filter({ has: page.getByText(stat, { exact: true }) }).first().click();
const tab = (name: string): Promise<void> => page.locator('.pr-tabs nav button').filter({ hasText: name }).click();
await shot('01-armory');
await page.locator('.pr-rail-item').nth(3).hover(); await page.waitForTimeout(500); await shot('01a-rail-tip'); await page.mouse.move(600, 5);
await open('Диктофон'); await shot('02-hero');
await tab('История'); await shot('02a-history');
await page.locator('.pr-log-day li > button').first().click(); await page.locator('button.pr-log-stat').first().hover(); await page.waitForTimeout(600); await shot('02a-history-open');
await page.mouse.move(600, 5); await page.locator('.pr-log-day li').last().scrollIntoViewIfNeeded(); await shot('02a-history-end'); await tab('Характеристики');
await gear('Архитектура'); await page.locator('.pr-why summary').click(); await shot('02b-why-all'); await back();
await gear('Безопасность'); await shot('03-stat');
await page.locator('.pr-why summary').click(); await shot('03a-why'); await page.locator('.pr-why summary').click();
await page.locator('.pr-answer').first().click(); await page.getByRole('button', { name: 'Показать место' }).first().click(); await shot('04-evidence');
await page.locator('.pr-answer').first().click();
for (const id of ['Б3', 'Б4', 'Б5']) await page.locator('.pr-answer').filter({ hasText: KIT.get(id)!.title }).click();
await page.locator('.pr-hunt summary').first().click(); await page.locator('.pr-hunt').first().scrollIntoViewIfNeeded(); await shot('04a-hunt');
await page.locator('.pr-answer').filter({ hasText: KIT.get('Б8')!.title }).click(); await page.getByText('О чём модель не ответила').click(); await page.getByText('О чём модель не ответила').scrollIntoViewIfNeeded(); await shot('04a-hunt-missed'); await page.locator('.pr-answer').filter({ hasText: KIT.get('Б8')!.title }).click();
for (const id of ['Б3', 'Б4', 'Б5']) await page.locator('.pr-answer').filter({ hasText: KIT.get(id)!.title }).click();
const wounded = page.locator('.pr-answers > li').filter({ hasText: KIT.get('Б11')!.title });
await wounded.locator('.pr-answer').click(); await wounded.scrollIntoViewIfNeeded(); await shot('04b-flaws');
await wounded.getByText('Остальные доказательства').click(); await wounded.getByRole('button', { name: 'Открыть задание' }).scrollIntoViewIfNeeded(); await shot('04c-flaws-rest');
await tab('Характеристики'); await page.locator('.pr-gate h2 button').click(); await shot('02b-gate-open');
await tab('Задания'); await page.locator('.pr-whom').getByRole('button', { name: 'Для себя' }).click(); await shot('05a-quests-me'); await page.locator('.pr-card-side .pr-notice').last().scrollIntoViewIfNeeded(); await shot('05b-quests-unknown');
for (const [n, t] of [['05-quests', 'Задания'], ['06-lessons', 'Уроки'], ['07-trials', 'Испытания']] as const) { await tab(t); await shot(n); }
await page.locator('.pr-quests button').first().click(); await shot('08-trial-result');
await page.getByRole('button', { name: 'Новое испытание' }).click(); await page.waitForTimeout(600); await shot('09-bet');
await tab('Характеристики'); await page.getByRole('button', { name: /^Прокачать/ }).click(); await shot('10-quest');
// Задание в работе: сперва изменений нет, потом они появились в папке.
await page.getByRole('button', { name: 'Скопировать задание' }).click(); await page.getByText('Изменений пока не видно').waitFor(); await shot('10a-quest-sent');
writeFileSync(join(w.projects, 'recorder', 'src', 'new.ts'), 'export const x = 1;\n'); await page.getByText('Вижу изменения').waitFor({ timeout: 30_000 }); await shot('10b-quest-seen');
await page.getByRole('button', { name: 'Убрать задание' }).hover(); await page.waitForTimeout(500); await shot('10c-quest-drop-tip');
await page.getByRole('button', { name: 'Другой моделью' }).click(); await page.locator('.pr-sub').scrollIntoViewIfNeeded(); await shot('10d-quest-other'); await page.getByRole('button', { name: 'Отменить', exact: true }).click();
plan(w, { file: 'src/new.ts', quote: 'export const x', answers: { '*': { verdict: 'нет', why: 'Удаление выполняется без вопроса и без отмены' } } });
await page.getByRole('button', { name: 'Проверить работу' }).click(); await page.getByText('Пока не засчитано').waitFor({ timeout: 60_000 }); await shot('10f-quest-failed');
await page.locator('.pr-fixes').getByRole('button', { name: 'Не согласен' }).first().click(); await shot('10g-quest-dispute'); await page.locator('.pr-dispute').getByRole('button', { name: 'Отменить' }).click();
// Нашлось шесть исключений: список по одному, а при новой проверке — этапы и тот же список с нейтральным знаком.
const holes = ['Загрузку обновления нельзя отменить: пока файл скачивается и проверяется, кнопки отмены в окне нет, а сама она прервётся только через минуту без движения.', 'Список репозиториев ищется в фоне, и прервать поиск нельзя', 'Поиск моделей длится до сорока секунд без отмены', 'Проверка новой папки идёт без признака работы', 'Возврат в окно молча опрашивает GitHub', 'Ответы о библиотеках пересчитываются без хода работы'];
writeFileSync(join(w.projects, 'recorder', 'src', 'new.ts'), holes.map((_, i) => `export const x${i} = 1;`).join('\n'));
const found = { file: 'src/new.ts', line: 1, quote: 'export const x0', answers: { '*': { verdict: 'да', why: 'Найдено в коде' } } };
plan(w, { ...found, hunt: Object.fromEntries(KIT.assessed.flatMap((s) => KIT.of(s)).map((c) => [c.id, { outcome: 'нашёл', flaws: holes.map((what, i) => ({ what, harm: 'не опасно', file: 'src/new.ts', line: i + 1, quote: `export const x${i} = 1;` })) }])) });
await page.getByRole('button', { name: 'Проверить работу' }).click(); await page.getByText('Исправить: 6').waitFor({ timeout: 60_000 }); await shot('10h-quest-flaws');
await page.getByRole('button', { name: /^Показать все исключения/ }).click(); await page.locator('.pr-flaw').nth(1).click(); await shot('10i-quest-flaw-open');
writeFileSync(join(w.bin, 'hold'), ''); await page.getByRole('button', { name: 'Проверить работу' }).click(); await page.locator('.pr-steps .is-running').filter({ hasText: 'Код' }).waitFor({ timeout: 30_000 }); await page.waitForTimeout(600); await shot('10j-quest-checking');
rmSync(join(w.bin, 'hold')); await page.getByText('Исправить: 6').waitFor({ timeout: 60_000 });
writeFileSync(join(w.projects, 'recorder', 'src', 'new.ts'), 'export const x = 2;\n');
plan(w, { file: 'src/new.ts', quote: 'export const x', answers: { '*': { verdict: 'да', why: 'Найдено в коде' } } });
await page.getByRole('button', { name: 'Проверить работу' }).click(); await page.getByText('Вижу. Засчитано').waitFor({ timeout: 60_000 }); await shot('10e-quest-done'); plan(w, {});
// Два задания в работе: список, «Характеристики», Оружейная, выбор места и второе задание, пока проверяют первое.
await tab('Задания');
for (const n of [0, 1]) { await page.locator('section:last-of-type > .pr-quests button').first().click(); if (n === 1) await page.getByLabel('Текст для Claude Code').fill('Мой текст'); await page.getByRole('button', { name: 'Скопировать задание' }).click(); await page.getByRole('button', { name: 'Продолжить в Claude Code' }).waitFor(); await tab('Задания'); }
await page.locator('section:last-of-type > .pr-quests button').last().click(); await page.getByLabel('Текст для Claude Code').fill('Черновик'); await page.waitForTimeout(800); await shot('10k-quest-draft'); await tab('Задания');
g(join(w.projects, 'recorder'), 'worktree', 'add', '-q', '-b', 'fix', join(w.projects, 'recorder-fix'));
for (const d of ['recorder', 'recorder-fix']) writeFileSync(join(w.projects, d, 'src', 'two.ts'), 'export const y = 1;\n');
await page.getByText('Вижу изменения в 2 местах').first().waitFor({ timeout: 30_000 }); await shot('10l-quests-working');
await tab('Характеристики'); await shot('10m-hero-working'); await home(); await shot('10n-armory-working'); await open('Диктофон'); await tab('Задания');
await page.locator('.pr-quests button').first().click(); await page.getByRole('radio').first().scrollIntoViewIfNeeded(); await shot('10o-quest-pick');
writeFileSync(join(w.bin, 'hold'), ''); await page.getByRole('radio').first().check(); await page.getByRole('button', { name: 'Проверить работу' }).click(); await page.locator('.pr-steps').waitFor(); await tab('Задания'); await shot('10p-quests-checking');
await page.locator('.pr-quests button').nth(1).click(); await page.waitForTimeout(300); await shot('10q-quest-busy');
rmSync(join(w.bin, 'hold')); await tab('Характеристики'); await page.getByRole('button', { name: 'Проверить заново' }).waitFor({ timeout: 60_000 });
await page.getByRole('button', { name: 'Проверить заново' }).click(); await shot('11-assess');
await page.getByRole('button', { name: 'Настроить героя' }).click(); await shot('12-tune');
await page.getByRole('button', { name: 'Для своих' }).click(); await shot('12-tune-stage'); await page.getByRole('button', { name: 'Отменить' }).click();
await open('Календарь'); await shot('13-stale');
await page.locator('.pr-stats li').last().scrollIntoViewIfNeeded(); await shot('13c-no-ai'); await gear('ИИ'); await page.locator('.pr-answer').first().click(); await shot('13d-no-ai-stat'); await back(); await gear('Польза'); await page.getByRole('button', { name: 'Изменить', exact: true }).click(); await shot('13j-use-own');
await open('Планировщик'); await shot('13e-lantern'); await gear('ИИ'); await shot('13f-ai'); await back(); await gear('Польза'); await shot('13g-use'); await page.getByRole('button', { name: 'Изменить', exact: true }).click(); await shot('13h-use-form'); await page.getByLabel('Пользовались за 30 дней').fill('много'); await page.getByRole('button', { name: 'Сохранить' }).click(); await shot('13i-use-error'); await page.getByRole('button', { name: 'Отменить' }).click(); await back(); await gear('Переносимость'); await shot('13a-bag');
await page.locator('.pr-answer').first().click(); await page.getByRole('button', { name: 'Открыть задание' }).click(); await shot('13b-bag-quest');
await open('Билеты'); await shot('14-fresh');
await open('Путеводитель'); await shot('15-web');
await page.locator('.pr-rail-item').last().click(); await shot('16-settings');
await page.getByRole('button', { name: 'Подключить модель по API' }).click(); await page.getByRole('button', { name: 'Другой', exact: true }).click(); await shot('16a-settings-api');
await page.getByRole('button', { name: /^Данные и сеть/ }).click(); await shot('16b-settings-data');
await page.getByRole('switch').click(); await page.getByRole('switch', { checked: true }).waitFor(); await shot('16c-settings-net'); await page.getByRole('switch').click(); await page.getByRole('switch', { checked: false }).waitFor();
await page.getByRole('button', { name: /^Агенты/ }).click(); await shot('16e-agents-off'); await page.getByRole('switch', { name: 'Доступ для агентов' }).click(); await page.getByText('Как подключить').waitFor(); await shot('16f-agents-on');
for (const [n, t] of [['16g-agents-claude', 'Claude Code'], ['16h-agents-codex', 'Codex'], ['16i-agents-vscode', 'VS Code']] as const) { await page.getByRole('button', { name: t, exact: true }).click(); await shot(n); }
await page.getByRole('switch', { name: 'Видеть всех героев' }).click(); await page.getByText('и закрытые проекты тоже').waitFor(); await shot('16j-agents-all'); await page.getByRole('switch', { name: 'Сдавать работу на проверку' }).click(); await page.getByRole('switch', { name: 'Сдавать работу на проверку', checked: true }).waitFor(); await shot('16l-agents-submit'); await page.getByRole('button', { name: 'Без предела' }).click(); await page.getByText('все деньги на счёте').waitFor(); await shot('16n-agents-no-limit'); await page.locator('.pr-set-body').evaluate((e) => { e.scrollTop = e.scrollHeight; }); await shot('16k-agents-end');
{ // Настоящая `productrpg-mcp`: агент взял задание, исправил и сдал.
  const at = (await page.evaluate(() => window.prpg.agent()))!;
  const planner = join(w.projects, 'planner');
  const agent = agentUser(spawn(at.command, at.args, { cwd: planner }));
  await agent.ask('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code', version: '1' } });
  const keys = [...(await agent.tool('list_tasks')).text.matchAll(/Ключ: (\S+?)\.?(?: |$)/gm)].map((m) => m[1]!);
  const key = keys.find((k) => /^[ИНБ]\d+$/.test(k))!;
  const taken = /Номер задания: (q-[\w-]+)/.exec((await agent.tool('take_task', { task: key })).text)![1]!;
  plan(w, { answers: { '*': { verdict: 'нет', why: 'Удаление идёт сразу, без вопроса' } } });
  const settings = async (): Promise<void> => { await page.locator('.pr-rail-item').last().click(); await page.getByRole('button', { name: /^Агенты/ }).click(); };
  const task = async (): Promise<void> => { await open('Планировщик'); await tab('Задания'); await page.locator('.pr-quests button').first().click(); };
  await task(); await shot('16m-agent-took');
  writeFileSync(join(planner, 'src', 'new.ts'), 'export const x = 1;\n'); writeFileSync(join(w.bin, 'hold'), '');
  await agent.tool('submit_task', { task: taken }); await page.locator('.pr-steps').waitFor(); await shot('16n-agent-checking');
  await settings(); await shot('16o-agent-sent'); rmSync(join(w.bin, 'hold'));
  await agent.tool('get_task', { task: taken, wait: true }); await task(); await page.getByText('Пока не засчитано').first().waitFor(); await shot('16p-agent-failed');
  plan(w, {}); writeFileSync(join(planner, 'src', 'new.ts'), 'export const x = 2;\n');
  await agent.tool('submit_task', { task: taken }); await page.getByText('Вижу. Засчитано').waitFor({ timeout: 60_000 }); await shot('16q-agent-done');
  await page.getByRole('button', { name: 'К герою' }).click(); await tab('История'); await shot('16r-agent-history');
  agent.child.kill(); await settings();
}
await page.getByRole('switch', { name: 'Доступ для агентов' }).click(); await page.getByText('Как подключить').waitFor({ state: 'detached' });
await page.getByRole('button', { name: /^О программе/ }).click(); await shot('16d-settings-about');
await page.locator('.pr-rail-item').nth(-2).click(); await page.waitForTimeout(800); await shot('17-add');
await page.locator('.pr-item').first().click(); await shot('18-add-form');
await page.getByRole('button', { name: 'Для своих' }).click(); await shot('18-add-stage');
await page.getByRole('button', { name: 'GitHub', exact: true }).click(); await shot('19-github');
await open('Билеты'); await page.getByRole('button', { name: /^Изучить/ }).first().click();
await page.locator('.pr-form .pr-check').filter({ hasText: 'Anthropic' }).locator('input').check();
const hold = join(w.bin, 'hold');
/** Довести оценку до вида, который нужен для снимка: кто держится, кто падает, сколько будто бы прошло. */
const run = async (n: string, held: string, broken: string, ready: number, later: number): Promise<void> => {
  writeFileSync(hold, held); plan(w, { broken });
  // После первой оценки форма предлагает только изменения, а снимку нужен весь продукт.
  const whole = page.getByText('Весь продукт', { exact: true });
  if (await whole.count() > 0) await whole.first().click();
  await page.getByRole('button', { name: 'Начать оценку' }).click();
  if (!broken) await page.locator('.pr-run-bar.is-prep').waitFor({ timeout: 5_000 }).then(() => page.screenshot({ path: join(dir, '19a-run-prep.png') }), () => console.log('подготовка прошла раньше снимка'));
  await page.waitForFunction((x) => document.querySelectorAll('.pr-run-bar .is-done').length === x, ready, { timeout: 60_000 });
  await page.evaluate((ms) => { const real = Date.now.bind(Date); Date.now = () => real() + ms; }, later);
  await page.waitForTimeout(1_200); await shot(n);
  if (!broken) { await home(); await shot('19d-armory-run'); await page.getByRole('button', { name: 'Смотреть' }).click(); }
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
// Для кого продукт: герой «для себя», его «Польза» и задания, переход выше.
const mine = world(`shots-stage-${scheme}`);
const own = Object.fromEntries(Object.entries(sample('c')).filter(([id]) => kitFor({ type: 'app', stage: 'me', off: [] }).get(id)));
const other = { beast: 'owl' as const, hue: 'green' as const, assessedAt: day(0) };
seed(mine, [hero('recorder', { name: 'Диктофон', beast: 'fox', hue: 'yellow', stage: 'me', answers: own, assessedAt: day(0) }), hero('notes', { name: 'Заметки для всей семьи и друзей', stage: 'circle', answers: sample('b'), ...other })]);
const st = await launch(mine, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const snap = async (n: string): Promise<void> => { await st.page.waitForTimeout(300); await st.page.screenshot({ path: join(dir, `${n}.png`) }); };
await st.page.locator('.pr-hero-col').first().waitFor(); await snap('23-stage-armory');
await st.page.locator('.pr-hero-col').filter({ hasText: 'Диктофон' }).click(); await snap('23a-stage-me');
await st.page.locator('.pr-stats button').filter({ hasText: 'Польза' }).click(); await snap('23b-stage-use'); await st.page.locator('.pr-back').click();
await st.page.locator('.pr-tabs nav button').filter({ hasText: 'Задания' }).click(); await snap('23c-stage-quests');
await st.page.getByRole('button', { name: 'Настроить героя' }).click(); await st.page.getByRole('button', { name: 'Для всех' }).click(); await snap('23d-stage-change');
await st.page.getByRole('button', { name: 'Сменить', exact: true }).click(); await st.page.waitForTimeout(400); await st.page.locator('.pr-tabs nav button').filter({ hasText: 'Характеристики' }).click(); await snap('23e-stage-up');
await st.page.locator('.pr-doubts').getByRole('button', { name: 'Доспросить' }).click(); await snap('23f-stage-assess');
await st.close();
// Что прокачиваем: выбор у изученного героя, его карточка и выбор при добавлении.
const picks = world(`shots-pick-${scheme}`);
seed(picks, [hero('recorder', { name: 'Диктофон', beast: 'fox', hue: 'yellow', answers: sample('c'), assessedAt: day(0) }), hero('notes', { name: 'Заметки', off: ['sp', 'use'], ...other })]);
project(picks, 'desktop-notes', { 'package.json': '{"name":"demo"}', 'src/a.ts': 'export const a = 1;' });
const pk = await launch(picks, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const view = async (n: string): Promise<void> => { await pk.page.waitForTimeout(300); await pk.page.screenshot({ path: join(dir, `${n}.png`) }); };
await pk.page.locator('.pr-hero-col').filter({ hasText: 'Диктофон' }).click(); await pk.page.getByRole('button', { name: 'Настроить героя' }).click();
const group = pk.page.getByRole('group', { name: 'Что прокачиваем' });
for (const n of ['Скорость', 'Релиз', 'ИИ']) await group.getByRole('button', { name: n }).click();
await group.scrollIntoViewIfNeeded(); await view('24-pick-change');
await pk.page.getByRole('button', { name: 'Сменить', exact: true }).click(); await pk.page.waitForTimeout(400); await view('24a-pick-after');
await pk.page.locator('.pr-tabs nav button').filter({ hasText: 'Характеристики' }).click(); await view('24b-pick-hero');
await pk.page.keyboard.press('Meta+n'); await pk.page.locator('.pr-item').first().click();
const adding = pk.page.getByRole('group', { name: 'Что будем прокачивать' });
for (const n of ['Скорость', 'Польза']) await adding.getByRole('button', { name: n }).click();
await adding.scrollIntoViewIfNeeded(); await view('24c-pick-add');
await pk.close();

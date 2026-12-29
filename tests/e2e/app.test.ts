import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { asar, commit, g, put } from '../helpers.ts';
import { kitOf } from '../../src/core/checks.ts';
import { heroLevel } from '../../src/core/levels.ts';
import type { Hero } from '../../src/contract/state.ts';
import type { Answers } from '../../src/core/types.ts';
import { failed, hero, launch, plan, project, sample, seed, world, type Running, type World } from './world.ts';

const KIT = kitOf('app');

const APP = {
  'package.json': '{"type":"module","name":"demo","productName":"Демо","main":"main.js","devDependencies":{"electron":"^43.0.0"},"scripts":{"test":"vitest run"}}',
  '.gitignore': 'node_modules\n', 'README.md': '# Демо\n\nСчитает суммы.\n',
  'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\nexport const quiet = (a: number): number => a * 2;\n',
  'src/sum.test.ts': "import { expect, it } from 'vitest';\nimport { quiet, sum } from './sum.ts';\nit('складывает', () => expect(sum(2, 3)).toBe(5));\nit('молчит', () => { quiet(1); });\n",
};
let open: Running | null = null;
afterEach(async (t) => { if (open && t.task.result?.state === 'fail') await failed(open, t.task.name); await open?.close().catch(() => undefined); open = null; });
const start = async (w: World, o: Parameters<typeof launch>[1] = {}): Promise<Running> => (open = await launch(w, o));
const button = (r: Running, name: string | RegExp, exact = true) => r.page.getByRole('button', { name, ...(typeof name === 'string' ? { exact } : {}) }).first();
/** Полоса не в счёт: имена героев в ней есть на любом экране. */
const text = (r: Running, t: string | RegExp) => r.page.getByText(t).and(r.page.locator(':not(.pr-rail *)')).first();
const folder = (id: string, path: string) => [{ id: `src-${id}`, kind: 'folder' as const, path, remote: null }];
const levelOf = (a: Answers): number => heroLevel(KIT, a).level!;
const state = (r: Running) => r.page.evaluate(() => window.prpg.call('state'));

describe('повторная оценка', () => {
  it('код тот же — пересчёт без модели, правка — только изменения, другая модель — весь продукт', async () => {
    const w = world('again');
    const dir = project(w, 'demo', APP);
    // Живых прогонов в коде нет: честный ответ о них — «неизвестно».
    plan(w, { answers: { '*': { verdict: 'да', why: 'Найдено в коде' }, ...Object.fromEntries(KIT.of('sp').filter((c) => c.measured).map((c) => [c.id, { verdict: 'неизвестно', why: 'Замеров в коде нет' }])) } });
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), readers: ['claude'] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'Изучить').click();
    // Первую оценку сравнивать не с чем.
    expect(await text(r, 'Что прочитать').count()).toBe(0);
    const only = async (): Promise<void> => { for (const c of await r.page.locator('.pr-aside-list input').all()) await c.setChecked(false); await r.page.locator('.pr-aside-list .pr-check').filter({ hasText: 'Скорость' }).locator('input').check(); };
    await only();
    await button(r, 'Начать оценку').click();
    const idle = (): Promise<unknown> => expect.poll(async () => { const s = await state(r); return s.jobs.length === 0 && s.heroes[0]!.runs.length; }, { timeout: 60_000 }).toBeTruthy();
    await idle();
    const again = async (): Promise<void> => { await button(r, /^Проверить заново|^Проверить: |^Изучить/).click(); await text(r, 'Что прочитать').waitFor(); await only(); };
    await again();
    await button(r, 'Пересчитать').click();
    await expect.poll(async () => (await state(r)).heroes[0]!.runs.length, { timeout: 60_000 }).toBe(2);
    expect((await state(r)).heroes[0]!.runs.at(-1)).toMatchObject({ changes: true, by: null, input: 0 });
    commit(dir, { 'docs/note.md': 'Заметка\n' });
    await again();
    await text(r, /изменился 1 файл\./).waitFor();
    // Другой моделью сравнить нельзя: выбран весь продукт.
    await button(r, 'Sonnet').click();
    await text(r, 'Прошлый раз отвечала другая модель').waitFor();
    expect(await r.page.locator('input[name=read]').first().isDisabled()).toBe(true);
    await button(r, 'Начать оценку').waitFor();
    await button(r, 'Opus').click();
    await button(r, 'Проверить изменения').click();
    await expect.poll(async () => (await state(r)).heroes[0]!.runs.length, { timeout: 60_000 }).toBe(3);
    const h = (await state(r)).heroes[0]!;
    expect(h.left).toBeNull();
    expect(h.runs.at(-1)!.kinds!.sift).toMatchObject({ asks: 1 });
    expect(Object.values(h.answers).some((a) => a.kept)).toBe(true);
  });
});

describe('форма оценки', () => {
  it.each([[1280, 640], [1435, 840], [900, 600]])('в окне %i × %i панель с кнопкой не закрывает согласие', async (width, height) => {
    const w = world(`foot-${width}-${height}`);
    plan(w, {});
    const by = { runner: 'claude' as const, model: 'opus', effort: 'medium' };
    const at = new Date().toISOString();
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), answers: sample('c'), assessedAt: at, runs: [{ id: 'r1', reason: 'assess', at, ms: 60_000, by, stats: [...KIT.assessed], input: 1, output: 1, usd: null }] })]);
    const r = await start(w, { width, height });
    await text(r, 'Демо').click();
    await button(r, /^Проверить заново|^Изучить/).click();
    await text(r, 'Что прочитать').waitFor();
    const consent = r.page.locator('.pr-form .pr-check').filter({ hasText: 'Anthropic' });
    await consent.waitFor();
    // Прокрутили до конца: всё, что есть в форме, стоит над панелью.
    const gap = await r.page.locator('.pr-assess').evaluate((m) => { m.scrollTop = m.scrollHeight; const last = [...m.querySelectorAll('.pr-form > *, .pr-aside > *')].map((e) => e.getBoundingClientRect()).filter((b) => b.left < m.querySelector('.pr-foot')!.getBoundingClientRect().right); return m.querySelector('.pr-foot')!.getBoundingClientRect().top - Math.max(...last.map((b) => b.bottom)); });
    expect(gap).toBeGreaterThanOrEqual(0);
    await consent.locator('input').check();
    expect(await button(r, 'Начать оценку').isEnabled()).toBe(true);
  });
});

describe('весь круг', () => {
  it('первый запуск → герой → оценка → задание → новый уровень', async () => {
    const w = world('circle');
    const dir = project(w, 'demo', APP);
    plan(w, { answers: { '*': { verdict: 'да', why: 'Найдено в коде' }, И8: { verdict: 'нет', why: 'Удаление идёт сразу, без вопроса' } } });
    let r = await start(w);
    await button(r, 'Войти в Оружейную').click();
    await text(r, 'Здесь пока никого').waitFor();
    await r.page.keyboard.press('Meta+n');
    await r.page.locator('.pr-item').first().click();
    const name = r.page.getByLabel('Название');
    await name.fill('Мой продукт');
    await button(r, 'Приложение').click();
    await button(r, 'Для всех').click();
    await button(r, 'Добавить и изучить').click();
    // Без согласия код никто не читает.
    expect(await button(r, 'Начать оценку').isDisabled()).toBe(true);
    await r.page.locator('.pr-form .pr-check').filter({ hasText: 'Anthropic' }).locator('input').check();
    writeFileSync(join(w.bin, 'hold'), '');
    await button(r, 'Начать оценку').click();
    await text(r, 'Сейчас посмотрю').waitFor();
    await text(r, 'Сейчас читает: 3').waitFor();
    expect(await r.page.locator('.pr-run-bar i').count()).toBe(11);
    expect(await r.page.locator('.pr-run-bar i.is-running').count()).toBe(3);
    expect(await r.page.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('0 из 11 готово');
    await text(r, /^1 обращение к файлам · /).first().waitFor();
    rmSync(join(w.bin, 'hold'));
    await text(r, 'Следующее задание').waitFor({ timeout: 90_000 });
    expect(g(dir, 'status', '--porcelain')).toBe('');
    const before = (await state(r)).heroes[0]!.level.stats.ui;
    expect(before.wounds).toEqual(['И8']);

    await button(r, /^Плащ/).click();
    await r.page.locator('.pr-answer').first().click();
    await text(r, 'Удаление идёт сразу, без вопроса').waitFor();
    await button(r, 'Открыть задание').click();
    await r.page.getByLabel('Текст для Claude Code').waitFor();
    await button(r, 'Начать в Claude Code').click();
    await text(r, 'Чат открыт').waitFor();
    const url = (await r.opened())[0]!;
    expect(url).toMatch(/^claude:\/\/code\/new\?/);
    expect(new URL(url).searchParams.get('folder')).toBe(dir);

    // Не доделали: уровень на месте, причина названа.
    commit(dir, { 'src/undo.ts': 'export const undo = 1;\n' });
    await button(r, 'Проверить работу').click({ timeout: 30_000 });
    await text(r, 'Пока не засчитано').waitFor({ timeout: 60_000 });
    expect((await state(r)).heroes[0]!.level.stats.ui.level).toBe(before.level);
    // Доделали.
    plan(w, { file: 'src/undo.ts', quote: 'export const undo' });
    put(dir, { 'src/undo.ts': 'export const undo = 2;\n' });
    commit(dir, {}, 'отмена');
    await button(r, 'Проверить работу').click({ timeout: 30_000 });
    await text(r, 'Вижу. Засчитано').waitFor({ timeout: 60_000 });
    const after = (await state(r)).heroes[0]!.level.stats.ui;
    expect(after.wounds).toEqual([]);
    expect(after.level!).toBeGreaterThan(before.level!);
    // Итог говорит, что изменилось. Отобрано было одно место, и чинить дальше не зовём: остальное попутно.
    await text(r, /^Уровень героя: \d+ → \d+\. Ранение залечено\.$/).waitFor();
    expect(await r.page.getByText('ранение', { exact: true }).count()).toBe(0);
    await text(r, 'Главное сделано.').waitFor();
    await button(r, 'К герою').click();
    await r.page.locator('.pr-tabs nav [aria-current=page]').filter({ hasText: 'Характеристики' }).waitFor();

    await r.close();
    r = await start(w);
    await text(r, 'Мой продукт').waitFor();
    expect((await state(r)).heroes[0]!.level.stats.ui.level).toBe(after.level);
  });

  it('готовая сборка с app.asar читается и внутри Electron: ключ в ней найден, чистая — «да»; недочитанную пробуем снова', async () => {
    const w = world('asar');
    const old = (why: string, checkVersion: number): Answers => ({ Б1: { id: 'Б1', verdict: 'unknown', why, evidence: [], judge: { by: 'program' }, at: new Date().toISOString(), checkVersion } });
    const now = KIT.of('sec').find((c) => c.id === 'Б1')!.version;
    const key = ['sk', 'ant', 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi5C'].join('-');
    const build = (name: string, code: string): string => {
      const dir = project(w, name, APP);
      const at = join(dir, 'release/mac-arm64/Demo.app/Contents/Resources');
      mkdirSync(at, { recursive: true });
      writeFileSync(join(at, 'app.asar'), asar({ 'out/main.js': code }));
      return dir;
    };
    seed(w, [
      hero('dirty', { name: 'С ключом', answers: old('x', now - 1), sources: folder('dirty', build('dirty', `const k = "${key}";`)) }),
      hero('clean', { name: 'Чистый', answers: old('Но готовую сборку прочитать целиком не вышло: x', now), sources: folder('clean', build('clean', 'const a = 1;')) }),
    ]);
    const r = await start(w);
    const of = async (id: string): Promise<string> => (await state(r)).heroes.find((h) => h.id === `hero-${id}`)!.answers['Б1']!.verdict;
    await expect.poll(async () => [await of('dirty'), await of('clean')], { timeout: 30_000 }).toEqual(['no', 'yes']);
  });

  it('уровень упал без правок кода: причина под уровнем и в истории, раскрывается с клавиатуры', async () => {
    const w = world('why');
    const dir = project(w, 'why', APP);
    const heads = { 'src-why': g(dir, 'rev-parse', 'HEAD') };
    const at = new Date(Date.now() - 86_400_000).toISOString();
    const answers = Object.fromEntries(KIT.of('sec').map((c) => [c.id, { id: c.id, verdict: 'yes' as const, why: 'Найдено в коде', evidence: [{ kind: 'quote' as const, file: 'src/sum.ts', line: 1, quote: 'export const sum', status: 'verified' as const }], judge: { by: 'model' as const, runner: 'claude' as const, model: 'claude-opus-5-5', effort: 'medium' }, at, checkVersion: c.version, base: heads }]));
    const older = Array.from({ length: 24 }, (_, i) => ({ at: new Date(Date.now() - (26 - i) * 86_400_000).toISOString(), stat: 'ui' as const, from: i % 9, to: (i % 9) + 1, note: 'Оценка' }));
    seed(w, [hero('why', { name: 'Причина', answers, assessedAt: at, assessedHeads: { sec: heads }, readers: ['claude'], sources: folder('why', dir), changes: older }), hero('other', { name: 'Второй' })]);
    plan(w, { answers: { '*': { verdict: 'да', why: 'Найдено в коде' } }, hunt: { Б3: { outcome: 'нашёл', flaws: [{ what: 'Ключ лежит открыто', harm: 'опасно', file: 'src/sum.ts', line: 2, quote: 'export const quiet' }] } } });
    const r = await start(w);
    await button(r, /Причина/).click();
    await button(r, /^Щит/).click();
    expect(await r.page.locator('.pr-why').count()).toBe(0);
    await button(r, 'Проверить: безопасность').click();
    await button(r, 'Начать оценку').click();
    await button(r, /^Щит/).click({ timeout: 60_000 });
    const why = r.page.locator('.pr-why');
    await why.waitFor({ timeout: 60_000 });
    const row = (await state(r)).heroes.find((h) => h.name === 'Причина')!.changes.at(-1)!;
    expect(row).toMatchObject({ stat: 'sec', from: 10, code: 'same' });
    expect(row.items).toContainEqual({ check: 'Б3', from: 'yes', to: 'no', cause: 'search' });
    expect(await why.locator('summary').innerText()).toContain(`Было 10, стало ${row.to}: `);
    expect(await why.locator('summary').innerText()).toContain('Файлы с прошлой проверки не менялись');
    const line = why.getByText('Впервые искали исключения и нашли');
    expect(await line.isVisible()).toBe(false);
    await why.locator('summary').focus();
    await r.page.keyboard.press('Enter');
    await line.waitFor();
    await r.page.keyboard.press('Escape');
    // История — своя вкладка: сама оценка и пересчёт при запуске вверху, прежние записи ниже.
    await button(r, 'История').click();
    const log = r.page.locator('.pr-log');
    const rows = log.locator('.pr-log-day li');
    expect(await rows.count()).toBe(20);
    expect(await rows.first().innerText()).toMatch(/Оценка: безопасность[\s\S]*1 характеристика[\s\S]*Вы, /);
    await rows.first().locator('button').focus();
    await r.page.keyboard.press('Enter');
    await rows.first().getByText('Проверка стала строже').waitFor();
    await rows.first().getByText('Отвечала модель').waitFor();
    expect(await rows.first().locator('.pr-log-more button', { hasText: 'Безопасность' }).getAttribute('data-tip')).toContain('Файлы с прошлой проверки не менялись');
    await button(r, 'Показать раньше').focus();
    await r.page.keyboard.press('Enter');
    await expect.poll(() => rows.count()).toBe(26);
    expect(await rows.nth(20).evaluate((e) => e === document.activeElement)).toBe(true);
    // Из события — в характеристику и обратно в ленту: раскрытое и «раньше» на месте.
    await rows.first().locator('.pr-log-more button', { hasText: 'Безопасность' }).click();
    await why.waitFor();
    await r.page.keyboard.press('Escape');
    expect(await rows.count()).toBe(26);
    expect(await rows.first().locator('.pr-log-more').count()).toBe(1);
    await log.locator('.pr-chip', { hasText: 'Испытания' }).click();
    await text(r, 'Испытаний ещё не было.').waitFor();
    expect(await rows.count()).toBe(0);
    await log.locator('.pr-chip', { hasText: 'Оценки' }).click();
    expect(await rows.count()).toBe(20);
  });

  it('первая проверка сорвалась: история видна и у героя без уровня; идущая проверка — верхней строкой', async () => {
    const w = world('log-first');
    const dir = project(w, 'demo', APP);
    const at = new Date(Date.now() - 3_600_000).toISOString();
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), readers: ['claude'], runs: [{ id: 'r1', reason: 'assess', at, ms: 9_000, by: { runner: 'claude', model: 'opus', effort: 'medium' }, stats: [], asked: 11, input: 0, output: 0, usd: null, level: { from: null, to: null }, end: { how: 'failed', why: 'Кончился лимит Claude Code' } }] })]);
    plan(w, { answers: { '*': { verdict: 'да', why: 'Найдено в коде' } } });
    writeFileSync(join(w.bin, 'hold'), '');
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'История').click();
    await text(r, 'Кончился лимит Claude Code').waitFor();
    expect(await r.page.locator('.pr-tabs nav button').allInnerTexts()).toEqual(['Характеристики', 'История']);
    const id = (await state(r)).heroes[0]!.id;
    await r.page.evaluate((x) => window.prpg.call('assess', x, ['ui'], { runner: 'claude', model: 'opus', effort: 'medium' }, true), id);
    const first = r.page.locator('.pr-log-day li').first();
    await expect.poll(() => first.innerText()).toMatch(/Оценка: интерфейс[\s\S]*Вы, сейчас[\s\S]*Идёт, /);
    // Плашки о той же проверке над лентой нет.
    expect(await r.page.locator('.pr-notice.is-busy').count()).toBe(0);
    await first.locator('button').click();
    await button(r, 'Остановить').click();
    await expect.poll(async () => (await state(r)).jobs.length, { timeout: 20_000 }).toBe(0);
    await button(r, 'История').click();
    await expect.poll(() => first.innerText()).toContain('Вы остановили проверку');
    expect(await first.innerText()).toContain('Остановлено');
  });

  it('испытание: ставка, бой, пробитая атака становится заданием', async () => {
    const w = world('trial');
    // Своя настройка: иначе vitest найдёт нашу, этажом выше.
    const dir = project(w, 'demo', { ...APP, 'vitest.config.ts': 'export default {};\n' });
    symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
    const hit = (before: string, after: string, title: string) => ({ title, file: 'src/sum.ts', before, after, hidden: true });
    plan(w, { attacks: [hit('a + b', 'a - b', 'Сумма неверна'), hit('a * 2', 'a * 3', 'Удвоение неверно')] });
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: new Date().toISOString(), readers: ['claude'] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'Испытания').click();
    await button(r, 'Испытать').click();
    await button(r, '7').click();
    expect(await button(r, 'Начать испытание').isDisabled()).toBe(true);
    await r.page.locator('.pr-check').filter({ hasText: 'Разрешаю запускать' }).locator('input').check();
    await button(r, 'Начать испытание').click();
    await text(r, 'Отбито 1 из 2').waitFor({ timeout: 90_000 });
    await text(r, 'Удвоение неверно').waitFor();
    await button(r, 'Пересмотреть бой').click();
    await text(r, 'Удар 1 из 12').waitFor();
    await button(r, 'Сразу к итогу').click();
    await button(r, 'Открыть задание').click();
    await r.page.getByLabel('Текст для Claude Code').waitFor();
    expect(g(dir, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(w.data, 'trials')) ? readdirSync(join(w.data, 'trials')) : []).toEqual([]);
  });
});

describe('ничего не теряется', () => {
  it('открыть задание — только прочитать; набранное сохраняется черновиком, а правки и работу можно убрать и вернуть', async () => {
    const w = world('keep');
    const dir = project(w, 'demo', APP);
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: new Date().toISOString(), readers: ['claude'] })]);
    const r = await start(w);
    const tasks = async () => (await state(r)).heroes[0]!.tasks;
    const kept = async () => (await tasks()).filter((q) => q.edited || q.state !== 'open').map((q) => q.state);
    const quests = async (): Promise<void> => { await r.page.locator('.pr-tabs nav [aria-current=page]').filter({ hasText: 'Задания' }).waitFor(); };
    await text(r, 'Демо').click();
    await button(r, 'Задания').click();
    const rows = r.page.locator('.pr-quests button');
    const all = await rows.count();
    // Два подряд: ни уведомления, ни «Убрать», в работе ничего.
    for (const n of [0, 1]) {
      await rows.nth(n).click();
      await r.page.getByLabel('Текст для Claude Code').waitFor();
      expect(await button(r, /^Убрать/).count()).toBe(0);
      await button(r, 'Все задания').click();
      await quests();
    }
    expect(await r.page.locator('.hx-toast').count()).toBe(0);
    expect([await kept(), await rows.count(), await text(r, 'В работе').count()]).toEqual([[], all, 0]);
    const field = r.page.getByLabel('Текст для Claude Code');
    const title = await rows.nth(0).locator('b').innerText();
    await rows.nth(0).click();
    await field.fill('Мой текст задания');
    // Уходим сразу: полсекунды на запись ещё не прошло.
    await r.page.keyboard.press('Meta+,');
    await button(r, /^Исполнители/).waitFor();
    await expect.poll(async () => (await tasks()).find((q) => q.edited)?.text).toBe('Мой текст задания');
    await r.page.keyboard.press('Escape');
    await text(r, 'Демо').click();
    await button(r, 'Задания').click();
    // Другое задание черновик не трогает.
    await rows.nth(1).click();
    expect(await field.inputValue()).not.toBe('Мой текст задания');
    await button(r, 'Все задания').click();
    await rows.filter({ hasText: 'Есть ваши правки' }).click();
    expect(await field.inputValue()).toBe('Мой текст задания');
    // Дописали и сразу убрали: вернётся с последним словом, а ошибок нет.
    await field.fill('Мой текст задания, дописал');
    await button(r, 'Убрать правки').click();
    await quests();
    expect(await text(r, 'Есть ваши правки').count()).toBe(0);
    await rows.nth(0).click();
    expect(await field.inputValue()).toContain('Задание ProductRPG');
    await button(r, 'Вернуть').click();
    await expect.poll(() => field.inputValue()).toBe('Мой текст задания, дописал');
    expect(await r.page.locator('.hx-toast--danger').count()).toBe(0);
    // Скопировать — тоже начать: иначе сделанное нечем проверить.
    await button(r, 'Скопировать задание').click();
    await expect.poll(kept).toEqual(['sent']);
    await button(r, 'Убрать задание').click();
    // Открывали из заданий — туда и вернулись.
    await quests();
    expect(await kept()).toEqual([]);
    await button(r, 'Вернуть').click();
    await expect.poll(kept).toEqual(['sent']);
    await r.page.getByRole('heading', { name: title }).waitFor();
  });

  it('печатали, пока задание начинается, — набранное не пропало; убрали урок и такое же задание — вернуть можно оба', async () => {
    const w = world('typing');
    const dir = project(w, 'demo', APP);
    const answers = sample('c');
    const lesson = { id: 'q-lesson', plan: { key: 'И8', checks: ['И8'], title: KIT.get('И8')!.todo, why: 'Нет', wound: false, gains: [] }, text: 'Урок', state: 'sent' as const, openedAt: new Date().toISOString(), base: {}, lesson: { teacher: 'hero-x', check: 'И8' } };
    const { lesson: _, ...plain } = lesson;
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers, assessedAt: new Date().toISOString(), readers: ['claude'], tasks: [lesson, { ...plain, id: 'q-plain' }] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'Задания').click();
    const rows = r.page.locator('.pr-quests:not(.pr-later *) button');
    for (const n of [2, 1]) {
      await expect.poll(async () => (await state(r)).heroes[0]!.tasks.length).toBe(n);
      // Правый край первой строки закрыт уведомлением о прошлом.
      await rows.first().click({ position: { x: 40, y: 20 } });
      await button(r, 'Убрать задание').click();
      await r.page.locator('.pr-tabs nav [aria-current=page]').waitFor();
    }
    const undo = r.page.getByRole('button', { name: 'Вернуть' });
    expect(await undo.count()).toBe(2);
    await undo.first().click();
    await undo.first().click();
    await expect.poll(async () => (await state(r)).heroes[0]!.tasks.map((q) => q.id).sort()).toEqual(['q-lesson', 'q-plain']);
    await button(r, 'Все задания').click();
    await rows.last().click();
    const field = r.page.getByLabel('Текст для Claude Code');
    await field.waitFor();
    await field.press('Meta+a');
    const words = 'Печатаю без остановки, пока программа обходит папки';
    await Promise.all([
      field.pressSequentially(words, { delay: 40 }),
      r.page.evaluate(async () => { const h = (await window.prpg.call('state')).heroes[0]!; await window.prpg.call('startQuest', h.id, h.tasks.at(-1)!.id); }),
    ]);
    await expect.poll(async () => (await state(r)).heroes[0]!.tasks.find((q) => q.text === words)?.state).toBe('sent');
    expect(await field.inputValue()).toBe(words);
  });

  it('два задания в работе: видны в списке и одной строкой, пока одно проверяют, другое читается, а место выбирает человек', async () => {
    const w = world('two');
    plan(w, { file: 'src/new.ts', quote: 'export const n', answers: { '*': { verdict: 'да', why: 'Найдено в коде' } } });
    const dir = project(w, 'demo', APP);
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: new Date().toISOString(), readers: ['claude'] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'Задания').click();
    const work = r.page.locator('section').filter({ has: r.page.getByRole('heading', { name: 'В работе' }) }).locator('.pr-quests button');
    const rest = r.page.locator('section').filter({ has: r.page.getByRole('heading', { name: /^(Сначала это|Ещё критичное)$/ }) }).locator('.pr-quests button');
    const count = await rest.count();
    for (const n of [1, 2]) {
      await rest.nth(0).click();
      await button(r, n === 1 ? 'Начать в Claude Code' : 'Скопировать задание').click();
      await button(r, 'Продолжить в Claude Code').waitFor();
      await button(r, 'Все задания').click();
      await expect.poll(() => work.count()).toBe(n);
    }
    expect(await rest.count()).toBe(count - 2);
    expect(await r.page.locator('.pr-tabs nav [data-count]').getAttribute('data-count')).toBe(String(count));
    await button(r, 'Характеристики').click();
    await text(r, 'В работе 2 задания').waitFor();
    await button(r, 'К заданиям').click();
    // Изменения в папке и в копии: чьи они, спрашиваем.
    const copy = join(w.projects, 'demo-fix');
    g(dir, 'worktree', 'add', '-q', '-b', 'fix', copy);
    writeFileSync(join(dir, 'src/new.ts'), 'export const n = 1;\n');
    writeFileSync(join(copy, 'src/new.ts'), 'export const n = 2;\n');
    await r.page.evaluate(() => window.prpg.call('refreshHeroes'));
    await work.filter({ hasText: 'Вижу изменения в 2 местах' }).first().click();
    await text(r, 'В работе ещё 1 задание: изменения могли сделать и по нему. Выберите, где сделано это.').waitFor();
    expect(await button(r, 'Проверить работу').isEnabled()).toBe(false);
    await r.page.getByRole('radio').nth(1).check();
    writeFileSync(join(w.bin, 'hold'), '');
    await button(r, 'Проверить работу').click();
    await r.page.locator('.pr-steps').waitFor();
    await button(r, 'Все задания').click();
    await work.nth(1).click();
    await r.page.getByLabel('Текст для Claude Code').waitFor();
    await text(r, 'Герой занят: проверить можно, когда он освободится').waitFor();
    expect([await r.page.locator('.pr-steps').count(), await button(r, 'Проверить работу').isEnabled()]).toEqual([0, false]);
    rmSync(join(w.bin, 'hold'));
    await expect.poll(async () => (await state(r)).jobs, { timeout: 60_000 }).toEqual([]);
    expect((await state(r)).heroes[0]!.tasks.map((q) => q.state).sort()).toEqual(['done', 'sent']);
  });

  it('остановленное испытание не показывает прошлый бой как новый', async () => {
    const w = world('halt');
    const dir = project(w, 'demo', { ...APP, 'package.json': '{"type":"module","name":"demo","scripts":{"test":"sleep 30"}}' });
    const attacks = [{ id: 't0-1', title: 'Старый удар', file: 'src/sum.ts', before: 'a', after: 'b', outcome: 'blocked' as const, by: 'тест' }];
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: new Date().toISOString(), readers: ['claude'], trials: [{ id: 't0', at: new Date().toISOString(), bet: 5, command: 'npm test', attacks, tests: 2, flaky: [], broken: [], ms: 1, oneRunMs: 1, by: null, spares: [] }] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'Испытания').click();
    await text(r, 'Удалось провести 1 из 12').waitFor();
    await button(r, 'Новое испытание').click();
    await button(r, '7').click();
    const box = r.page.locator('.pr-check').filter({ hasText: 'Разрешаю запускать' }).locator('input');
    await expect.poll(() => box.isEnabled()).toBe(true);
    await box.check();
    await button(r, 'Начать испытание').click();
    await text(r, 'Запускаю тесты без ошибок').waitFor({ timeout: 30_000 });
    await button(r, 'Остановить').click();
    await text(r, 'Вы остановили испытание').waitFor({ timeout: 30_000 });
    expect(await r.page.getByText('Отбито 1 из 1', { exact: true }).count()).toBeLessThan(2);
    await text(r, 'Сколько заметят тесты?').waitFor();
    expect((await state(r)).heroes[0]!.trials).toHaveLength(1);
  });

  it('данные не открылись — видна причина, повтор помогает', async () => {
    const w = world('fatal');
    seed(w, [hero('one', { name: 'Первый', sources: folder('one', join(w.projects, 'нет')) })]);
    const locked = join(w.data, 'snapshots', 'old');
    mkdirSync(locked, { recursive: true });
    writeFileSync(join(locked, 'a'), '');
    chmodSync(locked, 0o500);
    try {
      const r = await start(w);
      await text(r, 'Данные героев не открылись').waitFor();
      chmodSync(locked, 0o700);
      await button(r, 'Открыть заново').click();
      await text(r, 'Первый').waitFor();
    } finally { if (existsSync(locked)) chmodSync(locked, 0o700); }
  });
});

describe('окно', () => {
  it('удаление героя отменяется, папку можно указать заново, Escape возвращает', async () => {
    const w = world('tune');
    const dir = project(w, 'moved', APP);
    seed(w, [hero('one', { name: 'Первый', sources: folder('one', join(w.projects, 'старое место')) })]);
    const r = await start(w, { pick: dir });
    await text(r, 'Первый').click();
    await text(r, 'Папки больше нет на месте').waitFor();
    await button(r, 'Настроить героя').click();
    await button(r, 'Указать новую папку').click();
    await r.page.waitForFunction(() => !document.querySelector('.pr-bad'));
    expect((await state(r)).heroes[0]!.sources[0]).toMatchObject({ path: dir });
    await button(r, 'Удалить героя').click();
    await text(r, 'Здесь пока никого').waitFor();
    await button(r, 'Вернуть').click();
    await text(r, 'Первый').waitFor();
    await r.page.keyboard.press('Meta+,');
    await button(r, /^Исполнители/).waitFor();
    await r.page.keyboard.press('Escape');
    await text(r, 'Первый').waitFor();
  });

  it('папка героев не читается: говорим почему и не уверяем, что героев нет', async () => {
    const w = world('unread');
    seed(w, [hero('one', { name: 'Первый' })]);
    chmodSync(join(w.data, 'heroes'), 0o000);
    try {
      const r = await start(w);
      await text(r, /Нет доступа к .*heroes\..*откройте ProductRPG заново/).waitFor();
      expect(await r.page.getByText('Здесь пока никого').count()).toBe(0);
    } finally { chmodSync(join(w.data, 'heroes'), 0o700); }
  });

  it('работу можно остановить, а закрытие посреди работы не портит данные', async () => {
    const w = world('stop');
    const dir = project(w, 'demo', APP);
    plan(w, {});
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), readers: ['claude'] })]);
    writeFileSync(join(w.bin, 'hold'), '');
    let r = await start(w);
    const run = async (): Promise<void> => { await text(r, 'Демо').click(); await button(r, 'Изучить').click(); await button(r, 'Начать оценку').click(); await text(r, 'Сейчас посмотрю').waitFor(); };
    await run();
    await button(r, 'Остановить').click();
    await r.page.waitForFunction(async () => (await window.prpg.call('state')).jobs.length === 0);
    await r.page.keyboard.press('Escape');
    expect((await state(r)).heroes[0]!.left).not.toBeNull();
    await r.close();
    r = await start(w);
    expect((await state(r)).heroes).toHaveLength(1);
    const running = (): string => { try { return execFileSync('pgrep', ['-f', join(w.bin, 'claude')], { encoding: 'utf8' }).trim(); } catch { return ''; } };
    await text(r, 'Демо').click();
    await button(r, 'Продолжить').click();
    await expect.poll(running, { timeout: 20_000 }).not.toBe('');
    await r.close();
    open = null;
    expect(running()).toBe('');
  });

  it('программу убили посреди оценки: готовые ответы на месте, остальное продолжается', async () => {
    const w = world('killed');
    plan(w, {});
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), readers: ['claude'] })]);
    // Безопасность модель ещё читает, остальное уже готово.
    writeFileSync(join(w.bin, 'hold'), 'Б');
    let r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'Изучить').click();
    await button(r, 'Начать оценку').click();
    const saved = (): Hero => JSON.parse(readFileSync(join(w.data, 'heroes/hero-demo.json'), 'utf8')) as Hero;
    await expect.poll(() => saved().left?.stats, { timeout: 60_000 }).toEqual(['sec']);
    const had = saved().answers;
    expect(Object.keys(had).length).toBeGreaterThan(20);
    const below = (pid: number): number[] => { try { return execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).trim().split('\n').map(Number).flatMap((x) => [x, ...below(x)]); } catch { return []; } };
    const main = r.app.process();
    const gone = new Promise((ok) => { main.once('exit', ok); });
    // Разом всё, что запущено: окно, процесс сценариев и модель. Проститься никто не успевает.
    for (const pid of [main.pid!, ...below(main.pid!)]) try { process.kill(pid, 'SIGKILL'); } catch { /* уже закрылся вслед за главным */ }
    await gone;
    open = null;
    expect(saved().answers).toEqual(had);
    rmSync(join(w.bin, 'hold'));
    r = await start(w);
    await text(r, 'Демо').click();
    await text(r, 'Оценка не закончена: Приложение закрыли').waitFor();
    expect((await state(r)).heroes[0]!.answers).toEqual(had);
    // «Не продолжать» возвращается из плашки.
    await button(r, 'Не продолжать').click();
    await text(r, 'Оценка не закончена').waitFor({ state: 'detached' });
    await button(r, 'Вернуть').click();
    await button(r, 'Продолжить').click();
    await expect.poll(async () => (await state(r)).heroes[0]!.left, { timeout: 60_000 }).toBeNull();
    const now = (await state(r)).heroes[0]!.answers;
    expect(now['Б3']!.verdict).toBe('yes');
    for (const id of Object.keys(had).filter((x) => !x.startsWith('Б'))) expect(now[id]!.at).toBe(had[id]!.at);
  });

  it('копии от прерванных испытаний: сначала вопрос, отказ и Escape ничего не удаляют', async () => {
    const w = world('leftovers');
    plan(w, {});
    put(w.data, { 'trials/one/a.txt': '1', 'trials/two/a.txt': '1' });
    seed(w, [hero('demo', { name: 'Демо', answers: sample('b'), assessedAt: new Date().toISOString() }), hero('next', { name: 'Второй' })]);
    const r = await start(w, { width: 900, height: 600 });
    const focused = (): Promise<string> => r.page.evaluate(() => document.activeElement?.textContent ?? '');
    const trials = (): string[] => readdirSync(join(w.data, 'trials')).sort();
    await button(r, 'Удалить копии').click();
    await text(r, 'Удалить 2 копии? Вернуть будет нельзя. Сами проекты не тронем.').waitFor();
    expect(await focused()).toBe('Отменить');
    await r.page.keyboard.press('Enter');
    await button(r, 'Удалить копии').waitFor();
    expect(await focused()).toBe('Удалить копии');
    await r.page.keyboard.press('Enter');
    await r.page.keyboard.press('Escape');
    await button(r, 'Удалить копии').waitFor();
    // Второй щелчок подряд попадает в «Отменить».
    await button(r, 'Удалить копии').dblclick();
    await button(r, 'Удалить копии').waitFor();
    expect(trials()).toEqual(['one', 'two']);
    await button(r, 'Удалить копии').click();
    await button(r, 'Удалить').click();
    await text(r, 'Остались копии').waitFor({ state: 'detached' });
    expect(trials()).toEqual([]);
  });

  it('«Польза»: форма с клавиатуры, ошибка у поля, новый уровень, числа переживают перезапуск', async () => {
    const w = world('usage');
    const like = sample('c')['И8']!;
    const answers = { ...sample('c'), ...Object.fromEntries(KIT.of('use').filter((c) => c.by === 'model' && c.id !== 'Ц11').map((c) => [c.id, { ...like, id: c.id, verdict: 'yes' as const, checkVersion: c.version }])) };
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), answers, assessedAt: new Date().toISOString() })]);
    let r = await start(w, { width: 900, height: 600 });
    const keys = r.page.keyboard;
    await text(r, 'Демо').click();
    await button(r, /^Польза/).click();
    const level = r.page.locator('.pr-stat-title strong');
    expect(await level.innerText()).toBe('?');
    await button(r, 'Заполнить').focus();
    await keys.press('Enter');
    // Фокус уже в форме: дальше только клавиши.
    expect(await r.page.evaluate(() => (document.activeElement as HTMLInputElement).type)).toBe('text');
    await keys.type('пять');
    await keys.press('Tab'); await keys.type('4');
    await keys.press('Enter');
    await text(r, 'Нужно целое число от 0').waitFor();
    // Фокус ставится в следующем кадре.
    await r.page.locator('[aria-invalid="true"]:focus').waitFor();
    expect((await state(r)).heroes[0]!.usage).toBeNull();
    await keys.press('Meta+a'); await keys.type('5');
    await keys.press('Enter');
    await button(r, 'Изменить').waitFor();
    expect(await r.page.evaluate(() => document.activeElement?.textContent)).toBe('Изменить');
    expect(await level.innerText()).toBe('10');
    await r.close();
    r = await start(w, { width: 900, height: 600 });
    await text(r, 'Демо').click();
    await button(r, /^Польза/).click();
    await text(r, /^5 человек за 30 дней, 4 оплаты за 90 дней\. С ваших слов, на /).waitFor();
    await r.page.locator('.pr-answer').filter({ hasText: 'За продукт платят' }).click();
    expect(await button(r, 'Не согласен').count()).toBe(0);
    await button(r, 'Изменить данные').click();
    expect(await r.page.getByLabel('Оплат за 90 дней').inputValue()).toBe('4');
    // Форма уже открыта: кнопка возвращает к ней.
    await button(r, 'Изменить данные').click();
    await r.page.waitForFunction(() => document.activeElement?.tagName === 'INPUT');
    await r.page.keyboard.press('Escape');
    await button(r, 'Изменить', true).waitFor();
    expect(await r.page.locator('.pr-known form').count()).toBe(0);
    await r.close();
  });

  it('каждая вещь героя открывается с клавиатуры; чужие страницы и методы закрыты', async () => {
    const w = world('keys');
    const dir = project(w, 'demo', APP);
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: new Date().toISOString() })]);
    const r = await start(w, { width: 1280, height: 600 });
    await text(r, 'Демо').click();
    const gear = r.page.locator('.pr-gear');
    expect(await gear.count()).toBe(12);
    for (let i = 0; i < 12; i += 1) {
      await gear.nth(i).focus();
      await r.page.keyboard.press('Enter');
      expect(await gear.nth(i).getAttribute('aria-pressed')).toBe('true');
      await r.page.locator('.pr-stat-title h2').waitFor();
    }
    // В узком окне подписей нет, те же характеристики стоят в списке.
    await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(900, 600));
    await expect.poll(() => gear.count()).toBe(0);
    await button(r, 'Характеристики').click();
    const stats = r.page.locator('.pr-stats button');
    expect(await stats.count()).toBe(12);
    await stats.last().focus();
    await r.page.keyboard.press('Enter');
    await r.page.locator('.pr-stat-title h2').waitFor();
    expect(await r.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await r.page.evaluate(() => (window.prpg.call as unknown as (m: string) => Promise<unknown>)('constructor').then(() => 'ok', () => 'нет'))).toBe('нет');
    expect(await r.page.evaluate(() => fetch('https://example.com').then(() => 'ok', () => 'нет'))).toBe('нет');
    expect(await r.page.evaluate(() => window.prpg.openChat('https://example.com').catch(() => false))).toBe(false);
    expect(await r.page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
    expect(await r.opened()).toEqual([]);
  });

  it('«Настроить героя» видна целиком в окне любой ширины, и во время оценки тоже', async () => {
    const w = world('tabs-fit'); plan(w, {}); writeFileSync(join(w.bin, 'hold'), '');
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), readers: ['claude'], answers: sample('c'), assessedAt: new Date().toISOString() })]);
    const r = await start(w, { width: 1280, height: 700 });
    await r.page.getByText('Демо').first().click();
    const fits = async (): Promise<void> => {
      for (const width of [1280, 1279, 1100, 1099, 900]) {
        await r.app.evaluate(({ BrowserWindow }, v) => BrowserWindow.getAllWindows()[0]!.setContentSize(v, 700), width);
        await r.page.waitForFunction((v) => window.innerWidth === v, width);
        // Справа у строки вкладок поле 16.
        await expect.poll(() => r.page.locator('.pr-tabs-side > button').evaluate((e) => window.innerWidth - Math.ceil(e.getBoundingClientRect().right)), { message: `ширина ${width}` }).toBe(16);
        // Последняя вкладка тоже на месте: прокручивать строку не пришлось.
        expect(await r.page.locator('.pr-tabs nav').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
      }
    };
    await button(r, 'Проверить заново').waitFor(); await fits();
    await button(r, 'Проверить заново').click(); await button(r, 'Начать оценку').click(); await button(r, 'Остановить').waitFor(); await fits();
    await button(r, 'Остановить').click();
  });
  it('можно ли отдать: карточка раскрывается, строка открывает свою проверку, внутри одного героя всё остаётся раскрытым', async () => {
    const w = world('gate');
    const at = new Date().toISOString();
    // В наборе ответов нет проверок про сертификаты, без них проверено меньше половины и уровня ступенью выше нет.
    const [base, yes] = [sample('c'), { ...sample('c').Б1!, checkVersion: 1 }];
    const answers = { ...base, Б12: { ...yes, id: 'Б12' }, П11: { ...yes, id: 'П11' } };
    const one = (id: string, name: string, stage: 'me' | 'all') => hero(id, { name, stage, sources: folder(id, project(w, id, APP)), answers, assessedAt: at });
    seed(w, [one('demo', 'Демо', 'me'), one('other', 'Другой', 'all')]);
    const r = await start(w);
    await text(r, 'Демо').click();
    const gate = r.page.locator('.pr-gate');
    expect(await gate.innerText()).toContain('Спокойно пользоваться пока рано');
    expect(await r.page.locator('.pr-card').innerText()).not.toMatch(/Для всех|отда(ть|вать)/i);
    // Уровень ступенью выше — одной строкой.
    expect(await r.page.locator('.pr-goal').innerText()).toMatch(/^Для своих было бы \d+ из 100, проверено \d+%\.$/);
    await gate.getByRole('heading', { name: 'Спокойно пользоваться пока рано' }).waitFor();
    const why = gate.getByRole('button', { name: 'Спокойно пользоваться пока рано' });
    expect(await why.getAttribute('aria-expanded')).toBe('false');
    await why.focus();
    await r.page.keyboard.press('Enter');
    const rows = gate.locator('li button');
    const n = await rows.count();
    expect(n).toBeGreaterThan(1);
    expect(await why.getAttribute('aria-expanded')).toBe('true');
    expect(await gate.locator('h3').first().innerText()).toBe('Исправить');
    const [stat, todo] = [await rows.first().locator('small').innerText(), await rows.first().locator('b').innerText()];
    await rows.first().click();
    await r.page.locator('.pr-stat-title h2').filter({ hasText: stat }).waitFor();
    expect(await r.page.locator('.pr-answers > li.is-open .pr-answer b').allInnerTexts()).toEqual([expect.stringContaining(KIT.checks.find((c) => c.todo === todo)!.title)]);
    await r.page.locator('.pr-back').click();
    expect(await rows.count()).toBe(n);
    // Нажимается вся шапка, а не только название.
    await gate.locator('.pr-gate-head > .pr-chevron').click({ force: true });
    expect(await rows.count()).toBe(0);
    await why.click();
    await button(r, /^Другой/).click();
    await gate.getByRole('heading', { name: 'Отдавать всем пока рано' }).waitFor();
    expect(await rows.count()).toBe(0);
  });

  it('задания своей ступени: «назад» из задания возвращает к выбранной', async () => {
    const w = world('ready');
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), answers: sample('c'), assessedAt: new Date().toISOString() })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, /^Задания/).click();
    const chip = (n: string) => r.page.locator('.pr-whom').getByRole('button', { name: n });
    await chip('Для себя').click();
    const tasks = r.page.locator('.pr-quests button');
    const mine = await tasks.count();
    await tasks.first().click();
    await r.page.locator('.pr-back').click();
    expect(await chip('Для себя').getAttribute('aria-pressed')).toBe('true');
    await chip('Для всех').click();
    expect(mine).toBeGreaterThan(0);
    expect(await tasks.count()).toBeGreaterThan(mine);
    await r.page.locator('.pr-notice').filter({ hasText: 'Без ответа' }).getByRole('button').click();
    await button(r, 'Начать оценку').waitFor();
  });

  it('что прокачиваем: выбор при добавлении, смена у изученного героя и строка в карточке', async () => {
    const w = world('picks');
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), answers: sample('c'), assessedAt: new Date().toISOString() })]);
    project(w, 'fresh', APP);
    const r = await start(w);
    await text(r, 'Демо').click();
    const was = (await state(r)).heroes[0]!;
    await button(r, 'Настроить героя').click();
    const now = r.page.getByRole('group', { name: 'Что прокачиваем' });
    await now.getByRole('button', { name: 'Скорость' }).click();
    await now.getByRole('button', { name: 'ИИ' }).click();
    // Пока не подтвердили, у героя всё по-прежнему.
    expect((await state(r)).heroes[0]!.off).toEqual([]);
    await text(r, /Обязательное остаётся: ИИ, 2 проверки/).waitFor();
    await button(r, 'Сменить').click();
    await expect.poll(async () => (await state(r)).heroes[0]!.off).toEqual(['sp', 'ai']);
    expect((await state(r)).heroes[0]!.answers).toEqual(was.answers);
    await button(r, /^Характеристики/).click();
    await text(r, 'Не прокачиваем: скорость, ИИ.').waitFor();
    expect(await r.page.locator('.pr-stats button').filter({ hasText: 'Скорость' }).count()).toBe(0);
    await button(r, 'Изменить').click();
    // Включили обратно: ответы старые, и перепроверить их можно сразу.
    await now.getByRole('button', { name: 'Скорость' }).click();
    await button(r, 'Сменить и перепроверить').click();
    await button(r, 'Начать оценку').waitFor();
    expect((await state(r)).heroes[0]!.off).toEqual(['ai']);

    await r.page.keyboard.press('Meta+n');
    await r.page.locator('.pr-item').first().click();
    const add = r.page.getByRole('group', { name: 'Что будем прокачивать' });
    const names = await add.getByRole('button').allInnerTexts();
    for (const n of names.slice(0, -1)) await add.getByRole('button', { name: n, exact: true }).click();
    // Последнюю не снять: иначе прокачивать было бы нечего.
    await add.getByRole('button', { name: names.at(-1)!, exact: true }).click({ force: true });
    expect(await add.locator('[aria-pressed="true"]').allInnerTexts()).toEqual([names.at(-1)]);
    await button(r, 'Приложение').click();
    await button(r, 'Для всех').click();
    await button(r, 'Добавить и изучить').click();
    await expect.poll(async () => (await state(r)).heroes.find((h) => h.id !== was.id)?.off.length).toBe(names.length - 1);
  });

  it('задание от ступени выше открывается и убирается, а уровня не обещает', async () => {
    const w = world('above');
    const plan = { key: 'И7', checks: ['И7'], title: 'Проверить контраст', why: 'Нет', wound: false, gains: [] };
    seed(w, [hero('demo', { name: 'Демо', stage: 'me', sources: folder('demo', project(w, 'demo', APP)), answers: sample('c'), assessedAt: new Date().toISOString(), tasks: [{ id: 'q-1', plan, text: 'Задание', state: 'sent', openedAt: new Date().toISOString(), base: {} }] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, /^Задания/).click();
    expect(await r.page.locator('.pr-whom').count()).toBe(0);
    await r.page.locator('.pr-quests button').filter({ hasText: 'Проверить контраст' }).click();
    await button(r, 'Всё равно проверить').waitFor();
    expect(await r.page.locator('.pr-quest-gain').count()).toBe(0);
    await r.page.getByRole('button', { name: /^Убрать/ }).first().click();
    await expect.poll(async () => (await state(r)).heroes[0]!.tasks.length).toBe(0);
  });

  it('линии подписей: начинаются у слова и приходят на свою вещь в любом окне', async () => {
    const w = world('lines');
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), answers: sample('c'), assessedAt: new Date().toISOString() })]);
    const r = await start(w, { width: 1280, height: 600 });
    await text(r, 'Демо').click();
    for (const [width, height] of [[1280, 600], [1600, 600], [1700, 1000]] as const) {
      await r.app.evaluate(({ BrowserWindow }, v) => BrowserWindow.getAllWindows()[0]!.setContentSize(v.width, v.height), { width, height });
      await r.page.waitForFunction((v) => window.innerWidth === v, width);
      await r.page.waitForTimeout(200);
      const lines = await r.page.evaluate(() => {
        const box = document.querySelector('.pr-callouts')!.getBoundingClientRect();
        return [...document.querySelectorAll<SVGPathElement>('[data-line]')].map((p) => {
          const stat = p.dataset.line!;
          const gear = document.querySelector(`.pr-gear[data-stat=${stat}]`)!;
          const word = gear.querySelector('b')!.getBoundingClientRect();
          const from = box.x + p.getPointAtLength(0).x;
          const to = p.getPointAtLength(p.getTotalLength());
          const under = document.elementsFromPoint(box.x + to.x, box.y + to.y).map((e) => e.closest('[data-part]')?.getAttribute('data-part')).find(Boolean);
          return { stat, gap: Math.round(gear.classList.contains('is-l') ? from - word.right : word.left - from), hit: under === stat };
        });
      });
      expect(lines.length).toBeGreaterThan(5);
      expect(lines.filter((l) => l.gap !== 8 || !l.hit)).toEqual([]);
    }
    await r.close();
  });

  it('имя стоит на одном месте на всех экранах героя, «назад» возвращает туда, откуда пришли', async () => {
    const w = world('frame');
    const attack = { id: 't0-1', title: 'Старый удар', file: 'src/sum.ts', before: 'a', after: 'b', outcome: 'missed' as const, by: null };
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), answers: sample('c'), assessedAt: new Date().toISOString(), trials: [{ id: 't0', at: new Date().toISOString(), bet: 5, command: 'npm test', attacks: [attack], tests: 2, flaky: [], broken: [], ms: 1, oneRunMs: 1, by: null, spares: [] }] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    const title = r.page.locator('h1');
    const spot = await title.boundingBox();
    const same = async (tab: string | null): Promise<void> => { expect([await title.count(), await title.innerText(), await title.boundingBox()]).toEqual([1, 'Демо', spot]); expect(await r.page.locator('.pr-tabs nav [aria-current]').allInnerTexts()).toEqual(tab ? [tab] : []); };
    const back = r.page.locator('.pr-back');
    await same('Характеристики');
    await button(r, 'Проверить заново').click(); await same('Характеристики');
    await button(r, 'Настроить героя').click(); await same(null);
    expect(await back.innerText()).toBe('Новая оценка');
    await back.click(); await r.page.keyboard.press('Escape');
    await button(r, 'Испытания').click(); await same('Испытания');
    await r.page.locator('.pr-quests button').first().click(); await same('Испытания');
    await button(r, 'Открыть задание').click(); await r.page.getByLabel('Текст для Claude Code').waitFor(); await same('Задания');
    expect(await back.innerText()).toBe('Испытание');
    await r.page.keyboard.press('Escape'); await text(r, 'Старый удар').waitFor(); await same('Испытания');
    expect(await back.innerText()).toBe('Все испытания');
    await back.click(); await button(r, 'Новое испытание').waitFor(); expect(await back.count()).toBe(0);
    await r.page.keyboard.press('Escape'); await r.page.locator('.pr-armory').waitFor();
  });

  it('путь: сделанное задание ставит новую точку, Esc закрывает сперва подсказку, в Оружейной виден прогресс за месяц', async () => {
    const w = world('path');
    const dir = project(w, 'demo', APP);
    const at = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
    const level = levelOf(sample('c'));
    const step = (days: number, from: number | null, to: number, own = false) => ({ at: at(days), from, to, note: from === null ? 'Начало' : 'Оценка', title: '', scale: 2 as const, of: 73, items: from === null ? [] : [{ check: 'Р1', from: 'no' as const, to: 'yes' as const, cause: own ? 'code' as const : 'rules' as const, ...(own ? { own: true as const } : {}) }] });
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: at(1), readers: ['claude'], path: [step(40, null, level - 5), step(35, level - 5, level - 2), step(3, level - 2, level)] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    const line = r.page.getByRole('slider', { name: 'Путь героя' });
    const dots = line.locator('circle');
    await line.waitFor();
    expect(await dots.count()).toBe(3);
    expect(await line.locator('circle.is-rule').count()).toBe(2);
    expect(await r.page.locator('.pr-plate-level').innerText()).toMatch(/без роста 5 недель$/);
    await button(r, /^Прокачать/).click();
    await button(r, 'Начать в Claude Code').click();
    await text(r, 'Чат открыт').waitFor();
    commit(dir, { 'src/undo.ts': 'export const undo = 1;\n' });
    plan(w, { file: 'src/undo.ts', quote: 'export const undo', answers: { '*': { verdict: 'да', why: 'Найдено в коде' } } });
    await button(r, 'Проверить работу').click({ timeout: 30_000 });
    await text(r, 'Вижу. Засчитано').waitFor({ timeout: 60_000 });
    await expect.poll(() => dots.count()).toBe(4);
    const [was, now] = [level, (await state(r)).heroes[0]!.level.level!];
    expect(now).toBeGreaterThan(was);

    const tip = r.page.locator('.pr-path-tip');
    await line.focus();
    await r.page.keyboard.press('ArrowLeft');
    expect(await tip.innerText()).toMatch(new RegExp(`^Сегодня: ${was} → ${now}\\s+Задание «.+»: Интерфейс`));
    expect(await line.getAttribute('aria-valuetext')).toContain(`Сегодня: ${was} → ${now}. Задание «`);
    await r.page.keyboard.press('ArrowLeft');
    expect(await tip.innerText()).toMatch(/В прогресс не входит$/);
    await r.page.keyboard.press('Escape');
    expect(await tip.count()).toBe(0);
    await line.waitFor();
    await button(r, 'К герою').click();
    await r.page.locator('.pr-tabs nav [aria-current=page]').waitFor();
    await r.page.keyboard.press('Escape');
    expect(await r.page.locator('.pr-growth').innerText()).toBe(`+${now - was} за месяц`);
  });

  it('путь не наезжает на героя и подписи в самых тесных окнах', async () => {
    const w = world('tight');
    const at = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
    const level = levelOf(sample('c'));
    const path = [{ at: at(20), from: null, to: 5, note: 'Начало', title: '', of: 73, items: [] }, { at: at(2), from: 5, to: level, note: 'Оценка', title: '', of: 73, items: [{ check: 'Р1', from: 'no' as const, to: 'yes' as const, cause: 'code' as const, own: true as const }] }];
    seed(w, [hero('demo', { name: 'Путеводитель по самым дальним окрестностям большого города и области', sources: folder('demo', project(w, 'demo', APP)), answers: sample('c'), assessedAt: at(0), path })]);
    const r = await start(w, { width: 1600, height: 600 });
    await r.page.locator('.pr-solo-hero').click();
    const size = (width: number, height: number) => r.app.evaluate(({ BrowserWindow }, v) => { BrowserWindow.getAllWindows()[0]!.setContentSize(v.width, v.height); }, { width, height });
    const gap = (what: string): Promise<number> => r.page.evaluate((q) => { const line = document.querySelector('.pr-path')!.getBoundingClientRect(); return Math.min(...[...document.querySelectorAll(q)].map((e) => e.getBoundingClientRect().top)) - line.bottom; }, what);
    for (const [width, height] of [[1600, 600], [1280, 600], [1920, 760], [1280, 820]] as const) {
      await size(width, height);
      await expect.poll(() => gap('.pr-gear, .pr-scene-figure [data-part]'), { message: `${width} × ${height}` }).toBeGreaterThanOrEqual(0);
    }
    await size(900, 600);
    await r.page.locator('.pr-callouts').waitFor({ state: 'detached' });
    await expect.poll(() => gap('.pr-scene-figure [data-part]')).toBeGreaterThanOrEqual(0);
  });

  it('отряд: чужая работа видна отовсюду, герой открывается одним нажатием там, где его оставили', async () => {
    const w = world('rail');
    plan(w, {});
    const at = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
    // Модели в продукте нет: иначе без ответа больше половины проверок, и вместо слова уровня стоит «Мало данных».
    const noModel: Answers = Object.fromEntries(KIT.of('ai').map((c) => [c.id, { id: c.id, verdict: 'na' as const, why: 'Продукт не обращается к модели', evidence: [], judge: { by: 'program' as const }, at: at(0), checkVersion: c.version }]));
    const make = (id: string, name: string, days: number, more = {}) => hero(id, { name, sources: folder(id, project(w, id, APP)), answers: { ...sample('c'), ...noModel }, assessedAt: at(0), createdAt: at(days), readers: ['claude'], ...more });
    // Порядок — по дню появления, а не по порядку в файле.
    seed(w, [make('two', 'Второй', 2), make('one', 'Первый', 3), make('three', 'Третий', 1, { left: { stats: ['sec'], by: null, why: 'вы остановили', until: null } })]);
    writeFileSync(join(w.bin, 'hold'), '');
    const r = await start(w, { width: 900, height: 600 });
    // Поиск программ на занятом Mac бывает дольше двух секунд, и тогда в полосе есть ещё его кружок.
    const item = r.page.locator('.pr-rail-item:not(.is-wait)');
    const names = (): Promise<string[]> => item.evaluateAll((all) => all.map((x) => x.getAttribute('aria-label')!.split('. ')[0]!));
    await item.nth(3).waitFor();
    expect(await names()).toEqual(['Оружейная', 'Первый', 'Второй', 'Третий', 'Добавить продукт', 'Настройки']);
    expect(await r.page.locator('.pr-rail-dot').count()).toBe(1);
    await item.nth(1).click(); await button(r, 'Проверить заново').click(); await button(r, 'Начать оценку').click();
    await text(r, 'Сейчас посмотрю').waitFor();
    await item.nth(2).click();
    await r.page.locator('h1').filter({ hasText: 'Второй' }).waitFor();
    expect(await item.nth(1).locator('.pr-rail-arc').count()).toBe(1);
    expect(await item.nth(1).getAttribute('aria-label')).toMatch(/^Первый\. Средне для всех: \d+ из 100, проверено \d+%\. Идёт оценка: 0 из 11 готово$/);
    await button(r, 'Уроки').click();
    await r.page.keyboard.press('Meta+1');
    await text(r, 'Сейчас посмотрю').waitFor();
    await r.page.keyboard.press('Meta+2');
    await r.page.locator('.pr-tabs nav [aria-current=page]').filter({ hasText: 'Уроки' }).waitFor();
    // Повторное нажатие на открытого — к характеристикам.
    await item.nth(2).click();
    await r.page.locator('.pr-stats').waitFor();
    // Для Tab полоса — одна остановка, внутри ходят стрелки; подсказка есть только пока нужна.
    expect(await r.page.locator('.pr-rail [tabindex="0"]').count()).toBe(1);
    await item.nth(2).focus();
    await r.page.keyboard.press('ArrowDown');
    const tip = r.page.locator('.pr-rail-tip');
    expect(await tip.innerText()).toContain('Оценка не закончена');
    await r.page.keyboard.press('Tab');
    expect(await r.page.evaluate(() => document.activeElement!.closest('.pr-rail'))).toBeNull();
    expect(await tip.count()).toBe(0);
    rmSync(join(w.bin, 'hold'));
    await expect.poll(async () => (await state(r)).jobs.length, { timeout: 60_000 }).toBe(0);
    // Оценка кончилась без нас: хода уже нет, открываются характеристики.
    await item.nth(1).click();
    await r.page.locator('.pr-stats').waitFor();
    expect(await item.nth(1).locator('.pr-rail-arc').count()).toBe(0);
  });

  it('согласие, команда тестов и набранное имя не переходят от героя к герою', async () => {
    const w = world('apart');
    const at = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
    const make = (id: string, name: string, days: number, testCommand: string) => hero(id, { name, testCommand, sources: folder(id, project(w, id, APP)), answers: sample('c'), assessedAt: at(0), createdAt: at(days) });
    seed(w, [make('one', 'Первый', 2, 'npm run one'), make('two', 'Второй', 1, 'npm run two')]);
    const r = await start(w);
    const bet = async (key: string): Promise<void> => { await r.page.keyboard.press(key); await button(r, 'Испытания').click(); await button(r, 'Испытать').click(); };
    const boxes = r.page.locator('.pr-form .pr-check input');
    const command = r.page.getByLabel('Команда тестов');
    await bet('Meta+2'); await command.waitFor();
    await bet('Meta+1');
    expect(await command.inputValue()).toBe('npm run one');
    await button(r, '7').click();
    for (const b of await boxes.all()) await b.check();
    expect(await boxes.count()).toBeGreaterThan(1);
    await r.page.keyboard.press('Meta+2');
    await r.page.locator('h1').filter({ hasText: 'Второй' }).waitFor();
    expect(await command.inputValue()).toBe('npm run two');
    expect(await boxes.evaluateAll((all) => all.map((b) => (b as HTMLInputElement).checked))).toEqual((await boxes.all()).map(() => false));
    expect(await r.page.locator('.pr-bets [aria-pressed=true]').count()).toBe(0);
    expect(await button(r, 'Начать испытание').isDisabled()).toBe(true);

    await r.page.keyboard.press('Meta+1');
    await button(r, 'Настроить героя').click();
    const name = r.page.getByLabel('Название');
    await name.fill('Переименован');
    await r.page.keyboard.press('Meta+2');
    await r.page.locator('h1').filter({ hasText: 'Второй' }).waitFor();
    await button(r, 'Настроить героя').click();
    expect(await name.inputValue()).toBe('Второй');
    await expect.poll(async () => (await state(r)).heroes.map((h) => h.name).sort()).toEqual(['Второй', 'Переименован']);
    // Полсекунды автосохранения прошли: второй остался собой.
    await r.page.waitForTimeout(800);
    expect((await state(r)).heroes.find((h) => h.id.includes('two'))!.name).toBe('Второй');
  });

  it('один герой в Оружейной: видны характеристики и три задания, со вторым — ряд героев', async () => {
    const w = world('solo');
    const one = hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), answers: { ...sample('c'), П5: { ...sample('c')['И8']!, id: 'П5', verdict: 'no', checkVersion: 1 } }, assessedAt: new Date().toISOString() });
    seed(w, [one]);
    let r = await start(w, { width: 900, height: 600 });
    const stats = r.page.locator('.pr-solo-stats button');
    await stats.first().waitFor();
    expect(await stats.count()).toBe(12);
    // Самое длинное имя вместе со значком ранения тоже помещается.
    expect(await stats.filter({ hasText: 'Переносимость' }).locator('b svg').count()).toBe(1);
    expect(await r.page.locator('.pr-lines li').count()).toBe(3);
    expect(await r.page.evaluate(() => [...document.querySelectorAll('.pr-solo, .pr-solo *:not(svg *)')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0).length)).toBe(0);
    const name = await stats.first().locator('b').innerText();
    await stats.first().focus();
    await r.page.keyboard.press('Enter');
    expect(await r.page.locator('.pr-stat-title h2').innerText()).toBe(name);
    await button(r, 'Оружейная').click();
    await button(r, /^Все задания/).click();
    await r.page.locator('.pr-quests li').nth(3).waitFor();
    await button(r, 'Оружейная').click();
    await button(r, 'Открыть').click();
    await r.page.getByLabel('Текст для Claude Code').waitFor();
    await r.close();
    seed(w, [hero('second', { name: 'Второй', sources: folder('second', project(w, 'second', APP)) })]);
    r = await start(w);
    await r.page.locator('.pr-hero-col').nth(1).waitFor();
    expect(await r.page.locator('.pr-solo').count()).toBe(0);
    expect(await r.page.locator('.pr-lines li').count()).toBe(1);
  });
});

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commit, g, put } from '../helpers.ts';
import { hero, launch, plan, project, sample, seed, world, type Running, type World } from './world.ts';

const APP = {
  'package.json': '{"type":"module","name":"demo","productName":"Демо","main":"main.js","devDependencies":{"electron":"^43.0.0"},"scripts":{"test":"vitest run"}}',
  '.gitignore': 'node_modules\n', 'README.md': '# Демо\n\nСчитает суммы.\n',
  'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\nexport const quiet = (a: number): number => a * 2;\n',
  'src/sum.test.ts': "import { expect, it } from 'vitest';\nimport { quiet, sum } from './sum.ts';\nit('складывает', () => expect(sum(2, 3)).toBe(5));\nit('молчит', () => { quiet(1); });\n",
};
let open: Running | null = null;
afterEach(async () => { await open?.close().catch(() => undefined); open = null; });
const start = async (w: World, o: Parameters<typeof launch>[1] = {}): Promise<Running> => (open = await launch(w, o));
const button = (r: Running, name: string | RegExp, exact = true) => r.page.getByRole('button', { name, ...(typeof name === 'string' ? { exact } : {}) }).first();
const text = (r: Running, t: string | RegExp) => r.page.getByText(t).first();
const folder = (id: string, path: string) => [{ id: `src-${id}`, kind: 'folder' as const, path, remote: null }];
const state = (r: Running) => r.page.evaluate(() => window.prpg.call('state'));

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
    await button(r, 'Добавить и изучить').click();
    // Без согласия код никто не читает.
    expect(await button(r, 'Начать оценку').isDisabled()).toBe(true);
    await r.page.locator('.pr-form .pr-check').filter({ hasText: 'Anthropic' }).locator('input').check();
    writeFileSync(join(w.bin, 'hold'), '');
    await button(r, 'Начать оценку').click();
    await text(r, 'Сейчас посмотрю').waitFor();
    rmSync(join(w.bin, 'hold'));
    await text(r, 'Следующее задание').waitFor({ timeout: 90_000 });
    expect(g(dir, 'status', '--porcelain')).toBe('');
    const before = (await state(r)).heroes[0]!.level.stats.ui;
    expect(before.wounds).toEqual(['И8']);

    await button(r, /^Плащ/).click();
    await r.page.locator('.pr-answer').first().click();
    await text(r, 'Удаление идёт сразу, без вопроса').waitFor();
    await button(r, 'Взять задание').click();
    await r.page.getByLabel('Задание для Claude Code').waitFor();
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
    await button(r, 'К герою').click();
    await button(r, 'Характеристики').waitFor();

    await r.close();
    r = await start(w);
    await text(r, 'Мой продукт').waitFor();
    expect((await state(r)).heroes[0]!.level.stats.ui.level).toBe(after.level);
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
    await button(r, 'Взять задание').click();
    await r.page.getByLabel('Задание для Claude Code').waitFor();
    expect(g(dir, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(w.data, 'trials')) ? readdirSync(join(w.data, 'trials')) : []).toEqual([]);
  });
});

describe('ничего не теряется', () => {
  it('задание в работе открывается, а не начинается заново; другое откладывает его, и его можно вернуть; набранное сохраняется', async () => {
    const w = world('keep');
    const dir = project(w, 'demo', APP);
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: new Date().toISOString(), readers: ['claude'] })]);
    const r = await start(w);
    const quest = async () => (await state(r)).heroes[0]!.quest!;
    await text(r, 'Демо').click();
    await button(r, 'Задания').click();
    const rows = r.page.locator('.pr-quests button');
    await rows.nth(0).click();
    const field = r.page.getByLabel('Задание для Claude Code');
    await field.fill('Мой текст задания');
    // Уходим сразу: полсекунды на запись ещё не прошло.
    await r.page.keyboard.press('Meta+,');
    await text(r, 'Кто проверяет').waitFor();
    await expect.poll(async () => (await quest()).text).toBe('Мой текст задания');
    const first = (await quest()).id;
    await r.page.keyboard.press('Escape');
    await text(r, 'Демо').click();
    await button(r, 'Задания').click();
    await rows.filter({ hasText: 'В работе' }).click();
    expect(await field.inputValue()).toBe('Мой текст задания');
    expect((await quest()).id).toBe(first);
    await r.page.keyboard.press('Tab');
    await button(r, 'Назад').click();
    await button(r, 'Задания').click();
    await rows.filter({ hasNotText: 'В работе' }).first().click();
    await text(r, 'Прошлое задание отложено').waitFor();
    expect((await quest()).id).not.toBe(first);
    await button(r, 'Вернуть').click();
    await expect.poll(async () => (await quest()).id).toBe(first);
    expect((await quest()).text).toBe('Мой текст задания');
    // Скопировать — тоже начать: иначе сделанное нечем проверить.
    await button(r, 'Скопировать задание').click();
    await expect.poll(async () => (await quest()).state).toBe('sent');
    await button(r, 'Отказаться от задания').click();
    await button(r, 'Вернуть').click();
    await expect.poll(async () => (await state(r)).heroes[0]!.quest?.id).toBe(first);
  });

  it('остановленное испытание не показывает прошлый бой как новый', async () => {
    const w = world('halt');
    const dir = project(w, 'demo', { ...APP, 'package.json': '{"type":"module","name":"demo","scripts":{"test":"sleep 30"}}' });
    const attacks = [{ id: 't0-1', title: 'Старый удар', file: 'src/sum.ts', before: 'a', after: 'b', outcome: 'blocked' as const, by: 'тест' }];
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: new Date().toISOString(), readers: ['claude'], trials: [{ id: 't0', at: new Date().toISOString(), bet: 5, command: 'npm test', attacks, tests: 2, flaky: [], broken: [], ms: 1, oneRunMs: 1, coverage: null, by: null, spares: [] }] })]);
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
    await text(r, 'Кто проверяет').waitFor();
    await r.page.keyboard.press('Escape');
    await text(r, 'Первый').waitFor();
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

  it('каждая вещь героя открывается с клавиатуры; чужие страницы и методы закрыты', async () => {
    const w = world('keys');
    const dir = project(w, 'demo', APP);
    seed(w, [hero('demo', { name: 'Демо', sources: folder('demo', dir), answers: sample('c'), assessedAt: new Date().toISOString() })]);
    const r = await start(w, { width: 900, height: 600 });
    await text(r, 'Демо').click();
    const gear = r.page.locator('.pr-gear');
    expect(await gear.count()).toBe(10);
    for (let i = 0; i < 10; i += 1) {
      await gear.nth(i).focus();
      await r.page.keyboard.press('Enter');
      expect(await gear.nth(i).getAttribute('aria-pressed')).toBe('true');
      await r.page.locator('.pr-stat-title h2').waitFor();
    }
    expect(await r.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await r.page.evaluate(() => (window.prpg.call as unknown as (m: string) => Promise<unknown>)('constructor').then(() => 'ok', () => 'нет'))).toBe('нет');
    expect(await r.page.evaluate(() => fetch('https://example.com').then(() => 'ok', () => 'нет'))).toBe('нет');
    expect(await r.page.evaluate(() => window.prpg.openChat('https://example.com').catch(() => false))).toBe(false);
    expect(await r.page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
    expect(await r.opened()).toEqual([]);
  });

  it('один герой в Оружейной: видны характеристики и три задания, со вторым — ряд героев', async () => {
    const w = world('solo');
    const one = hero('demo', { name: 'Демо', sources: folder('demo', project(w, 'demo', APP)), answers: sample('c'), assessedAt: new Date().toISOString() });
    seed(w, [one]);
    let r = await start(w, { width: 900, height: 600 });
    const stats = r.page.locator('.pr-solo-stats button');
    await stats.first().waitFor();
    expect(await stats.count()).toBe(10);
    expect(await r.page.locator('.pr-lines li').count()).toBe(3);
    expect(await r.page.evaluate(() => [...document.querySelectorAll('.pr-solo, .pr-solo *:not(svg *)')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0).length)).toBe(0);
    const name = await stats.first().locator('b').innerText();
    await stats.first().focus();
    await r.page.keyboard.press('Enter');
    expect(await r.page.locator('.pr-stat-title h2').innerText()).toBe(name);
    await button(r, 'Назад').click();
    await button(r, 'Назад').click();
    await button(r, /^Все задания/).click();
    await r.page.locator('.pr-quests li').nth(3).waitFor();
    await button(r, 'Назад').click();
    await button(r, 'Открыть').click();
    await r.page.getByLabel('Задание для Claude Code').waitFor();
    await r.close();
    seed(w, [hero('second', { name: 'Второй', sources: folder('second', project(w, 'second', APP)) })]);
    r = await start(w);
    await r.page.locator('.pr-hero-col').nth(1).waitFor();
    expect(await r.page.locator('.pr-solo').count()).toBe(0);
    expect(await r.page.locator('.pr-lines li').count()).toBe(1);
  });
});

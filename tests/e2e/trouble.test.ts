import { chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero } from '../../src/contract/state.ts';
import { failed, hero, launch, plan, seed, world, type Running } from './world.ts';

let open: Running | null = null;
let locked: string | null = null;
afterEach(async (t) => {
  if (locked) chmodSync(locked, 0o700);
  locked = null;
  if (open && t.task.result?.state === 'fail') await failed(open, t.task.name);
  await open?.close().catch(() => undefined); open = null;
});
const pick = (r: Running, menu: string, item: string): Promise<void> => r.app.evaluate(({ Menu }, [m, i]) => { Menu.getApplicationMenu()!.items.find((x) => x.label === m)!.submenu!.items.find((x) => x.label === i)!.click(); }, [menu, item] as const);
const NEW = 'https://github.com/ilyabazhenov/product-rpg/issues/new';

describe('когда что-то сломалось', () => {
  it('диск отказал: плашка на любом экране, причина в журнале, «Записать сейчас» её убирает', async () => {
    const w = world('unsaved'); plan(w, {}); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w, { width: 900, height: 600 });
    const { page } = open;
    const note = page.getByRole('alert').filter({ hasText: 'Последние изменения не записались' });
    await page.locator('.pr-armory').waitFor();
    locked = join(w.data, 'heroes');
    chmodSync(locked, 0o500);
    await page.evaluate(() => window.prpg.call('updateHero', 'hero-one', { name: 'Переименован' }));
    await note.waitFor();
    expect(await note.innerText()).toContain('Нет доступа к');
    await page.keyboard.press('Meta+,');
    await page.locator('.pr-set').waitFor();
    expect(await note.isVisible()).toBe(true);
    await note.getByRole('button', { name: 'Записать сейчас' }).click();
    await expect.poll(() => note.getByRole('button').isEnabled()).toBe(true);
    chmodSync(locked, 0o700);
    await note.getByRole('button', { name: 'Записать сейчас' }).click();
    await note.waitFor({ state: 'detached' });
    expect((JSON.parse(readFileSync(join(locked, 'hero-one.json'), 'utf8')) as Hero).name).toBe('Переименован');
    // Сценарии идут отдельным процессом: их ошибки должны дойти до файла.
    await expect.poll(() => readFileSync(join(w.data, 'journal.log'), 'utf8')).toMatch(/ работа: Герой не записался: Error: EACCES/);
  });
  it('выход при незаписанном: программа спрашивает, повтор записывает и закрывает', async () => {
    const w = world('leaving'); plan(w, {}); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w);
    const r = open;
    await r.page.locator('.pr-armory').waitFor();
    // Ответы человека: сначала «ещё раз» на закрытом диске, второй вопрос держим, пока диск не откроют.
    await r.app.evaluate(({ dialog }) => {
      const g = globalThis as { said?: string[]; go?: () => void };
      g.said = [];
      dialog.showMessageBox = (async (...a: unknown[]) => { g.said!.push((a.at(-1) as { detail: string }).detail); if (g.said!.length > 1) await new Promise<void>((ok) => { g.go = ok; }); return { response: 0, checkboxChecked: false }; }) as never;
    });
    locked = join(w.data, 'heroes');
    chmodSync(locked, 0o500);
    await r.page.evaluate(() => window.prpg.call('updateHero', 'hero-one', { name: 'Переименован' }));
    const gone = r.app.waitForEvent('close');
    await r.app.evaluate(({ app }) => { app.quit(); });
    await expect.poll(() => r.app.evaluate(() => (globalThis as { said?: string[] }).said!.length)).toBe(2);
    expect(await r.app.evaluate(() => (globalThis as { said?: string[] }).said![0])).toMatch(/Нет доступа к .+они пропадут/);
    // Второй ⌘Q поверх вопроса ничего не закрывает и не спрашивает третий раз.
    await r.app.evaluate(({ app }) => { app.quit(); });
    await r.page.waitForTimeout(500);
    expect(await r.app.evaluate(() => (globalThis as { said?: string[] }).said!.length)).toBe(2);
    chmodSync(locked, 0o700);
    await r.app.evaluate(() => { (globalThis as { go?: () => void }).go!(); });
    await gone;
    expect((JSON.parse(readFileSync(join(locked, 'hero-one.json'), 'utf8')) as Hero).name).toBe('Переименован');
  });
  it('журнал, адрес и лицензии — в «О программе» и в меню', async () => {
    const w = world('report'); plan(w, {}); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w, { width: 900, height: 600 });
    const r = open;
    await r.app.evaluate(({ shell }) => { shell.openPath = async (p: string) => { (globalThis as { opened?: string[] }).opened!.push(p); return ''; }; });
    await r.page.keyboard.press('Meta+,');
    await r.page.getByRole('button', { name: /^О программе/ }).click();
    await r.page.getByRole('button', { name: 'Сообщить о сбое' }).click();
    await r.page.getByRole('button', { name: 'Показать журнал' }).click();
    await r.page.getByRole('button', { name: 'Лицензии библиотек' }).click();
    const log = join(w.data, 'journal.log');
    await expect.poll(() => r.opened()).toHaveLength(3);
    const [site, journal, list] = await r.opened();
    expect([site, journal]).toEqual([NEW, log]);
    expect(readFileSync(list!, 'utf8')).toMatch(/react \d[^]+Permission is hereby granted/);
    await pick(r, 'Справка', 'Сообщить о сбое…');
    await pick(r, 'Справка', 'Показать журнал сбоев');
    await expect.poll(async () => (await r.opened()).slice(3)).toEqual([NEW, log]);
  });
  it('ошибка в окне тоже попадает в журнал', async () => {
    const w = world('window'); plan(w, {}); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w);
    await open.page.evaluate(() => { console.error('экран сломался'); });
    await expect.poll(() => { try { return readFileSync(join(w.data, 'journal.log'), 'utf8'); } catch { return ''; } }).toMatch(/ окно: экран сломался/);
  });
});

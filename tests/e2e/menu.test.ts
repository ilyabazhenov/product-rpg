import { afterEach, describe, expect, it } from 'vitest';
import { failed, hero, launch, plan, seed, world, type Running } from './world.ts';

let open: Running | null = null;
afterEach(async (t) => {
  if (open && t.task.result?.state === 'fail') await failed(open, t.task.name);
  await open?.close().catch(() => undefined); open = null;
});
/** Нажать пункт меню, как это делает пользователь мышью. */
const pick = (r: Running, menu: string, item: string): Promise<void> => r.app.evaluate(({ Menu }, [m, i]) => { Menu.getApplicationMenu()!.items.find((x) => x.label === m)!.submenu!.items.find((x) => x.label === i)!.click(); }, [menu, item] as const);
const title = (r: Running): Promise<string> => r.page.locator('[data-title]').first().innerText();

describe('меню программы', () => {
  it('«Настройки…» и «Новый герой…» ведут на свои экраны, а при закрытом окне — открывают его там же', async () => {
    const w = world('menu'); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w, { width: 900, height: 600 });
    const r = open;
    await r.page.locator('.pr-armory').waitFor();
    await pick(r, 'ProductRPG', 'Настройки…');
    await expect.poll(() => title(r)).toBe('Настройки');
    await pick(r, 'Файл', 'Новый герой…');
    await expect.poll(() => title(r)).toBe('Новый герой');
    await pick(r, 'Вид', 'Оружейная');
    await expect.poll(() => title(r)).toBe('Оружейная');
    // В меню видны сочетания, которые ловит само окно.
    expect(await r.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.flatMap((m) => m.submenu!.items).filter((i) => i.accelerator === 'CmdOrCtrl+N' || i.accelerator === 'CmdOrCtrl+,').map((i) => i.label))).toEqual(['Настройки…', 'Новый герой…']);

    // На Mac программа живёт и без окна: просьба из меню не должна потеряться.
    const next = r.app.waitForEvent('window');
    await r.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.close(); });
    await expect.poll(() => r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
    await pick(r, 'Файл', 'Новый герой…');
    r.page = await next;
    await expect.poll(() => title(r), { timeout: 20_000 }).toBe('Новый герой');
  });
});

describe('команды в подсказках', () => {
  it('нажатие копирует команду целиком и говорит об этом на самой кнопке', async () => {
    const w = world('hint'); plan(w, {}); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w, { width: 900, height: 600 });
    const r = open;
    // Настоящий буфер обмена не трогаем: записываем, что попросили скопировать.
    await r.app.evaluate(({ clipboard }) => { const g = globalThis as { copied?: string[] }; g.copied = []; clipboard.writeText = async (t: string) => { g.copied!.push(t); }; });
    await r.page.keyboard.press('Meta+,');
    const command = r.page.locator('.pr-cmd').filter({ hasText: 'codex login' });
    await command.click();
    await expect.poll(() => r.app.evaluate(() => (globalThis as { copied?: string[] }).copied)).toEqual(['codex login']);
    await expect.poll(() => command.getAttribute('class')).toContain('is-done');
    expect(await command.getAttribute('aria-label')).toBe('Скопировать: codex login');
  });
});

import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero } from '../../src/contract/state.ts';
import { failed, hero, launch, plan, project, seed, world, type Running } from './world.ts';

let open: Running | null = null;
let locked: string | null = null;
afterEach(async (t) => {
  if (locked) chmodSync(locked, 0o700);
  locked = null;
  if (open && t.task.result?.state === 'fail') await failed(open, t.task.name);
  await open?.close().catch(() => undefined); open = null;
});
const pick = (r: Running, menu: string, item: string): Promise<void> => r.app.evaluate(({ Menu }, [m, i]) => { Menu.getApplicationMenu()!.items.find((x) => x.label === m)!.submenu!.items.find((x) => x.label === i)!.click(); }, [menu, item] as const);
const engine = (r: Running): Promise<number> => r.app.evaluate(({ app }) => app.getAppMetrics().find((m) => m.type === 'Utility' && m.name === 'ProductRPG')!.pid);
const NEW = 'https://github.com/ilyabazhenov/product-rpg/issues/new';

describe('когда что-то сломалось', () => {
  it('данные открываются долго: Пруф говорит об этом, «Открыть заново» помогает, а прежний отказ за сбой не выдаём', async () => {
    const w = world('slow-open'); plan(w, {}); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w, { width: 900, height: 600 });
    const { page } = open;
    await page.locator('.pr-armory').waitFor();
    // Сценарии зависли, а окно открывают заново: ответа ему не дождаться.
    const pid = await engine(open);
    process.kill(pid, 'SIGSTOP');
    try {
      await page.reload();
      const said = page.getByRole('status');
      const again = page.getByRole('button', { name: 'Открыть заново' });
      const face = page.locator('.pr-opening img');
      await said.waitFor();
      expect(await said.innerText()).toBe('Читаю ваших героев');
      expect(await again.count()).toBe(0);
      await page.waitForTimeout(1_000);
      const at = await face.boundingBox();
      await again.waitFor({ timeout: 10_000 });
      expect(await said.innerText()).toBe('Дольше обычного. Герои на месте');
      expect(await face.boundingBox()).toEqual(at);
      await page.evaluate(() => { const g = globalThis as { alarmed?: boolean }; new MutationObserver(() => { if (document.querySelector('.pr-fatal h2')) g.alarmed = true; }).observe(document.body, { childList: true, subtree: true }); });
      await again.click();
      await page.locator('.pr-armory').waitFor();
      expect(await page.evaluate(() => (globalThis as { alarmed?: boolean }).alarmed ?? false)).toBe(false);
    } finally { try { process.kill(pid, 'SIGKILL'); } catch { /* уже закрыт */ } }
  });
  it('«Открыть заново» посреди оценки сначала останавливает её: модель не остаётся работать, продолжить можно', async () => {
    const w = world('slow-job'); plan(w, {});
    seed(w, [hero('one', { name: 'Первый', sources: [{ id: 'src-one', kind: 'folder', path: project(w, 'one', { 'package.json': '{"name":"one"}', 'src/a.ts': 'export const a = 1;\n' }), remote: null }], readers: ['claude'] })]);
    writeFileSync(join(w.bin, 'hold'), '');
    open = await launch(w, { width: 900, height: 600 });
    const { page } = open;
    const running = (): string => { try { return execFileSync('pgrep', ['-f', join(w.bin, 'claude')], { encoding: 'utf8' }).trim(); } catch { return ''; } };
    await page.getByText('Первый').first().click();
    await page.getByRole('button', { name: 'Изучить', exact: true }).click();
    await page.getByRole('button', { name: 'Начать оценку' }).click();
    await expect.poll(running, { timeout: 20_000 }).not.toBe('');
    const pid = await engine(open);
    process.kill(pid, 'SIGSTOP');
    try {
      await page.reload();
      await page.getByRole('button', { name: 'Открыть заново' }).click({ timeout: 10_000 });
      await page.waitForTimeout(300);
      process.kill(pid, 'SIGCONT');
      await page.locator('.pr-armory').waitFor();
      await expect.poll(running).toBe('');
      const [h] = (await page.evaluate(() => window.prpg.call('state'))).heroes;
      expect(h!.left).not.toBeNull();
    } finally { try { process.kill(pid, 'SIGKILL'); } catch { /* уже закрыт */ } }
  });
  it('две просьбы открыть заново подряд не оставляют второго процесса на тех же данных', async () => {
    const w = world('twice'); plan(w, {}); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w);
    const { app, page } = open;
    const all = (): Promise<number[]> => app.evaluate(({ app: a }) => a.getAppMetrics().filter((m) => m.type === 'Utility' && m.name === 'ProductRPG').map((m) => m.pid));
    const was = await engine(open);
    await page.evaluate(() => Promise.all([window.prpg.restart(), window.prpg.restart(), window.prpg.restart()]));
    await page.waitForFunction(async () => (await window.prpg.call('state').catch(() => null))?.heroes.length === 1);
    await expect.poll(async () => (await all()).length).toBe(1);
    expect(await all()).not.toContain(was);
  });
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

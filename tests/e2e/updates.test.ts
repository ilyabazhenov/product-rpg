import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { failed, hero, launch, plan, project, seed, world, type Running, type World } from './world.ts';

/** Номера считаем от своего: записанный «новым» однажды сам становится выпуском, и обновления тест уже не увидит. */
const OWN = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
const NEXT = OWN.replace(/^(\d+)\.(\d+)\.\d+$/, (_all, major: string, minor: string) => `${major}.${Number(minor) + 1}.0`);

let open: Running | null = null;
let server: Server | null = null;
afterEach(async (t) => {
  if (open && t.task.result?.state === 'fail') await failed(open, t.task.name);
  await open?.close().catch(() => undefined); open = null;
  server?.closeAllConnections(); server?.close(); server = null;
});
const button = (r: Running, name: string | RegExp) => r.page.getByRole('button', { name }).first();
const text = (r: Running, t: string | RegExp) => r.page.getByText(t).first();

/** Лента на этом Mac. Подпись сверяет macOS, а она работает только в собранной программе: её ответ подменяем. */
async function feed(w: World, version = NEXT, hang = 0): Promise<{ env: Record<string, string>; asked: string[]; ids: unknown[]; /** Сколько следующих загрузок начать и не закончить. */ stall: (n: number) => void; /** Сколько недокачанных оборвали с той стороны. */ broken: () => number }> {
  const zip = Buffer.alloc(200_000, 7); const asked: string[] = []; const ids: unknown[] = []; let stall = 0; let broken = 0;
  server = createServer((q, a) => {
    if (hang-- > 0) return;
    asked.push(new URL(q.url!, 'http://x').pathname); ids.push(q.headers['x-user-staging-id']);
    if (q.url!.startsWith('/latest-mac.yml')) a.end(`version: ${version}\nfiles:\n  - url: app.zip\n    sha512: ${createHash('sha512').update(zip).digest('base64')}\n    size: ${zip.length}\npath: app.zip\nreleaseDate: '2026-12-21T10:00:00.000Z'\n`);
    else if (stall-- > 0) { a.on('close', () => { broken += 1; }); a.writeHead(200, { 'Content-Length': zip.length }); a.write(zip.subarray(0, 1000)); } else a.end(zip);
  });
  await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok));
  const config = join(w.root, 'update.yml');
  // Скачанное кладём в папку прогона, а не в общие кеши Mac.
  writeFileSync(config, `provider: generic\nurl: http://127.0.0.1:${(server.address() as AddressInfo).port}\nupdaterCacheDirName: ${JSON.stringify(relative(join(homedir(), 'Library/Caches'), join(w.root, 'cache')))}\n`);
  return { env: { PRPG_UPDATE_CONFIG: config }, asked, ids, stall: (n) => { stall = n; }, broken: () => broken };
}
async function start(w: World, env: Record<string, string>): Promise<Running> {
  open = await launch(w, { env, width: 900, height: 600 }); open.page.setDefaultTimeout(15_000);
  await open.app.evaluate(({ autoUpdater }) => { const g = globalThis as { installs?: number }; g.installs = 0; autoUpdater.setFeedURL = () => undefined; autoUpdater.checkForUpdates = () => undefined; autoUpdater.quitAndInstall = () => { g.installs! += 1; }; });
  return open;
}
const mac = (r: Running, ok: boolean): Promise<void> => r.app.evaluate(({ autoUpdater }, good) => { if (good) autoUpdater.emit('update-downloaded'); else autoUpdater.emit('error', new Error('Code signature did not pass validation')); }, ok);
/** Попросили из меню — раздел должен быть перед глазами, а не под прокруткой. */
const seen = (r: Running): Promise<boolean> => r.page.locator('.pr-update').evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && e.contains(document.elementFromPoint(b.x + 20, b.y + b.height / 2)); });
const installs = (r: Running): Promise<number> => r.app.evaluate(() => (globalThis as { installs?: number }).installs ?? -1);
const menu = (r: Running): Promise<void> => r.app.evaluate(({ Menu }) => { Menu.getApplicationMenu()!.items[0]!.submenu!.items.find((i) => i.label.startsWith('Проверить'))!.click(); });

describe('обновление', () => {
  it('из меню: нашли, скачали, поставить не вышло — программа работает дальше и данные пишет', async () => {
    const w = world('update'); seed(w, [hero('one', { name: 'Первый' })]);
    const f = await feed(w); const r = await start(w, f.env);
    await menu(r);
    await text(r, `Скачали ${NEXT}`).waitFor(); expect(await r.page.getByRole('button', { name: 'Перезапустить и обновить' }).count()).toBe(0);
    await mac(r, true); await text(r, `Версия ${NEXT} готова`).waitFor(); await expect.poll(() => seen(r)).toBe(true);
    // Номер установки у всех один, лишнего у ленты не спрашиваем.
    expect([f.asked, new Set(f.ids)]).toEqual([['/latest-mac.yml', '/app.zip'], new Set(['00000000-0000-0000-0000-000000000000'])]);
    await button(r, 'Оружейная').click(); await button(r, `Обновить до ${NEXT}`).click();
    await button(r, `Обновляем до ${NEXT}`).waitFor(); await expect.poll(() => installs(r)).toBe(1);
    await mac(r, false);
    await text(r, `Не удалось поставить ${NEXT}: подпись не сошлась`).waitFor();
    await r.page.getByText('Обновлять автоматически').click();
    await r.page.getByRole('switch', { name: 'Обновлять автоматически', checked: false }).waitFor();
    await expect.poll(() => r.page.evaluate(async () => (await window.prpg.call('state')).settings.updates)).toBe(false);
    await r.close(); open = null;
    expect(JSON.parse(readFileSync(join(w.data, 'settings.json'), 'utf8'))).toMatchObject({ updates: false, welcomed: true });
  });
  it('выключено: сами не качаем, «Скачать» работает; новой нет — говорим', async () => {
    const w = world('update-off'); seed(w, [hero('one', {})], { welcomed: true, updates: false });
    const f = await feed(w); const r = await start(w, f.env);
    await menu(r); await text(r, `Вышла версия ${NEXT}`).waitFor(); expect(f.asked).toEqual(['/latest-mac.yml']);
    await button(r, 'Что нового').click(); expect(await r.opened()).toEqual([`https://github.com/ilyabazhenov/product-rpg/releases/tag/v${NEXT}`]);
    await button(r, 'Скачать').click(); await text(r, `Скачали ${NEXT}`).waitFor(); await mac(r, false);
    await text(r, /подпись не сошлась/).waitFor(); expect(await installs(r)).toBe(0);
  });
  it('настройки: разделы, переключатель сети, открытая форма, просьба из меню', async () => {
    const w = world('settings'); seed(w, [hero('one', {})], { welcomed: true, updates: false, net: false });
    const r = await start(w, (await feed(w, OWN)).env); const { page } = r;
    const key = page.getByLabel('Ключ API'); const now = (): Promise<string | null> => page.locator('.pr-set-nav [aria-current]').textContent();
    await button(r, 'Настройки').click(); await button(r, 'Подключить модель по API').click(); await key.fill('набрано');
    // ⌘, в открытых настройках не сбрасывает ни раздел, ни набранное.
    await page.keyboard.press('Meta+,'); expect(await key.inputValue()).toBe('набрано');
    await menu(r); await text(r, /^Последняя\. Проверено сегодня/).waitFor();
    expect(await now()).toContain('О программе'); expect(await seen(r)).toBe(true); expect(await key.count()).toBe(0);
    // Поле с курсором исчезло: фокус не потерян, а на заголовке.
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Настройки');
    await button(r, /^Исполнители/).click(); await button(r, 'Подключить модель по API').waitFor(); expect(await key.count()).toBe(0);
    await button(r, /^Данные и сеть/).click(); await expect.poll(now).toContain('Нет входа в GitHub'); await button(r, 'Проверить снова').waitFor();
    const net = page.getByRole('switch', { name: 'Сверяться с интернетом' }); expect(await net.getAttribute('aria-checked')).toBe('false');
    await net.focus(); await page.keyboard.press('Space');
    await expect.poll(() => (JSON.parse(readFileSync(join(w.data, 'settings.json'), 'utf8')) as { net: boolean }).net).toBe(true);
    await expect.poll(() => net.getAttribute('aria-checked')).toBe('true');
  });
  it('идёт оценка: не ставим, даже если попросить напрямую', async () => {
    const w = world('update-busy'); const dir = project(w, 'demo', { 'README.md': '# Демо\n', 'a.ts': 'export const a = 1;\n' });
    seed(w, [hero('one', { name: 'Первый', readers: ['claude'], sources: [{ id: 'src-one', kind: 'folder', path: dir, remote: null }] })]);
    plan(w, {}); writeFileSync(join(w.bin, 'hold'), 'ИСГ');
    const r = await start(w, (await feed(w)).env);
    await menu(r); await text(r, `Скачали ${NEXT}`).waitFor(); await mac(r, true); await text(r, `Версия ${NEXT} готова`).waitFor();
    await button(r, 'Оружейная').click(); await button(r, /^Обновить до/).waitFor();
    await button(r, /^Изучить/).click();
    const agree = r.page.locator('.pr-form .pr-check').filter({ hasText: 'Anthropic' }).locator('input'); if (await agree.count()) await agree.check();
    await button(r, 'Начать оценку').click(); await expect.poll(() => r.page.evaluate(async () => (await window.prpg.call('state')).jobs.length)).toBe(1);
    await menu(r); await text(r, 'Идёт оценка. Обновить можно, когда закончим').waitFor();
    expect(await button(r, 'Перезапустить и обновить').isDisabled()).toBe(true);
    await r.page.evaluate(() => window.prpg.installUpdate()); expect(await installs(r)).toBe(0);
  });
  it('данные не открылись: обновиться можно с экрана сбоя', async () => {
    const w = world('update-fatal'); seed(w, [hero('one', {})]);
    const locked = join(w.data, 'snapshots', 'old'); mkdirSync(locked, { recursive: true }); writeFileSync(join(locked, 'a'), ''); chmodSync(locked, 0o500);
    try {
      const r = await start(w, (await feed(w)).env);
      await text(r, 'Данные героев не открылись').waitFor();
      await button(r, 'Проверить обновления').click(); await text(r, `Скачали ${NEXT}`).waitFor(); await mac(r, true);
      await button(r, 'Перезапустить и обновить').click(); await expect.poll(() => installs(r)).toBe(1);
    } finally { chmodSync(locked, 0o700); }
  });
  it('лента молчит: говорим об этом, «Повторить» спрашивает заново', async () => {
    const w = world('update-hang'); seed(w, [hero('one', {})], { welcomed: true, updates: false });
    // Настоящие 20 секунд считает `tests/updates.test.ts`, здесь ждём меньше.
    const f = await feed(w, OWN, 1); const r = await start(w, { ...f.env, PRPG_CHECK_WAIT: '5000' });
    await menu(r); await text(r, 'Не удалось проверить: нет связи с GitHub').waitFor({ timeout: 25_000 });
    await button(r, 'Повторить').click(); await text(r, /^Последняя\. Проверено сегодня/).waitFor({ timeout: 5_000 });
  });
  it('проверку и загрузку можно отменить, а потом скачать заново', async () => {
    const w = world('update-cancel'); seed(w, [hero('one', {})], { welcomed: true, updates: false });
    const f = await feed(w, NEXT, 1); const r = await start(w, f.env);
    await menu(r); await text(r, 'Проверяем').waitFor(); await button(r, 'Отменить').click(); await text(r, 'Ещё не проверяли').waitFor(); expect(f.asked).toEqual([]);
    await button(r, 'Проверить обновления').click(); await text(r, `Вышла версия ${NEXT}`).waitFor();
    f.stall(1); await button(r, 'Скачать').click(); await r.page.getByRole('progressbar').waitFor(); await expect.poll(() => f.asked.at(-1), { timeout: 10_000 }).toBe('/app.zip'); expect(f.broken()).toBe(0); if (process.env.PRPG_SHOTS) await r.page.screenshot({ path: join(process.env.PRPG_SHOTS, 'update.png') });
    await button(r, 'Отменить').click(); await text(r, `Вышла версия ${NEXT}`).waitFor(); await expect.poll(() => f.broken(), { timeout: 10_000 }).toBe(1);
    await button(r, 'Скачать').click(); await text(r, `Скачали ${NEXT}`).waitFor();
    // macOS ещё сверяет подпись: и это можно прервать.
    await button(r, 'Отменить').click(); await text(r, `Вышла версия ${NEXT}`).waitFor();
    // Файл у macOS отобрали: она сообщает об ошибке, но для окна это не сбой.
    await mac(r, false); await button(r, 'Скачать').click(); await text(r, `Скачали ${NEXT}`).waitFor(); await mac(r, true); await text(r, `Версия ${NEXT} готова`).waitFor();
  });
  it('страница ещё грузится: просьба из меню не теряется', async () => {
    const w = world('update-early'); seed(w, [hero('one', {})]); const r = await start(w, (await feed(w, OWN)).env);
    await r.app.evaluate(({ BrowserWindow, Menu }) => { BrowserWindow.getAllWindows()[0]!.webContents.reload(); setImmediate(() => Menu.getApplicationMenu()!.items[0]!.submenu!.items.find((i) => i.label.startsWith('Проверить'))!.click()); });
    await text(r, /^Последняя\. Проверено сегодня/).waitFor();
  });
  it('первый запуск: в сеть сами не ходим, из меню — можно; из исходников пункт выключен', async () => {
    const w = world('update-first'); const f = await feed(w); let r = await start(w, f.env);
    await button(r, 'Войти в Оружейную').waitFor(); expect(f.asked).toEqual([]);
    await menu(r); await text(r, `Вышла версия ${NEXT}`).waitFor(); expect(f.asked).toEqual(['/latest-mac.yml']);
    await expect.poll(() => seen(r)).toBe(true);
    await r.close();
    const own = world('update-own'); seed(own, [hero('one', {})]); r = await start(own, {});
    expect(await r.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items[0]!.submenu!.items.find((i) => i.label.startsWith('Проверить'))!.enabled)).toBe(false);
    await button(r, 'Настройки').click(); await button(r, /^О программе/).click(); await text(r, 'Собрана из исходников, сама не обновляется').waitFor();
    expect(await r.page.getByText('Обновлять автоматически').count()).toBe(0);
  });
});

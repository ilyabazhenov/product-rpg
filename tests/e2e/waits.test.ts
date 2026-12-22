import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commit, program } from '../helpers.ts';
import { failed, hero, launch, plan, project, sample, seed, world, type Running, type World } from './world.ts';

/** Долгое видно и отменяется в самом окне. GitHub подставной: файл `gh-hold` держит его ответы, `gh-user` — и вопрос о входе. */
let open: Running | null = null;
let server: Server | null = null;
afterEach(async (t) => {
  if (open && t.task.result?.state === 'fail') await failed(open, t.task.name);
  await open?.close().catch(() => undefined); open = null;
  server?.closeAllConnections(); server?.close(); server = null;
});
const button = (r: Running, name: string | RegExp) => r.page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) }).first();
const text = (r: Running, t: string | RegExp) => r.page.getByText(t).first();
const state = (r: Running) => r.page.evaluate(() => window.prpg.call('state'));
const wait = (r: Running, t: string) => r.page.locator('.pr-wait').filter({ hasText: t });
const cancel = async (r: Running, t: string): Promise<void> => { await wait(r, t).getByRole('button', { name: 'Отменить' }).click(); await wait(r, t).waitFor({ state: 'detached', timeout: 2_000 }); };
/** Программы ищет настоящая оболочка: на занятом Mac это несколько секунд. */
const LONG = { timeout: 15_000 };
/** Отменил сам — об ошибке не говорим. */
const calm = async (r: Running): Promise<void> => { expect(await r.page.getByText('Остановлено').count()).toBe(0); };

const shot = async (r: Running, name: string): Promise<void> => { if (process.env.PRPG_SHOTS) await r.page.screenshot({ path: join(process.env.PRPG_SHOTS, `${name}.png`) }); };

function github(w: World): { hold: (on: boolean, file?: string) => void; running: () => string } {
  const repo = JSON.stringify({ full_name: 'me/demo', private: false, size: 10, default_branch: 'main', pushed_at: '2026-12-01T10:00:00Z' });
  const held = (f: string): string => `while [ -f '${join(w.bin, f)}' ]; do sleep 0.1; done`;
  program(w.bin, 'gh', `case "$*" in *" user") ${held('gh-user')}; echo '{"login":"me"}'; exit 0;; esac\n${held('gh-hold')}\ncase "$*" in *user/repos*) echo '[[${repo}]]';; *repos/me/demo) echo '${repo}';; *) echo '[]';; esac`);
  return {
    hold: (on, file = 'gh-hold') => { if (on) writeFileSync(join(w.bin, file), ''); else rmSync(join(w.bin, file), { force: true }); },
    running: () => { try { return execFileSync('pgrep', ['-f', join(w.bin, 'gh')], { encoding: 'utf8' }).trim(); } catch { return ''; } },
  };
}
const start = async (w: World): Promise<Running> => { open = await launch(w, { width: 900, height: 700 }); open.page.setDefaultTimeout(15_000); return open; };

describe('ход и отмена', () => {
  it('новый герой: список и ссылка прерываются, программа gh закрыта, повтор находит', async () => {
    const w = world('waits-add'); const gh = github(w); seed(w, [hero('one', { name: 'Первый' })]); const r = await start(w);
    await expect.poll(async () => (await state(r)).github.state, LONG).toBe('ready'); gh.hold(true);
    await r.page.keyboard.press('Meta+n'); await button(r, 'GitHub').click();
    await wait(r, 'Спрашиваю список у GitHub').waitFor(); await expect.poll(gh.running).not.toBe(''); await shot(r, 'add-list');
    await cancel(r, 'Спрашиваю список у GitHub'); await text(r, 'Поиск остановлен').waitFor(); await expect.poll(gh.running).toBe(''); await shot(r, 'add-stopped');
    await r.page.getByRole('textbox').first().fill('me/demo'); await r.page.keyboard.press('Enter'); await cancel(r, 'Читаю репозиторий'); await calm(r);
    await r.page.getByRole('textbox').first().fill(''); gh.hold(false); await button(r, 'Проверить снова').click(); await r.page.locator('.pr-item').filter({ hasText: 'demo' }).waitFor();
    // Ушли с экрана посреди поиска — он не остаётся висеть.
    gh.hold(true); await r.page.getByRole('textbox').first().fill('me/demo'); await r.page.keyboard.press('Enter'); await wait(r, 'Читаю репозиторий').waitFor();
    await button(r, 'Оружейная').click(); await expect.poll(async () => (await state(r)).waits, LONG).toEqual([]); await expect.poll(gh.running).toBe(''); await calm(r);
  });
  it('настройки героя: новая ссылка видна, отменяется и сама не появляется', async () => {
    const w = world('waits-tune'); const gh = github(w); const dir = project(w, 'demo', { 'a.ts': 'export const a = 1;\n' });
    seed(w, [hero('one', { name: 'Первый', sources: [{ id: 'src-one', kind: 'folder', path: dir, remote: null }] })]); const r = await start(w);
    await expect.poll(async () => (await state(r)).waits, LONG).toEqual([]); gh.hold(true);
    await text(r, 'Первый').click(); await button(r, 'Настроить героя').click();
    const field = r.page.getByPlaceholder('github.com/owner/name'); const ask = async (): Promise<void> => { if (await field.count() === 0) await r.page.locator('.pr-box-row button').nth(1).click(); await field.fill('me/demo'); await field.press('Enter'); await wait(r, 'Читаю репозиторий').waitFor(); await shot(r, 'tune'); };
    await ask(); await cancel(r, 'Читаю репозиторий'); await calm(r); expect(await field.inputValue()).toBe('me/demo');
    await ask(); await r.page.keyboard.press('Escape'); if (await field.count()) await button(r, 'Оружейная').click(); gh.hold(false);
    await expect.poll(async () => (await state(r)).waits, LONG).toEqual([]); await r.page.waitForTimeout(500); expect((await state(r)).heroes[0]!.sources).toHaveLength(1);
  });
  it('фоновый опрос: быстрый не мелькает, долгий виден внизу окна и отменяется', async () => {
    const w = world('waits-back'); const gh = github(w); const dir = project(w, 'demo', { 'a.ts': 'export const a = 1;\n' }); gh.hold(true);
    seed(w, [hero('one', { name: 'Первый', sources: [{ id: 'src-one', kind: 'folder', path: dir, remote: 'me/demo' }] })], { welcomed: true, net: true }); const r = await start(w);
    const line = r.page.locator('.pr-background'); await expect.poll(async () => (await state(r)).waits.map((x) => x.kind)).toContain('heroes'); expect(await line.count()).toBe(0);
    await line.waitFor({ timeout: 5_000 }); expect(await line.innerText()).toContain('Смотрю, что изменилось в папках и на GitHub');
    // Плашка целиком в окне и ничего нажимаемого не закрывает собой.
    expect(await line.evaluate((e) => { const b = e.getBoundingClientRect(); return b.right <= innerWidth && b.bottom <= innerHeight && b.left >= 0; })).toBe(true);
    await shot(r, 'background');
    await line.getByRole('button', { name: 'Отменить' }).click(); await line.waitFor({ state: 'detached', timeout: 2_000 }); await expect.poll(gh.running).toBe(''); await calm(r);
    // Возврат в окно GitHub снова не тревожит.
    await r.page.evaluate(() => window.prpg.call('refreshHeroes')); expect(gh.running()).toBe('');
  });
  it('«Проверить работу»: GitHub молчит, а проверку уже видно и можно остановить', async () => {
    const w = world('waits-check'); const gh = github(w); const dir = project(w, 'demo', { 'src/sum.ts': 'export const sum = 1;\n' }); plan(w, {});
    seed(w, [hero('one', { name: 'Первый', readers: ['claude'], answers: sample('c'), assessedAt: '2026-12-20T10:00:00.000Z', sources: [{ id: 'src-one', kind: 'folder', path: dir, remote: 'me/demo' }] })], { welcomed: true, net: true, last: { runner: 'claude', model: 'opus', effort: 'medium' } });
    const r = await start(w); await expect.poll(async () => (await state(r)).waits, LONG).toEqual([]);
    await text(r, 'Первый').click(); await r.page.evaluate(async () => { const h = (await window.prpg.call('state')).heroes[0]!; await window.prpg.call('takeQuest', h.id, h.quests[0]!.key); await window.prpg.call('startQuest', h.id); });
    commit(dir, { 'src/b.ts': 'export const b = 1;\n' }); await r.page.evaluate(() => window.prpg.call('refreshHeroes')); await button(r, /Открыть задание|Продолжить/).click(); gh.hold(true);
    await button(r, 'Проверить работу').click(); await text(r, 'Смотрю, что изменилось').waitFor({ timeout: 2_000 }); await shot(r, 'check');
    await button(r, 'Остановить').click(); await expect.poll(async () => (await state(r)).jobs).toEqual([]); await text(r, 'Вы остановили проверку').waitFor(); await button(r, 'Проверить работу').waitFor();
  });
  it('настройки: поиск программ прерывается, известное остаётся, повтор узнаёт остальное', async () => {
    const w = world('waits-runners'); const gh = github(w); gh.hold(true, 'gh-user'); seed(w, [hero('one', {})]); const r = await start(w);
    await expect.poll(async () => (await state(r)).runners.length, LONG).toBe(2); await button(r, 'Настройки').click(); await shot(r, 'runners'); await cancel(r, 'Ищу программы на этом Mac'); await calm(r); expect((await state(r)).runners.map((x) => x.id)).toEqual(['claude', 'codex']); await shot(r, 'runners-stopped');
    await button(r, /^Данные и сеть/).click(); await expect.poll(() => r.page.locator('.pr-set-nav [aria-current]').textContent()).toContain('GitHub не проверен');
    gh.hold(false, 'gh-user'); await button(r, 'Проверить снова').click(); await expect.poll(async () => (await state(r)).github.state, LONG).toBe('ready');
  });
  it('модель по API: поиск моделей отменяется, набранное остаётся', async () => {
    let asked = 0; let gone = 0; server = createServer((q) => { asked += 1; q.on('close', () => { gone += 1; }); }); await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok));
    const w = world('waits-api'); seed(w, [hero('one', {})]); const r = await start(w);
    await button(r, 'Настройки').click(); await button(r, 'Подключить модель по API').click(); await button(r, 'Другой').click();
    await r.page.getByLabel('Адрес').fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); await button(r, 'Дальше').click();
    const form = r.page.locator('.pr-api'); await form.getByText('Спрашиваю список моделей').waitFor(); await expect.poll(() => asked).toBe(1); await shot(r, 'api');
    await form.getByRole('button', { name: 'Отменить' }).click(); await form.getByText('Спрашиваю список моделей').waitFor({ state: 'detached', timeout: 2_000 });
    await expect.poll(() => gone).toBe(1); expect(await form.getByRole('alert').count()).toBe(0); await calm(r); expect(await r.page.getByLabel('Адрес').inputValue()).toContain('127.0.0.1'); expect(await button(r, 'Дальше').isEnabled()).toBe(true);
  });
});

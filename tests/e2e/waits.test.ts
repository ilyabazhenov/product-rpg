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
/** Герой с папкой и репозиторием: его проверка спрашивает GitHub. */
const linked = (w: World) => hero('one', { name: 'Первый', sources: [{ id: 'src-one', kind: 'folder', path: project(w, 'demo', { 'a.ts': 'export const a = 1;\n' }), remote: 'me/demo' }] });
const NET = { welcomed: true, net: true };
/** Фоновое в полосе: кружок, карточка и отмена в ней. */
const circle = (r: Running) => r.page.locator('.pr-rail-item.is-wait');
const card = (r: Running) => r.page.locator('.pr-rail-card');
const off = (r: Running, what: string) => card(r).getByRole('button', { name: `Отменить: ${what}` });
const focusedTitle = (r: Running): Promise<boolean> => r.page.evaluate(() => document.activeElement!.matches('[data-title]'));
/** Всё, что началось при запуске, кончилось, и начался долгий поиск программ. Папки не годятся: ответ GitHub о них помнится несколько минут. */
const slow = async (r: Running, gh: { hold: (on: boolean, file?: string) => void }): Promise<void> => {
  await expect.poll(async () => { const s = await state(r); return s.runners.length > 0 && s.waits.length === 0; }, LONG).toBe(true); gh.hold(true, 'gh-user');
  await r.page.evaluate(() => { window.prpg.call('refreshRunners').catch(() => undefined); }); await expect.poll(async () => (await state(r)).waits.map((x) => x.kind)).toEqual(['runners']);
};
const inside = (r: Running): Promise<boolean> => card(r).evaluate((e) => { const b = e.getBoundingClientRect(); return b.right <= innerWidth && b.bottom <= innerHeight && b.left >= 0 && b.top >= 0; });
const focused = (r: Running): Promise<string | null> => r.page.evaluate(() => document.activeElement!.getAttribute('aria-label'));
const start = async (w: World, height = 700): Promise<Running> => { open = await launch(w, { width: 900, height }); open.page.setDefaultTimeout(15_000); return open; };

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
  it('фоновый опрос: долгий виден кружком в полосе и отменяется', async () => {
    const w = world('waits-back'); const gh = github(w); gh.hold(true); seed(w, [linked(w)], NET); const r = await start(w);
    // Поиск программ при запуске на занятом Mac тоже бывает долгим: ждём, пока останется один опрос.
    await expect.poll(async () => (await state(r)).waits.map((x) => x.kind), LONG).toEqual(['heroes']);
    await circle(r).filter({ hasText: 'Сверяю' }).waitFor({ timeout: 5_000 }); expect(await circle(r).getAttribute('aria-label')).toBe('Сверяю. Смотрю, что изменилось в папках и на GitHub'); expect(await circle(r).getAttribute('aria-expanded')).toBe('false');
    await circle(r).click(); expect(await card(r).innerText()).toContain('Смотрю, что изменилось в папках и на GitHub'); expect(await inside(r)).toBe(true); await shot(r, 'background');
    await circle(r).click(); await card(r).waitFor({ state: 'detached' }); await circle(r).click();
    await off(r, 'Смотрю').click(); await circle(r).waitFor({ state: 'detached', timeout: 2_000 }); expect(await card(r).count()).toBe(0); await expect.poll(gh.running).toBe(''); await calm(r);
    // Возврат в окно GitHub снова не тревожит.
    await r.page.evaluate(() => window.prpg.call('refreshHeroes')); expect(gh.running()).toBe('');
  });
  it('две работы сразу: один кружок, у каждой своя отмена, фокус не теряется', async () => {
    const w = world('waits-two'); const gh = github(w); gh.hold(true); gh.hold(true, 'gh-user'); seed(w, [linked(w)], NET); const r = await start(w);
    await circle(r).filter({ hasText: '2 дела' }).waitFor(LONG); await circle(r).focus(); await r.page.keyboard.press('Enter');
    expect(await card(r).locator('li').count()).toBe(2); expect(await inside(r)).toBe(true); await shot(r, 'background-two');
    // С кружка Tab ведёт в карточку, стрелки ходят только по полосе.
    await r.page.keyboard.press('Tab'); expect(await focused(r)).toBe('Отменить: Смотрю, что изменилось в папках и на GitHub');
    await r.page.keyboard.press('Enter'); await circle(r).filter({ hasText: 'Ищу' }).waitFor({ timeout: 2_000 }); expect(await focused(r)).toBe('Отменить: Ищу программы на этом Mac'); expect(await card(r).locator('li').count()).toBe(1);
    await r.page.keyboard.press('Enter'); await circle(r).waitFor({ state: 'detached', timeout: 2_000 }); await expect.poll(gh.running).toBe(''); expect(await focused(r)).toBe('Оружейная');
    await r.page.keyboard.press('ArrowDown'); expect(await focused(r)).toMatch(/^Первый/); await calm(r);
  });
  it('карточка: Esc, другой экран и щелчок мимо закрывают её, сама она не открывается', async () => {
    const w = world('waits-card'); const gh = github(w); gh.hold(true, 'gh-user'); seed(w, [linked(w)], NET); const r = await start(w);
    await circle(r).waitFor(LONG); await text(r, 'Первый').click(); await r.page.locator('.pr-frame').waitFor();
    await circle(r).click(); await r.page.keyboard.press('Escape'); await card(r).waitFor({ state: 'detached' }); expect(await r.page.locator('.pr-frame').count()).toBe(1); expect(await focused(r)).toMatch(/^Ищу/);
    await circle(r).click(); await card(r).waitFor(); await r.page.keyboard.press('Meta+n'); await r.page.locator('.pr-frame').waitFor({ state: 'detached' }); expect(await card(r).count()).toBe(0);
    await r.page.keyboard.press('Meta+1'); await r.page.locator('.pr-frame').waitFor(); await circle(r).click(); await card(r).waitFor();
    // За пустое место шапки окно двигают: пока карточка открыта, щелчок там её закрывает.
    expect(await r.page.locator('.pr-tabs').evaluate((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region'))).toBe('no-drag');
    await r.page.locator('.pr-tabs').click({ position: { x: 300, y: 26 } }); await card(r).waitFor({ state: 'detached' });
    await circle(r).click(); await card(r).waitFor(); gh.hold(false, 'gh-user'); await circle(r).waitFor({ state: 'detached', timeout: 10_000 });
    gh.hold(true, 'gh-user'); void r.page.evaluate(() => { window.prpg.call('refreshRunners').catch(() => undefined); }); await circle(r).waitFor(LONG); expect(await card(r).count()).toBe(0);
  });
  it('работа кончилась сама: подсказка не висит, фокус не теряется и потом не прыгает', async () => {
    const w = world('waits-end'); const gh = github(w); seed(w, [linked(w)], NET); const r = await start(w); const tip = r.page.locator('.pr-rail-tip');
    await slow(r, gh); await circle(r).waitFor({ timeout: 5_000 });
    // У мыши из теста сдвиг всегда нулевой, а полоса такое наведением не считает: событие со сдвигом посылаем сами.
    await circle(r).evaluate((e) => { e.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, movementX: 5 })); }); await tip.waitFor({ timeout: 3_000 }); expect(await tip.innerText()).toContain('Ищу программы'); await shot(r, 'background-tip');
    gh.hold(false, 'gh-user'); await circle(r).waitFor({ state: 'detached', timeout: 10_000 }); expect(await tip.count()).toBe(0);
    await slow(r, gh); await circle(r).waitFor({ timeout: 5_000 }); await circle(r).click(); await off(r, 'Ищу').focus(); gh.hold(false, 'gh-user'); await circle(r).waitFor({ state: 'detached', timeout: 10_000 }); expect(await focused(r)).toBe('Оружейная');
    // Ушли из полосы щелчком по пустому месту: следующая работа фокус не забирает.
    await r.page.evaluate(() => { (document.activeElement as HTMLElement).blur(); }); await slow(r, gh); await circle(r).waitFor({ timeout: 5_000 }); expect(await r.page.evaluate(() => document.activeElement === document.body)).toBe(true);
    // Другой экран с клавиатуры: карточки нет, фокус на заголовке. Другое окно закрывает карточку тоже.
    await circle(r).click(); await off(r, 'Ищу').focus(); await r.page.keyboard.press('Meta+1'); await r.page.locator('.pr-frame').waitFor(); await card(r).waitFor({ state: 'detached' }); expect(await focusedTitle(r)).toBe(true);
    await circle(r).click(); await card(r).waitFor(); await r.page.evaluate(() => { window.dispatchEvent(new Event('blur')); }); await card(r).waitFor({ state: 'detached' });
  });
  it('много героев в низком окне: быстрое не мелькает, кружок и кнопки под ним видны, верх списка на месте', async () => {
    const w = world('waits-many'); const gh = github(w); seed(w, [linked(w), ...Array.from({ length: 13 }, (_, i) => hero(`more-${i}`, { name: `Герой ${i}`, createdAt: `2026-12-02T10:00:${10 + i}.000Z` }))], NET);
    const r = await start(w, 600); const item = r.page.locator('.pr-rail-list .pr-rail-item'); const tops = (): Promise<number[]> => item.evaluateAll((all) => all.slice(0, 4).map((e) => e.getBoundingClientRect().top));
    await slow(r, gh); expect(await circle(r).count()).toBe(0); const before = await tops(); await circle(r).waitFor({ timeout: 5_000 }); expect(await tops()).toEqual(before); await shot(r, 'background-many');
    // Каждая кнопка нажимается в своей середине: её ничто не закрывает и край окна не режет.
    expect(await r.page.locator('.is-wait, .pr-rail-item.is-small').evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(); return b.bottom <= innerHeight && e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); }))).toEqual([true, true, true]);
    await item.last().click(); await r.page.locator('h1').filter({ hasText: 'Герой 12' }).waitFor();
  });
  it('«Проверить работу»: GitHub молчит, а проверку уже видно и можно остановить', async () => {
    const w = world('waits-check'); const gh = github(w); const dir = project(w, 'demo', { 'src/sum.ts': 'export const sum = 1;\n' }); plan(w, {});
    seed(w, [hero('one', { name: 'Первый', readers: ['claude'], answers: sample('c'), assessedAt: '2026-12-20T10:00:00.000Z', sources: [{ id: 'src-one', kind: 'folder', path: dir, remote: 'me/demo' }] })], { welcomed: true, net: true, last: { runner: 'claude', model: 'opus', effort: 'medium' } });
    const r = await start(w); await expect.poll(async () => (await state(r)).waits, LONG).toEqual([]);
    await text(r, 'Первый').click(); await r.page.evaluate(async () => { const h = (await window.prpg.call('state')).heroes[0]!; await window.prpg.call('startQuest', h.id, await window.prpg.call('showQuest', h.id, h.quests[0]!.key)); });
    commit(dir, { 'src/b.ts': 'export const b = 1;\n' }); await r.page.evaluate(() => window.prpg.call('refreshHeroes')); await button(r, /Открыть задание|Продолжить/).click(); gh.hold(true);
    // Прежнее согласие было только на код, а продукт связан с GitHub: без нового проверку не начать.
    expect(await button(r, 'Проверить работу').isDisabled()).toBe(true); await r.page.locator('.pr-check').filter({ hasText: 'данные о нём с GitHub' }).locator('input').check();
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
    const form = r.page.locator('.pr-api'); await form.getByText('Спрашиваю список моделей').waitFor();
    // Запрос уходит после чтения сертификатов Mac: на занятом компьютере это не одна секунда.
    await expect.poll(() => asked, LONG).toBe(1); await shot(r, 'api');
    await form.getByRole('button', { name: 'Отменить' }).click(); await form.getByText('Спрашиваю список моделей').waitFor({ state: 'detached', timeout: 2_000 });
    await expect.poll(() => gone).toBe(1); expect(await form.getByRole('alert').count()).toBe(0); await calm(r); expect(await r.page.getByLabel('Адрес').inputValue()).toContain('127.0.0.1'); expect(await button(r, 'Дальше').isEnabled()).toBe(true);
  });
});

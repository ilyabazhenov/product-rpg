import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero } from '../../src/contract/state.ts';
import { failed, hero, launch, project, sample, seed, world, type Running, type World } from './world.ts';

/** Сбой, закрытие и возврат: набранное, начатое и сохранённое не теряется. */
let open: Running | null = null;
afterEach(async (t) => { if (open && t.task.result?.state === 'fail') await failed(open, t.task.name); await open?.close().catch(() => undefined); open = null; });
const start = async (w: World): Promise<Running> => (open = await launch(w));
const button = (r: Running, name: string | RegExp) => r.page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) }).first();
const text = (r: Running, t: string | RegExp) => r.page.getByText(t).first();
const FILES = { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\n' };
const saved = (w: World, id: string): Hero => JSON.parse(readFileSync(join(w.data, 'heroes', `hero-${id}.json`), 'utf8')) as Hero;

describe('ничего не теряется', () => {
  it('печатали и сразу закрыли программу — текст задания дописан', async () => {
    const w = world('leave');
    const dir = project(w, 'demo', FILES);
    seed(w, [hero('demo', { name: 'Демо', sources: [{ id: 's', kind: 'folder', path: dir, remote: null }], answers: sample('c'), assessedAt: new Date().toISOString(), readers: ['claude'] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'Задания').click();
    await r.page.locator('.pr-quests button').first().click();
    const field = r.page.getByLabel('Задание для Claude Code');
    await field.fill('Начал');
    // Без пауз дольше полсекунды: раньше запись ждала бы конца печати.
    await field.pressSequentially(' и печатаю без остановки', { delay: 60 });
    await expect.poll(() => saved(w, 'demo').tasks[0]?.text ?? '').toContain('Начал и');
    await field.fill('Последнее слово');
    await r.close();
    open = null;
    expect(saved(w, 'demo').tasks[0]!.text).toBe('Последнее слово');
  });

  it('файл героя повреждён — открыта прежняя копия, об этом сказано, повреждённый цел', async () => {
    const w = world('broken');
    seed(w, [hero('one', { name: 'Первый' })]);
    const file = join(w.data, 'heroes/hero-one.json');
    writeFileSync(`${file}.bak`, readFileSync(file));
    writeFileSync(file, '{"version":1,"na');
    const r = await start(w);
    await text(r, /Файл героя «Первый» повреждён.*прежняя копия/).waitFor();
    await r.page.evaluate(() => window.prpg.call('updateHero', 'hero-one', { name: 'Целый' }));
    expect(saved(w, 'one').name).toBe('Целый');
    const kept = readdirSync(join(w.data, 'heroes')).filter((f) => f.includes('.broken-'));
    expect(kept.map((f) => readFileSync(join(w.data, 'heroes', f), 'utf8'))).toEqual(['{"version":1,"na']);
  });

  it('скачивание прервалось: сказано куда, «Не нужно» убирает строку', async () => {
    const w = world('cut');
    const to = join(w.projects, 'r');
    seed(w, [hero('one', { name: 'Первый', sources: [{ id: 's', kind: 'repo', repo: 'o/r', branch: 'main', closed: false, sizeKb: 1, fetchedAt: null, into: to }] })]);
    const r = await start(w);
    await text(r, 'Первый').click();
    await text(r, 'Скачивание в папку прервалось.').waitFor();
    await button(r, 'Скачать снова').waitFor();
    await button(r, 'Не нужно').click();
    await expect.poll(() => r.page.getByText('Скачивание в папку прервалось.').count()).toBe(0);
    expect(saved(w, 'one').sources[0]).not.toHaveProperty('into');
    expect(existsSync(to)).toBe(false);
  });

  it('у каждого проекта своя карточка: вернулись — всё набранное на месте', async () => {
    const w = world('drafts');
    project(w, 'alpha', FILES);
    project(w, 'beta', FILES);
    seed(w, []);
    const r = await start(w);
    await r.page.keyboard.press('Meta+n');
    const item = (n: string) => r.page.locator('.pr-item').filter({ hasText: n }).first();
    const name = r.page.getByLabel('Название');
    await item('alpha').click();
    await name.fill('Мой альфа');
    await button(r, 'Для всех').click();
    await item('beta').click();
    expect(await name.inputValue()).not.toBe('Мой альфа');
    await name.fill('Мой бета');
    await item('alpha').click();
    expect(await name.inputValue()).toBe('Мой альфа');
    expect(await button(r, 'Для всех').getAttribute('aria-pressed')).toBe('true');
    await item('beta').click();
    expect(await name.inputValue()).toBe('Мой бета');
  });

  it('согласие называет данные с GitHub, прежнего согласия на код мало', async () => {
    const w = world('github-consent');
    const dir = project(w, 'demo', FILES);
    seed(w, [hero('demo', { name: 'Демо', sources: [{ id: 's', kind: 'folder', path: dir, remote: 'o/r' }], readers: ['claude'] })]);
    const r = await start(w);
    await text(r, 'Демо').click();
    await button(r, 'Изучить').click();
    const agree = r.page.locator('.pr-form .pr-check').filter({ hasText: 'данные о нём с GitHub' });
    await agree.getByText(/предупреждения об уязвимостях/).waitFor();
    expect(await button(r, 'Начать оценку').isDisabled()).toBe(true);
    await agree.locator('input').check();
    expect(await button(r, 'Начать оценку').isDisabled()).toBe(false);
  });
});

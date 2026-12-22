import { afterEach, describe, expect, it } from 'vitest';
import { failed, hero, launch, plan, project, sample, seed, world, type Running } from './world.ts';

let open: Running | null = null;
afterEach(async (t) => {
  if (open && t.task.result?.state === 'fail') await failed(open, t.task.name);
  await open?.close().catch(() => undefined); open = null;
});
const day = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();

describe('шапка Оружейной', () => {
  it('герой с новым коммитом есть в списке, и нажатие ведёт к форме оценки, не начиная её', async () => {
    const w = world('header'); plan(w, {});
    const make = (id: string, name: string, assessedAt: string) => hero(id, { name, assessedAt, answers: sample('c'), sources: [{ id: `src-${id}`, kind: 'folder', path: project(w, id, { 'package.json': '{"name":"demo"}' }), remote: null }] });
    seed(w, [make('edited', 'Изменившийся', day(3)), make('same', 'Прежний', day(-1))]);
    open = await launch(w, { width: 900, height: 600 });
    const { page } = open;
    const check = page.getByRole('button', { name: 'Проверить изменившихся: 1' });
    await check.click();
    const rows = page.getByRole('menuitem');
    expect(await rows.count()).toBe(1);
    expect(await rows.first().getAttribute('aria-label')).toMatch(/^Изменившийся\. Правки (сегодня|вчера), оценка [34] дня назад\. около \d+ минут/);
    // Esc закрывает список и возвращает клавиатуру на кнопку.
    await page.keyboard.press('Escape');
    expect(await rows.count()).toBe(0);
    expect(await check.evaluate((e) => e === document.activeElement)).toBe(true);
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Начать оценку' }).waitFor();
    expect(await page.evaluate(async () => (await window.prpg.call('state')).jobs.length)).toBe(0);
  });

  it('«Добавить продукт» ведёт к новому герою, а без героев стоит только посреди экрана', async () => {
    const w = world('header-add'); seed(w, []);
    open = await launch(w, { width: 900, height: 600 });
    await open.page.locator('.pr-empty').waitFor();
    expect(await open.page.locator('.pr-top-side button').count()).toBe(0);
    await open.close();
    seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w, { width: 900, height: 600 });
    const add = open.page.locator('.pr-top-side button');
    await add.waitFor();
    expect(await add.innerText()).toBe('Добавить продукт');
    await add.click();
    await expect.poll(() => open!.page.locator('[data-title]').first().innerText()).toBe('Новый герой');
  });
});

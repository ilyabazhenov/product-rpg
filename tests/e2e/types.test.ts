import { symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { kitFor, kitOf } from '../../src/core/checks.ts';
import type { HeroType } from '../../src/core/types.ts';
import { g } from '../helpers.ts';
import { failed, launch, plan, project, seed, world, type Running, type World } from './world.ts';

let open: Running | null = null;
afterEach(async (t) => { if (open && t.task.result?.state === 'fail') await failed(open, t.task.name); await open?.close().catch(() => undefined); open = null; });
const button = (r: Running, name: string | RegExp) => r.page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) }).first();
const text = (r: Running, t: string | RegExp) => r.page.getByText(t).first();
const hero = async (r: Running) => (await r.page.evaluate(() => window.prpg.call('state'))).heroes[0]!;

/** Добавить из списка, согласиться и дождаться уровня. */
async function study(w: World, type: string, consent: string, stage = 'Для всех'): Promise<Running> {
  seed(w, []);
  const r = open = await launch(w);
  await r.page.keyboard.press('Meta+n');
  await r.page.locator('.pr-item').first().click();
  await button(r, type).click();
  // Пока не сказали, для кого продукт, добавить его нельзя.
  expect(await button(r, 'Добавить и изучить').isDisabled()).toBe(true);
  await button(r, stage).click();
  await button(r, 'Добавить и изучить').click();
  await r.page.locator('.pr-form .pr-check').filter({ hasText: consent }).locator('input').check();
  await button(r, 'Начать оценку').click();
  await text(r, 'Следующее задание').waitFor({ timeout: 90_000 });
  return r;
}
const own = async (r: Running, type: HeroType): Promise<void> => {
  const h = await hero(r);
  expect(h.type).toBe(type);
  expect(Object.keys(h.answers).filter((id) => !kitOf(type).get(id))).toEqual([]);
  expect(await r.page.locator('.pr-stats button').allInnerTexts().then((l) => l.length)).toBe(kitOf(type).stats.length);
  expect(await r.page.locator('.pr-gear').count()).toBe(0);
};

describe('другие типы в окне', () => {
  it('расширение: оценка своими проверками и бой', async () => {
    const w = world('ext');
    const dir = project(w, 'tabs', {
      'package.json': '{"type":"module","name":"tabs","scripts":{"test":"vitest run"}}', '.gitignore': 'node_modules\n', 'README.md': '# Вкладки\n', 'vitest.config.ts': 'export default {};\n',
      'manifest.json': '{"manifest_version":3,"name":"Вкладки","version":"1.0.0"}',
      'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\n', 'src/sum.test.ts': "import { expect, it } from 'vitest';\nimport { sum } from './sum.ts';\nit('складывает', () => expect(sum(2, 3)).toBe(5));\n",
    });
    symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
    const bad = kitOf('ext').checks.find((c) => c.by === 'model' && !kitOf('app').get(c.id))!.id;
    plan(w, { answers: { '*': { verdict: 'да', why: 'Найдено в коде' }, [bad]: { verdict: 'нет', why: 'Так ещё не сделано' } }, attacks: [{ title: 'Сумма неверна', file: 'src/sum.ts', before: 'a + b', after: 'a - b', hidden: true }] });
    const r = await study(w, 'Расширение', 'Код «');
    await own(r, 'ext');
    expect((await hero(r)).quests.some((q) => q.checks.includes(bad))).toBe(true);
    await button(r, 'Испытания').click();
    await button(r, 'Испытать').click();
    await button(r, '7').click();
    await r.page.locator('.pr-check').filter({ hasText: 'Разрешаю запускать' }).locator('input').check();
    await button(r, 'Начать испытание').click();
    await text(r, 'Отбито 1 из 1').waitFor({ timeout: 90_000 });
    expect(g(dir, 'status', '--porcelain')).toBe('');
  });

  it('для себя: оценка короче, уровень о ней, переход выше спрашивает только недостающее', async () => {
    const w = world('stage');
    const dir = project(w, 'sum', { 'package.json': '{"type":"module","name":"sum","main":"src/sum.ts"}', 'README.md': '# Сумма\n', 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\n' });
    plan(w, { answers: { '*': { verdict: 'почти', why: 'Сказано не везде' } } });
    const r = await study(w, 'Библиотека', 'Код «', 'Для себя');
    /** На что отвечает оценка: остальное ждёт испытания и формы владельца. */
    const asked = (stage: 'me' | 'circle'): string[] => kitFor({ type: 'lib', stage, off: [] }).checks.filter((c) => c.by === 'model' && c.stat !== 'tst').map((c) => c.id);
    const [me, circle] = [asked('me'), asked('circle')];
    const one = await hero(r);
    expect(one.stage).toBe('me');
    expect(circle.filter((id) => one.answers[id])).toEqual(me);
    await r.page.locator('.pr-plate-level').filter({ hasText: 'для себя' }).waitFor();
    // О ступени выше сказано одной строкой, остальные выбирают в настройках.
    expect(await r.page.locator('.pr-gate').innerText()).toContain('Спокойно пользоваться пока рано');
    expect(await r.page.locator('.pr-card').innerText()).not.toMatch(/Для всех|отда(ть|вать)/i);
    await button(r, 'Настроить героя').click();
    await r.page.getByRole('group', { name: 'Для кого' }).getByRole('button', { name: 'Для своих' }).click();
    await text(r, /Уровень (сменится: \d+ → \d+|останется прежним: \d+)\./).waitFor();
    expect((await hero(r)).stage).toBe('me');
    await button(r, 'Сменить').click();
    await r.page.locator('.pr-plate-level').filter({ hasText: 'для своих' }).waitFor();
    await r.page.locator('.pr-back').click();
    await button(r, 'Характеристики').click();
    await button(r, 'Доспросить').click();
    await text(r, 'Спросим только о том').waitFor();
    await button(r, 'Начать оценку').click();
    await text(r, 'Следующее задание').waitFor({ timeout: 90_000 });
    const two = await hero(r);
    expect(circle.filter((id) => !two.answers[id])).toEqual([]);
    for (const id of me) expect(two.answers[id]).toEqual(one.answers[id]);
    expect(g(dir, 'status', '--porcelain')).toBe('');
  });
});

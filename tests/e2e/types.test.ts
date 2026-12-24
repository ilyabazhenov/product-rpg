import { symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { kitFor, kitOf } from '../../src/core/checks.ts';
import type { HeroType } from '../../src/core/types.ts';
import { g, pptx } from '../helpers.ts';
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
    const dir = project(w, 'talk', { 'talk.pptx': pptx([{ title: 'Просим 3 млн', text: ['Выручка выросла вдвое'] }]) });
    plan(w, { file: 'talk.pptx.md', quote: 'Выручка выросла вдвое', answers: { '*': { verdict: 'почти', why: 'Сказано не везде' } } });
    const r = await study(w, 'Презентация', 'Слайды и документы «', 'Для себя');
    const me = kitFor({ type: 'deck', stage: 'me' });
    const one = await hero(r);
    expect([one.stage, Object.keys(one.answers).sort()]).toEqual(['me', me.checks.map((c) => c.id).sort()]);
    await r.page.locator('.pr-plate-level').filter({ hasText: 'для себя' }).waitFor();
    // О ступени выше сказано одной строкой, остальные выбирают в настройках.
    expect(await r.page.locator('.pr-gate').innerText()).toContain('Полагаться на это пока рано');
    expect(await r.page.locator('.pr-card').innerText()).not.toMatch(/Для всех|отда(ть|вать)/i);
    await button(r, 'Настроить героя').click();
    await r.page.getByRole('group', { name: 'Для кого' }).getByRole('button', { name: 'Для своих' }).click();
    await text(r, /Уровень (сменится: \d+ → \d+|останется прежним: \d+)\./).waitFor();
    expect((await hero(r)).stage).toBe('me');
    await button(r, 'Сменить').click();
    await r.page.locator('.pr-plate-level').filter({ hasText: 'для своих' }).waitFor();
    await r.page.locator('.pr-back').click();
    await button(r, 'Характеристики').click();
    await button(r, 'Оценить').click();
    await text(r, 'Спросим только о том').waitFor();
    await button(r, 'Начать оценку').click();
    await text(r, 'Следующее задание').waitFor({ timeout: 90_000 });
    const two = await hero(r);
    expect(Object.keys(two.answers).length).toBe(kitFor({ type: 'deck', stage: 'circle' }).checks.length);
    for (const c of me.checks) expect(two.answers[c.id]).toEqual(one.answers[c.id]);
    expect(g(dir, 'status', '--porcelain')).toBe('');
  });

  it('презентация: шесть характеристик, место — слайд, без испытаний и формы', async () => {
    const w = world('deck');
    const dir = project(w, 'talk', { 'talk.pptx': pptx([{ title: 'Просим 3 млн', text: ['Выручка выросла вдвое'], notes: 'Кому: совет' }]) });
    plan(w, { file: 'talk.pptx.md', quote: 'Выручка выросла вдвое', answers: { '*': { verdict: 'да', why: 'Сказано на первом слайде' }, И61: { verdict: 'почти', why: 'Один слайд длинный' } } });
    const r = await study(w, 'Презентация', 'Слайды и документы «');
    await own(r, 'deck');
    const tabs = await r.page.locator('.pr-tabs nav button').allInnerTexts();
    expect(tabs.join()).not.toContain('Испытания');
    await button(r, /^Достоверность/).click();
    await r.page.locator('.pr-answer').first().click();
    await text(r, 'talk.pptx, слайд 1').waitFor();
    await button(r, 'Показать место').click();
    await r.page.locator('.pr-code .is-hit').filter({ hasText: 'Выручка выросла вдвое' }).waitFor();
    await r.page.locator('.pr-back').click();
    await button(r, /^Польза/).click();
    await r.page.locator('.pr-answer').first().waitFor();
    expect(await r.page.locator('.pr-known').count()).toBe(0);
    expect(g(dir, 'status', '--porcelain')).toBe('');
  });
});

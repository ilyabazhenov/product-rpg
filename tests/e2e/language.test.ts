import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero, Settings } from '../../src/contract/state.ts';
import { failed, hero, launch, plan, project, sample, seed, world, type Running, type World } from './world.ts';

let open: Running | null = null;
let locked: string | null = null;
afterEach(async (t) => {
  if (locked) chmodSync(locked, 0o700);
  locked = null;
  if (open && t.task.result?.state === 'fail') await failed(open, t.task.name);
  await open?.close().catch(() => undefined); open = null;
});
const saved = (w: World): Settings => JSON.parse(readFileSync(join(w.data, 'settings.json'), 'utf8')) as Settings;
const menus = (r: Running): Promise<string[]> => r.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((x) => x.label));
const files = { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\n' };
const CYRILLIC = /[а-яё]/i;

describe('язык программы', () => {
  it('первый вход: язык Mac отмечен, другой меняет окно и меню, а выбор сети не теряется', async () => {
    const w = world('lang-first'); plan(w, {});
    open = await launch(w, { env: { PRPG_LANG: 'de-DE' } });
    const { page } = open;
    await page.getByRole('button', { name: 'English', pressed: true }).waitFor();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
    expect(await menus(open)).toEqual(['ProductRPG', 'File', 'Edit', 'View', 'Window', 'Help']);
    const net = page.getByRole('checkbox').first();
    await net.setChecked(false);
    await page.getByRole('button', { name: 'Русский' }).click();
    await page.getByRole('button', { name: 'Русский', pressed: true }).waitFor();
    expect(await page.getByRole('checkbox').first().isChecked()).toBe(false);
    expect(await menus(open)).toContain('Справка');
    expect(saved(w)).toMatchObject({ language: 'ru', welcomed: false, net: false });
  });

  it('в настройках: сценарии, окно и меню переходят на английский, раздел и герой на месте, старые ответы целы', async () => {
    const w = world('lang-switch'); plan(w, {});
    const answers = sample('c');
    seed(w, [hero('one', { name: 'Notes', answers, assessedAt: new Date().toISOString(), readers: ['claude'], sources: [{ id: 's1', kind: 'folder', path: project(w, 'notes', files), remote: null }] })]);
    open = await launch(w, { env: { PRPG_LANG: 'en-US' } });
    const { page } = open;
    await page.locator('.pr-armory').waitFor();
    // Кто пользовался программой раньше, остаётся на русском и на английском Mac.
    expect(await menus(open)).toContain('Справка');
    const level = await page.evaluate(async () => (await window.prpg.call('state')).heroes[0]!.level.level);
    await page.keyboard.press('Meta+,');
    await page.getByRole('button', { name: /Язык · Language/ }).click();
    await page.getByRole('radio', { name: 'English' }).click();
    await page.getByRole('heading', { name: 'Language' }).waitFor();
    await expect.poll(() => page.getByRole('radio', { name: 'English' }).isChecked()).toBe(true);
    expect(await menus(open)).toEqual(['ProductRPG', 'File', 'Edit', 'View', 'Window', 'Help']);
    expect((await page.locator('.pr-set').innerText()).replace(/Язык|Русский/g, '')).not.toMatch(CYRILLIC);
    const now = await page.evaluate(async () => (await window.prpg.call('state')));
    expect(now.settings.language).toBe('en');
    expect(now.heroes[0]!.level.level).toBe(level);
    // Сценарии отвечают на английском: ошибка приходит от них.
    expect(await page.evaluate(() => window.prpg.call('inspectFolder', '/no/such/folder').then(() => '', (e: Error) => e.message))).not.toMatch(CYRILLIC);
    const file = JSON.parse(readFileSync(join(w.data, 'heroes/hero-one.json'), 'utf8')) as Hero;
    const model = Object.values(answers).filter((a) => a.judge.by === 'model');
    for (const a of model) expect(file.answers[a.id]).toMatchObject({ why: a.why, at: a.at, verdict: a.verdict });
  });

  it('последнее не записалось — язык прежний, причина видна, изменения не пропали', async () => {
    const w = world('lang-unsaved'); plan(w, {}); seed(w, [hero('one', { name: 'Первый' })]);
    open = await launch(w);
    const { page } = open;
    await page.locator('.pr-armory').waitFor();
    locked = join(w.data, 'heroes');
    chmodSync(locked, 0o500);
    await page.evaluate(() => window.prpg.call('updateHero', 'hero-one', { name: 'Переименован' }));
    await page.getByRole('alert').filter({ hasText: 'Последние изменения не записались' }).waitFor();
    await page.keyboard.press('Meta+,');
    await page.getByRole('button', { name: /Язык · Language/ }).click();
    await page.getByRole('radio', { name: 'English' }).click();
    await page.getByText('поэтому язык менять рано').waitFor();
    expect(await menus(open)).toContain('Справка');
    expect(saved(w).language ?? 'ru').toBe('ru');
    chmodSync(locked, 0o700);
    expect(await page.evaluate(async () => (await window.prpg.call('state')).heroes[0]!.name)).toBe('Переименован');
  });

  it('идёт проверка — выбор закрыт и сказано почему, а прямая просьба получает отказ', async () => {
    const w = world('lang-busy'); plan(w, {});
    writeFileSync(join(w.bin, 'hold'), '');
    seed(w, [hero('one', { name: 'Notes', readers: ['claude'], sources: [{ id: 's1', kind: 'folder', path: project(w, 'notes', files), remote: null }] })]);
    open = await launch(w);
    const { page } = open;
    await page.locator('.pr-armory').waitFor();
    await page.evaluate(() => window.prpg.call('assess', 'hero-one', ['sec'], { runner: 'claude', model: 'opus', effort: 'low' }, true));
    await page.keyboard.press('Meta+,');
    await page.getByRole('button', { name: /Язык · Language/ }).click();
    await page.getByText('Сейчас проверяем «Notes»').waitFor();
    expect(await page.getByRole('radio', { name: 'English' }).isDisabled()).toBe(true);
    expect(await page.evaluate(() => window.prpg.language('en'))).toContain('Идёт проверка');
    expect(await page.evaluate(() => window.prpg.language('xx' as 'en'))).toBe('Такого языка нет');
    expect(await page.evaluate(async () => (await window.prpg.call('state')).jobs.length)).toBe(1);
    expect(existsSync(join(w.data, 'heroes/hero-one.json'))).toBe(true);
  });
});

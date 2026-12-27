import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { Hero, Quest } from '../../src/contract/state.ts';
import { kitOf } from '../../src/core/checks.ts';
import type { Answer } from '../../src/core/types.ts';
import { g, put } from '../helpers.ts';
import { failed, hero, launch, plan, project, sample, seed, world, type Running, type World } from './world.ts';

/** Общая проверка в настоящем окне: от кнопки до итога, с остановкой и закрытием посередине. */
const KIT = kitOf('app');
/** Один вопрос на проверку. Первая — на свою букву: `hold` держит остальные отдельно от неё. */
const ONE = KIT.checks.filter((c) => c.by === 'model' && !c.hunt && c.accepts?.join() === 'quote' && !c.release).map((c) => c.id);
const IDS = [ONE[0]!, ...ONE.filter((x) => x[0] !== ONE[0]![0])].slice(0, 4);
const title = (n: number): string => KIT.get(IDS[n]!)!.todo;
let open: Running | null = null;
afterEach(async (t) => { if (open && t.task.result?.state === 'fail') await failed(open, t.task.name); await open?.close().catch(() => undefined); open = null; });
const button = (r: Running, name: string | RegExp) => r.page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) }).first();
const text = (r: Running, t: string | RegExp) => r.page.getByText(t).first();
const saved = (w: World): Hero => JSON.parse(readFileSync(join(w.data, 'heroes/hero-demo.json'), 'utf8')) as Hero;

function ready(name: string, n: number, readers: Hero['readers'] = []): { w: World; dir: string } {
  const w = world(name);
  plan(w, {});
  const dir = project(w, 'demo', { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\n' });
  const at = new Date(Date.now() - 600_000).toISOString();
  const base = sample('c');
  const answers = { ...base, ...Object.fromEntries(IDS.map((id): [string, Answer] => [id, { ...Object.values(base)[0]!, id, checkVersion: KIT.get(id)!.version, verdict: 'no', why: 'Не нашли', evidence: [] }])) };
  const tasks = IDS.slice(0, n).map((id): Quest => ({ id: `q-${id}`, plan: { key: id, checks: [id], title: KIT.get(id)!.todo, why: '', wound: false, gains: [] }, text: 'Текст', state: 'sent', openedAt: at, begunAt: at, base: { [dir]: { head: g(dir, 'rev-parse', 'HEAD').trim(), print: '' } } }));
  seed(w, [hero('demo', { name: 'Демо', sources: [{ id: 's', kind: 'folder', path: dir, remote: null }], answers, assessedAt: at, readers, tasks })]);
  put(dir, { 'src/new.ts': 'export const x = 1;\n' });
  return { w, dir };
}
async function start(w: World): Promise<Running> {
  const r = open = await launch(w);
  await text(r, 'Демо').click();
  await button(r, /^Задания/).click();
  return r;
}

it('согласие, запуск, очередь, снять одно, итог; код после нажатия можно вернуть', async () => {
  const { w, dir } = ready('batch', 4);
  writeFileSync(join(w.bin, 'hold'), '');
  const r = await start(w);
  await button(r, 'Проверить все').click();
  const go = button(r, 'Проверить 4 задания');
  await go.waitFor();
  expect(await go.isDisabled()).toBe(true);
  await r.page.getByLabel(/^Код «Демо»/).check();
  await r.page.getByLabel(title(3), { exact: true }).uncheck();
  await button(r, 'Проверить 3 задания').click();
  await text(r, 'Задание 1 из 3').waitFor();
  await text(r, 'Следующее в очереди').waitFor();
  g(dir, 'clean', '-fdq');
  expect(await r.page.getByRole('button', { name: 'Проверить все' }).count()).toBe(0);
  await r.page.locator('.pr-quests button').filter({ hasText: title(1) }).click();
  await text(r, /Код снят в \d\d:\d\d/).waitFor();
  await button(r, 'Снять из очереди').click();
  await text(r, 'Вы сняли работу из очереди').waitFor();
  await r.page.locator('.pr-back').click();
  await text(r, 'Задание 1 из 2').waitFor();
  rmSync(join(w.bin, 'hold'));
  await expect.poll(() => saved(w).tasks.filter((q) => q.state === 'done').length, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(() => saved(w).runs.filter((x) => x.reason === 'recheck' && x.stats.length > 0).length, { timeout: 30_000 }).toBe(2);
  await r.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await text(r, 'Проверено 2: засчитано 2').waitFor();
  await expect.poll(() => saved(w).batch).toBeUndefined();
});

it('«Остановить все» возвращает задания; закрыли программу — «Продолжить» доделывает оставшиеся', async () => {
  const { w } = ready('batch-cut', 3, ['claude']);
  writeFileSync(join(w.bin, 'hold'), '');
  let r = await start(w);
  await button(r, 'Проверить все').click();
  await button(r, 'Проверить 3 задания').click();
  await text(r, 'Задание 1 из 3').waitFor();
  await button(r, 'Остановить все').click();
  await button(r, 'Проверить все').waitFor();
  expect((await r.page.evaluate(() => window.prpg.call('state'))).heroes[0]!.tasks.map((q) => q.state)).toEqual(['sent', 'sent', 'sent']);

  // Первое задание проходит, второе держим и закрываем программу на нём.
  writeFileSync(join(w.bin, 'hold'), IDS.slice(1).map((x) => x[0]).join(''));
  await button(r, 'Проверить все').click();
  await button(r, 'Проверить 3 задания').click();
  await text(r, 'Задание 2 из 3').waitFor();
  await r.close();
  rmSync(join(w.bin, 'hold'));
  r = await start(w);
  await text(r, 'Проверено 1 из 3, осталось 2.').waitFor();
  expect((await r.page.evaluate(() => window.prpg.call('state'))).jobs).toEqual([]);
  await button(r, 'Продолжить').click();
  await expect.poll(() => saved(w).batch?.accepted ?? 3, { timeout: 30_000 }).toBe(3);
  await r.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await text(r, 'Проверено 3: засчитано 3').waitFor();
});

it('работа в двух местах: выбранное отмечается сразу, проверяется именно оно', async () => {
  const { w, dir } = ready('batch-places', 2, ['claude']);
  g(dir, 'worktree', 'add', '-q', '-b', 'fix', join(w.projects, 'demo-fix'));
  const other = join(w.projects, 'demo-fix');
  put(other, { 'src/other.ts': 'export const y = 1;\n' });
  writeFileSync(join(w.bin, 'hold'), '');
  const r = await start(w);
  await button(r, 'Проверить все').click();
  const places = r.page.getByRole('radiogroup').getByRole('radio');
  await places.first().waitFor();
  await button(r, 'Проверить 2 задания').waitFor();
  const was = await places.evaluateAll((l) => l.findIndex((x) => (x as HTMLInputElement).checked));
  const label = r.page.locator('.pr-runner').nth(1 - was);
  const path = await label.locator('small').getAttribute('title');
  // `check` ждёт отметку сразу после нажатия.
  await places.nth(1 - was).check();
  await button(r, 'Проверить 2 задания').click();
  await text(r, 'Задание 1 из 2').waitFor();
  expect(saved(w).batch!.work.endsWith(path!.replace(/^~/, ''))).toBe(true);
  await button(r, 'Остановить все').click();
});

it('изменения видны у одного задания — общей кнопки нет', async () => {
  const { w } = ready('batch-one', 1);
  const r = await start(w);
  await text(r, 'Вижу изменения: demo').waitFor();
  expect(await r.page.getByRole('button', { name: 'Проверить все' }).count()).toBe(0);
});

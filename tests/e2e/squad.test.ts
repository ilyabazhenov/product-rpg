import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero } from '../../src/contract/state.ts';
import { failed, hero, launch, sample, seed, world, type Running } from './world.ts';

let open: Running | null = null;
afterEach(async (t) => {
  if (open && t.task.result?.state === 'fail') await failed(open, t.task.name);
  await open?.close().catch(() => undefined); open = null;
});
const squad = (n: number): Hero[] => Array.from({ length: n }, (_, i) => hero(`squad${i}`, { name: `Продукт номер ${i + 1}`, answers: sample((['c', 'a', 'd', 'b'] as const)[i % 4]!), assessedAt: new Date().toISOString() }));
const size = (r: Running, width: number, height: number): Promise<void> => r.app.evaluate(({ BrowserWindow }, v) => BrowserWindow.getAllWindows()[0]!.setContentSize(v[0]!, v[1]!), [width, height]);
/** Сколько героев видно целиком и ничего ли не ушло за край. */
const seen = (r: Running) => r.page.evaluate(() => {
  const stage = document.querySelector('.pr-stage')!;
  const edge = stage.getBoundingClientRect().right;
  const all = [...document.querySelectorAll('.pr-hero-col')].map((x) => x.getBoundingClientRect());
  return { as: /is-(row|grid)/.exec(stage.className)![1], whole: all.filter((b) => b.right <= edge + 1).length, of: all.length, wide: stage.scrollWidth > stage.clientWidth };
});

describe('отряд в Оружейной', () => {
  it('шесть героев видны целиком в любом окне', async () => {
    const w = world('squad6'); seed(w, squad(6));
    const r = open = await launch(w, { width: 973, height: 714 });
    await r.page.locator('.pr-hero-col').first().waitFor();
    for (const [width, height, as] of [[973, 714, 'row'], [900, 600, 'grid'], [1440, 900, 'row']] as const) {
      await size(r, width, height);
      await expect.poll(() => seen(r)).toEqual({ as, whole: 6, of: 6, wide: false });
    }
  });

  it('больше двух рядов — остальных показывает кнопка, и после героя сетка такая же; ⇧⌘H ведёт в Оружейную', async () => {
    const w = world('squad14'); seed(w, squad(14));
    const r = open = await launch(w, { width: 900, height: 600 });
    const more = r.page.locator('.pr-stage-more');
    await more.waitFor();
    expect(await seen(r)).toEqual({ as: 'grid', whole: 6, of: 6, wide: false });
    expect(await more.innerText()).toBe('Показать всех: 14');
    await more.click();
    expect(await seen(r)).toMatchObject({ whole: 14, of: 14 });
    await r.page.locator('.pr-hero-col').last().click();
    await r.page.locator('.pr-tabs').waitFor();
    await r.page.keyboard.press('Meta+Shift+H');
    await more.waitFor();
    expect([await more.getAttribute('aria-expanded'), (await seen(r)).of]).toEqual(['true', 14]);
    // Дело одно, а сколько их всего, сказано рядом, и нажатие ведёт к списку, а не к самому делу.
    const all = r.page.locator('.pr-line-all').first();
    expect(await all.innerText()).toMatch(/^Все задания: \d+(, критичных \d+)?$/);
    await all.click();
    await r.page.locator('.pr-tabs nav [aria-current=page]').filter({ hasText: 'Задания' }).waitFor();
  });

  it('окно открывается там и в том размере, как его оставили, и после выхода из программы', async () => {
    const w = world('place'); seed(w, squad(2));
    let r = open = await launch(w);
    const file = join(w.data, 'window.json');
    await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1010, 690));
    await expect.poll(() => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { width: number }).width : 0)).toBe(1010);
    const next = r.app.waitForEvent('window');
    await r.app.evaluate(({ BrowserWindow, app }) => { BrowserWindow.getAllWindows()[0]!.close(); setTimeout(() => app.emit('activate'), 300); });
    r.page = await next;
    expect(await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize())).toEqual([1010, 690]);
    // Сдвинули и сразу закрыли: последнее место не теряется.
    await r.app.evaluate(({ BrowserWindow }) => { const x = BrowserWindow.getAllWindows()[0]!; x.setPosition(133, 97); x.close(); });
    await expect.poll(() => (JSON.parse(readFileSync(file, 'utf8')) as { x: number }).x).toBe(133);
    await r.close();
    // Размер после запуска ставит сам помощник, поэтому сверяем место.
    r = open = await launch(w);
    expect(await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getPosition()[0])).toBe(133);
  });
});

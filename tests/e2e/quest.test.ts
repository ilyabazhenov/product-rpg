import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hero, Quest } from '../../src/contract/state.ts';
import { kitOf } from '../../src/core/checks.ts';
import { graded } from '../../src/core/rank.ts';
import type { Answer, Cost, Flaw } from '../../src/core/types.ts';
import { failed, hero, launch, plan, project, sample, seed, world, type Running, type World } from './world.ts';

const KIT = kitOf('app');
const TEXT = 'Текст для Claude Code';
const ROWS = Array.from({ length: 6 }, (_, i) => `step${i + 1}();`);
let open: Running | null = null;
afterEach(async (t) => { if (open && t.task.result?.state === 'fail') await failed(open, t.task.name); await open?.close().catch(() => undefined); open = null; });
const button = (r: Running, name: string | RegExp) => r.page.getByRole('button', { name }).first();
const saved = (w: World): Hero => JSON.parse(readFileSync(join(w.data, 'heroes/hero-demo.json'), 'utf8')) as Hero;

const base = sample('c');
const flaw = (n: number, what: string, cost: Cost): Flaw => graded({ what, harm: false, file: 'src/a.ts', line: n, quote: ROWS[n - 1]!, near: { rows: [ROWS[n - 1]!], up: ROWS[n - 2] ?? null, down: ROWS[n] ?? null }, grade: { way: 'work', cost, story: `История: ${what}`, v: 1 }, ...(cost === 'loss' ? { recheck: { harm: true, why: 'Копии нет.' } } : {}) });
/** Обе критичные: иначе в задание, которое программа собирает сама, вторая не войдёт. */
const [lost, gone, small] = [flaw(3, 'Очередь живёт только в памяти', 'loss'), flaw(4, 'Черновик пропадает', 'loss'), flaw(6, 'Кнопка переносится', 'cosmetic')] as const;
const answer = (id: string, flaws: Flaw[], more: Partial<Answer> = {}): Answer => ({
  ...base['Б11']!, id, checkVersion: KIT.get(id)!.version, verdict: 'no', why: `Нашлись исключения: ${flaws.map((f) => f.what).join('; ')}.`,
  evidence: flaws.map((f) => ({ kind: 'quote', file: f.file, line: f.line!, quote: f.quote, status: 'verified', note: f.what })), probe: { outcome: 'found', was: 'yes', places: [], flaws, minor: [small] }, ...more,
});
/** Герой с заданием на одну проверку, экран задания открыт. */
async function quest(name: string, own: Answer, more: Partial<Hero> = {}): Promise<{ r: Running; w: World; dir: string }> {
  const w = world(`quest-${name}`);
  plan(w, {});
  const dir = project(w, 'demo', { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = 1;\n', 'src/a.ts': ROWS.join('\n') });
  seed(w, [hero('demo', { name: 'Демо', sources: [{ id: 's', kind: 'folder', path: dir, remote: null }], answers: { ...base, [own.id]: own }, assessedAt: new Date().toISOString(), readers: ['claude'], ...more })]);
  const r = open = await launch(w);
  await r.page.getByText('Демо').first().click();
  await button(r, /^Задания/).click();
  await r.page.evaluate(() => { for (const d of document.querySelectorAll('main details')) (d as HTMLDetailsElement).open = true; });
  await r.page.locator('.pr-quests button').filter({ hasText: KIT.get(own.id)!.todo }).first().click();
  await r.page.locator('.pr-foot').waitFor();
  return { r, w, dir };
}
const flaws = (r: Running) => r.page.locator('.pr-flaw');
const opened = (r: Running) => flaws(r).evaluateAll((all) => all.map((e) => e.getAttribute('aria-expanded')));

describe('экран задания', () => {
  it('первым — самое важное, раскрыто; мелочи и текст для агента свёрнуты', async () => {
    const { r } = await quest('first', answer('Н6', [lost, gone], { uncommitted: true }));
    expect(await opened(r)).toEqual(['true', 'false']);
    expect(await flaws(r).first().innerText()).toContain('Очередь живёт только в памяти');
    await r.page.locator('.pr-flaw-story').getByText('История: Очередь живёт только в памяти').waitFor();
    await button(r, 'Так задумано').waitFor();
    await r.page.getByText('Исправить: 2').waitFor();
    await r.page.getByText('Нашли в незакоммиченном коде.').waitFor();
    // Название проверки повторило бы заголовок.
    expect(await r.page.locator('main').getByText(KIT.get('Н6')!.title, { exact: true }).count()).toBe(0);
    const field = r.page.getByLabel(TEXT);
    expect(await field.isVisible()).toBe(false);
    expect(await r.page.getByText('Кнопка переносится', { exact: true }).isVisible()).toBe(false);
    await r.page.getByText('Можно не трогать: 1').click();
    await r.page.getByText('Кнопка переносится', { exact: true }).waitFor();
  });

  it('правка в тексте переживает сворачивание и закрытие программы, о ней сказано', async () => {
    const { r, w } = await quest('edit', answer('Н6', [lost]));
    const fold = r.page.locator('summary').filter({ hasText: TEXT });
    expect(await fold.innerText()).toContain('можно поправить');
    // Раскрывается и с клавиатуры.
    await fold.focus();
    await r.page.keyboard.press('Enter');
    await r.page.getByLabel(TEXT).fill('Мой текст');
    await fold.click();
    await r.page.getByLabel(TEXT).waitFor({ state: 'hidden' });
    expect(await fold.innerText()).toContain('вы поправили');
    await r.close();
    open = null;
    expect(saved(w).tasks[0]!.text).toBe('Мой текст');
  });

  /** Правленые строки программа не трогает: там о снятом месте говорит пометка. */
  it.each([['в тексте его больше нет', false], ['список правили — сказано, что место в нём осталось', true]] as const)('место приняли — следующее раскрыто, %s', async (_, own) => {
    const { r } = await quest(`accept-${own}`, answer('Н6', [lost, gone]));
    const field = r.page.getByLabel(TEXT);
    if (own) { const t = await field.inputValue(); await r.page.locator('summary').filter({ hasText: TEXT }).click(); await field.fill(t.replace('Черновик пропадает', 'Черновик пропадает совсем')); }
    await button(r, 'Так задумано').click();
    await r.page.locator('.pr-dispute input, .pr-dispute textarea').last().fill('Очередь живёт до закрытия, это описано');
    await r.page.locator('.pr-dispute button[type=submit]').click();
    await expect.poll(() => opened(r)).toEqual(['true']);
    expect(await flaws(r).first().innerText()).toContain('Черновик пропадает');
    const note = r.page.getByText('в нём остались места, которых выше уже нет');
    if (own) { await field.waitFor(); await note.waitFor(); return; }
    await expect.poll(() => field.inputValue()).not.toContain('Очередь живёт только в памяти');
    expect(await field.inputValue()).toContain('Черновик пропадает');
    expect([await note.count(), await field.isVisible()]).toEqual([0, false]);
  });

  it('дописали текст и сразу приняли место — слова целы, место из текста ушло и не вернулось', async () => {
    const { r } = await quest('accept-typing', answer('Н6', [lost, gone]));
    const field = r.page.getByLabel(TEXT);
    await r.page.locator('summary').filter({ hasText: TEXT }).click();
    await button(r, 'Так задумано').click();
    await r.page.locator('.pr-dispute input, .pr-dispute textarea').last().fill('Очередь живёт до закрытия, это описано');
    await field.fill(`${await field.inputValue()}\n\nПиши коротко.`);
    // Уход из поля сохраняет набранное, и следом сразу идёт решение.
    await r.page.locator('.pr-dispute button[type=submit]').click();
    await expect.poll(() => field.inputValue()).not.toContain('Очередь живёт только в памяти');
    await r.page.waitForTimeout(1200);
    const text = await field.inputValue();
    expect(text).not.toContain('Очередь живёт только в памяти');
    expect(text).toContain('Черновик пропадает');
    expect(text).toMatch(/Пиши коротко\.$/);
  });

  it('начатая причина не пропадает, когда задание взяли в работу', async () => {
    const { r } = await quest('reason', answer('Н6', [lost, gone]));
    await button(r, 'Так задумано').click();
    const why = r.page.locator('.pr-dispute input, .pr-dispute textarea').last();
    await why.fill('Так и задумано, потому что');
    await button(r, 'Скопировать задание').click();
    await r.page.getByText('Изменений пока не видно').waitFor();
    expect(await why.inputValue()).toBe('Так и задумано, потому что');
  });

  it('задание делает агент и сдаст сам — экран открывается, к кнопке проверки не зовём', async () => {
    const check = KIT.get('Н6')!;
    const task: Quest = { id: 'q-agent', plan: { key: 'Н6', checks: ['Н6'], title: check.todo, why: '', wound: true, gains: [] }, text: 'Текст', state: 'sent', openedAt: new Date().toISOString(), base: {}, places: { Н6: [lost] }, agent: { name: 'Claude Code', runs: 0 } };
    const { r } = await quest('agent', answer('Н6', [lost]), { tasks: [task] });
    await r.page.getByText('Делает агент: Claude Code').waitFor();
    const note = r.page.getByText('вернитесь и нажмите «Проверить работу»');
    await note.waitFor();
    await r.page.evaluate(() => window.prpg.call('saveSettings', { agents: true, agentsSubmit: true }));
    await note.waitFor({ state: 'detached' });
  });

  it('мест в ответе нет — текст раскрыт сразу, проверка названа', async () => {
    const { r } = await quest('bare', { ...base['Б11']!, id: 'Н6', checkVersion: KIT.get('Н6')!.version, verdict: 'no', why: 'Сохранения нет совсем.', evidence: [] });
    await r.page.getByLabel(TEXT).waitFor();
    await r.page.getByText('Сохранения нет совсем.').first().waitFor();
    await r.page.locator('.pr-fixes').getByText(KIT.get('Н6')!.title).waitFor();
  });

  it('возражение агента — первым и раскрыто, хотя в списке оно не первое', async () => {
    const { r } = await quest('objection', answer('Н6', [lost, gone]), { objections: [{ check: 'Н6', version: KIT.get('Н6')!.version, flaw: gone, kind: 'meant', why: 'Черновик хранит система', agent: 'Claude Code', at: new Date().toISOString() }] } as Partial<Hero>);
    expect(await flaws(r).first().innerText()).toContain('Черновик пропадает');
    expect(await opened(r)).toEqual(['true', 'false']);
    await r.page.getByText('Черновик хранит система').waitFor();
  });

  it('в работе находки свёрнуты; не засчитали — первая снова раскрыта, и можно не согласиться', async () => {
    const { r, w, dir } = await quest('failed', answer('Н6', [lost, gone]));
    await button(r, 'Скопировать задание').click();
    await r.page.getByText('Изменений пока не видно').waitFor();
    expect(await opened(r)).toEqual(['false', 'false']);
    // В узком окне кнопке «Убрать задание» слов не хватает места: иначе она выталкивает настройку героя за край.
    await r.page.setViewportSize({ width: 900, height: 600 });
    await expect.poll(() => r.page.locator('.pr-tabs').evaluate((bar) => Math.max(...[...bar.querySelectorAll('button')].map((b) => b.getBoundingClientRect().right)) <= window.innerWidth)).toBe(true);
    await button(r, 'Убрать задание').waitFor();
    writeFileSync(join(dir, 'src/a.ts'), `${ROWS.join('\n')}\nmore();`);
    plan(w, { answers: { '*': { verdict: 'да', why: 'Найдено в коде' } }, hunt: { Н6: { outcome: 'нашёл', flaws: [lost, gone].map((f) => ({ what: f.what, harm: 'не опасно', file: f.file, line: f.line, quote: f.quote })) } } });
    await button(r, 'Проверить работу').click();
    await r.page.getByText('Пока не засчитано').waitFor({ timeout: 60_000 });
    await expect.poll(async () => (await opened(r))[0]).toBe('true');
    await button(r, 'Не согласен').click();
    await r.page.locator('.pr-dispute').waitFor();
  });
});

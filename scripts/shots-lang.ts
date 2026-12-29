/** Главные экраны на английском, данные тоже английские: русское слово на снимке — непереведённое. npx vite-node scripts/shots-lang.ts <папка> [light|dark] [ширина] [высота] */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hero } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Answer, Flaw } from '../src/core/types.ts';
import { hero, launch, plan, project, sample, seed, world } from '../tests/e2e/world.ts';

const KIT = kitOf('app');
const [dir = '.e2e/lang', scheme = 'light', width = '1280', height = '820'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const w = world(`shots-lang-${scheme}-${width}`);
const day = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
const files = { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\nexport const open = (path: string): string => path;\n' };
const by = { runner: 'claude' as const, model: 'opus', effort: 'medium' };
const inEnglish = (answers: Record<string, Answer>): Record<string, Answer> => Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, { ...a, lang: 'en', why: a.verdict === 'yes' ? 'Done: found in the code and in the git history.' : a.verdict === 'unknown' ? 'No record of a live check was found.' : 'Not done yet: the code has no trace of it.' }]));
const spot = (what: string, harm: boolean, line = 2): Flaw => ({ what, harm, file: 'src/sum.ts', line, quote: line === 2 ? 'export const open' : 'export const sum', near: { rows: ['export const open'], up: 'export const sum', down: null } });
const answers = inEnglish(sample('c'));
const flaws = [spot('A shared recording opens by its number, and the server never checks whose number it is, so anyone who changes a digit sees someone else’s recording.', true), spot('The catalog address is not named to the user', false, 1)];
answers['Б11'] = { ...answers['Б11']!, verdict: 'no', why: `Exceptions found: ${flaws.map((f) => f.what.replace(/\.$/, '')).join('; ')}.`, probe: { outcome: 'found', was: 'yes', places: ['src/sum.ts: opening by path'], flaws }, evidence: flaws.map((f) => ({ kind: 'quote', file: f.file, line: f.line!, quote: f.quote, status: 'verified', note: f.what })) };
const make = (id: string, more: Partial<Hero>): Hero => hero(id, { answers, assessedAt: day(0), readers: ['claude'], sources: [{ id: `src-${id}`, kind: 'folder', path: project(w, id, files), remote: null }], testCommand: 'npm test',
  runs: [{ id: 'r1', reason: 'assess', at: day(0), ms: 28 * 60_000, by, stats: [...KIT.assessed], asked: KIT.assessed.length, input: 1, output: 1, usd: null }], createdAt: day(14), ...more });
const attacks = ['The discount is added, not subtracted', 'An empty list counts as an error', 'Someone else’s note opens by its number'].map((title, i) => ({ id: `t1-${i + 1}`, title, file: `src/part${i}.ts`, before: 'a', after: 'b', outcome: i === 1 ? 'missed' as const : 'blocked' as const, by: i === 1 ? null : 'checks the due date' }));
seed(w, [
  make('recorder', { name: 'Voice Notes', about: 'Records and transcribes voice notes', trials: [{ id: 't1', at: day(1), bet: 2, command: 'npm test', attacks, tests: 1840, flaky: [], broken: [], ms: 1_900_000, oneRunMs: 61_000, by, spares: [] }],
    path: [{ at: day(12), from: null, to: 18, note: 'Оценка', title: '', of: 60, items: [] }, { at: day(3), from: 18, to: 24, note: 'Задание', title: 'Show progress and let people cancel long operations', of: 60, items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code', own: true }] }],
    changes: [{ at: day(12), stat: 'ui', from: null, to: 1, note: 'Оценка', run: 'r-0' }, { at: day(3), stat: 'ui', from: 1, to: 3, note: 'Задание', code: 'touched', items: [{ check: 'И8', from: 'no', to: 'yes', cause: 'code' }] }, { at: day(2), stat: 'arc', from: 7, to: 6, note: 'Новые условия', code: 'same', items: [{ check: 'А1', from: 'yes', to: 'unknown', cause: 'rules' }] }] }),
  make('planner', { name: 'Planner', beast: 'fox', hue: 'blue', answers: sample('a'), usage: { own: false, free: false, weeks: null, active: 23, paid: 2, started: 14, returned: 6, at: day(1).slice(0, 10), from: 'Store and server log' } }),
  hero('tickets', { name: 'Tickets', beast: 'bear', hue: 'orange', sources: [{ id: 'src-tickets', kind: 'folder', path: project(w, 'tickets', files), remote: null }], createdAt: day(1) }),
], { welcomed: true, language: 'en', net: false, last: by });
const english = { summary: 'The main part works, with one weak spot' };
plan(w, english);
const r = await launch(w, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const { page } = r;
page.setDefaultTimeout(5_000);
page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
/** Русское на английском экране. Имя языка и слово на двух языках — намеренно; прежние ответы героя «Planner» тоже русские. */
const left = new Map<string, string>();
const shot = async (n: string, old = false): Promise<void> => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(dir, `${n}.png`) });
  const seen = await page.evaluate(() => {
    const out: string[] = [];
    const tree = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (tree.nextNode()) out.push((tree.currentNode as Text).data);
    for (const e of document.querySelectorAll('[aria-label], [data-tip], [title], [placeholder], [alt], textarea')) for (const k of ['aria-label', 'data-tip', 'title', 'placeholder', 'alt']) out.push(e.getAttribute(k) ?? '');
    for (const e of document.querySelectorAll('textarea')) out.push(e.value);
    return out;
  });
  if (!old) for (const t of seen) if (/[а-яё]/i.test(t.replace(/Русский|Язык/g, '')) && !left.has(t)) left.set(t, n);
  const wide = await page.evaluate(() => [...document.querySelectorAll('main, main *')].filter((e) => e.scrollWidth > e.clientWidth + 12 && !e.matches('[data-tip], :has([data-tip])') && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0 && !(e instanceof SVGElement)).map((e) => `${e.className || e.tagName} ${e.scrollWidth}>${e.clientWidth}`).slice(0, 5));
  if (wide.length) console.log(n, 'выходит за край:', wide);
};
const home = (): Promise<void> => page.locator('.pr-rail-item').first().click();
const open = async (name: string): Promise<void> => { await home(); await page.locator('.pr-hero-col').filter({ hasText: name }).click(); };
const tab = (name: string): Promise<void> => page.locator('.pr-tabs nav button').filter({ hasText: name }).click();
const gear = (stat: string): Promise<void> => page.locator('.pr-stats button').filter({ has: page.getByText(stat, { exact: true }) }).first().click();

await shot('01-armory');
await open('Voice Notes'); await shot('02-hero');
await gear('Security'); await shot('03-stat');
await page.locator('.pr-answers > li').filter({ hasText: 'Exceptions found' }).first().locator('.pr-answer').click(); await shot('04-flaws');
await page.locator('.pr-back').click();
for (const [n, t] of [['05-quests', 'Quests'], ['06-lessons', 'Lessons'], ['07-trials', 'Trials'], ['08-history', 'History']] as const) { await tab(t); await shot(n); }
await page.locator('.pr-log-day li > button').first().click(); await shot('08a-history-open');
await tab('Trials'); await page.locator('.pr-quests button').first().click(); await shot('09-trial');
await tab('Quests'); await page.locator('section:last-of-type > .pr-quests button').first().click(); await shot('10-task');
await page.getByRole('button', { name: 'Copy' }).first().click(); await page.waitForTimeout(400); await shot('10a-task-sent');
writeFileSync(join(w.projects, 'recorder/src/new.ts'), 'export const x = 1;\n'); await page.waitForTimeout(4_000); await shot('10b-task-seen');
await tab('Stats');
writeFileSync(join(w.bin, 'hold'), '');
await page.evaluate(() => window.prpg.call('assess', 'hero-tickets', ['sec', 'ui'], { runner: 'claude', model: 'opus', effort: 'medium' }, true));
await open('Tickets'); await page.waitForTimeout(1_500); await shot('11-run');
await page.locator('.pr-rail-item').last().click(); await page.locator('.pr-set-nav button').nth(4).click(); await shot('12-language-busy');
rmSync(join(w.bin, 'hold')); for (let i = 0; i < 120 && await page.evaluate(async () => (await window.prpg.call('state')).jobs.length > 0); i += 1) await page.waitForTimeout(500);
await shot('12a-language');
for (const [i, n] of [[0, 'runners'], [1, 'spend'], [2, 'data'], [3, 'agents'], [5, 'about']] as const) { await page.locator('.pr-set-nav button').nth(i).click(); await shot(`13-settings-${n}`); if (n === 'agents') { await page.getByRole('switch').first().click(); await page.waitForTimeout(600); await shot('13-settings-agents-on'); } }
await open('Tickets'); await shot('14-tickets', true);
await open('Planner'); await shot('15-old-hero', true); await gear('Security'); await shot('16-old-answers', true); await page.locator('.pr-back').click(); await gear('Value'); await shot('17-value', true);
await open('Voice Notes'); await page.getByRole('button', { name: 'Hero settings' }).click();
const picks = page.getByRole('group', { name: 'What we level up' });
for (const n of ['Speed', 'AI']) await picks.getByRole('button', { name: n, exact: true }).click();
await picks.scrollIntoViewIfNeeded(); await shot('19-picks'); await page.getByRole('button', { name: 'Change', exact: true }).click(); await page.waitForTimeout(400); await tab('Stats'); await shot('19a-picks-hero');
await page.keyboard.press('Meta+n'); await page.waitForTimeout(800); await shot('18-add');
await r.close();
const first = world(`shots-lang-first-${scheme}-${width}`); plan(first, {}); seed(first, [], { welcomed: false });
const f = await launch(first, { width: Number(width), height: Number(height), scheme: scheme as 'light', env: { PRPG_LANG: 'en-US' } });
await f.page.waitForTimeout(1_500); await f.page.screenshot({ path: join(dir, '00-first.png') });
await f.close();
console.log(left.size === 0 ? 'Русских слов на экранах нет' : `Осталось русское: ${left.size}`);
for (const [t, n] of left) console.log(`${n}: ${t.replace(/\s+/g, ' ').slice(0, 160)}`);

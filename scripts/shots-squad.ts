/** Отряд из 14 героев: семь мест, пути, бой и длинное имя. npx vite-node scripts/shots-squad.ts <папка> [light|dark] [ширина] [высота] */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { kitOf } from '../src/core/checks.ts';
import { heroLevel } from '../src/core/levels.ts';
import type { PathItem, Step } from '../src/core/path.ts';
import { BEASTS, HUES, STATS, type Answers, type Stat } from '../src/core/types.ts';
import { hero, launch, project, sample, seed, world } from '../tests/e2e/world.ts';

const KIT = kitOf('app');

const [dir = '.e2e/squad', scheme = 'light', width = '1280', height = '820'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const w = world(`squad-${scheme}-${width}x${height}`);
const day = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
const CHECKS = STATS.flatMap((s) => KIT.of(s).map((c) => c.id));
type Move = [days: number, to: number, own: boolean, title?: string];
/** Путь по шагам: когда, до какого уровня, работа это или новые правила. */
const way = (first: number, start: number, moves: Move[]): Step[] => {
  let level = start;
  let i = 0;
  return [{ at: day(first), from: null, to: start, note: 'Начало', title: '', of: 100, items: [] }, ...moves.map(([days, to, own, title = '']): Step => {
    const from = level;
    level = to;
    const items = Array.from({ length: Math.max(1, Math.abs(to - from)) }, (): PathItem => ({ check: CHECKS[i++ % CHECKS.length]!, from: to > from ? 'no' : 'yes', to: to > from ? 'yes' : 'no', cause: own ? 'code' : 'rules', ...(own ? { own: true as const } : {}) }));
    return { at: day(days), from, to, note: own ? (title ? 'Задание' : 'Оценка') : 'Новые условия', title, of: 100, items };
  })];
};
/** Характеристик, которых нет в образце: `yes` доказанных, `no` — нет, остальное неизвестно. */
const more = (stat: Stat, yes: number, no: number): Answers => Object.fromEntries(KIT.of(stat).map((c, i) => { const verdict = i < yes ? 'yes' as const : i < yes + no ? 'no' as const : 'unknown' as const; return [c.id, { id: c.id, verdict, why: verdict === 'no' ? `${c.todo}: сейчас этого нет.` : 'Нашли в коде и в истории.', at: day(0), checkVersion: c.version, judge: { by: 'model' as const, runner: 'claude' as const, model: 'opus', effort: 'medium' }, evidence: [] }]; }));
/** Этот герой — на снимке в README. */
const main = { ...sample('c'), ...more('agt', 4, 1), ...more('prt', 3, 2), ...more('ai', 3, 0), ...more('use', 2, 0) };
/** Без этих характеристик отвечено меньше половины проверок, и вместо уровня в полосе стоял бы «?». */
const full = (key: 'c' | 'a' | 'd' | 'b', agt: number, prt: number, ai: number, use: number): Answers => ({ ...sample(key), ...more('agt', agt, 1), ...more('prt', prt, 1), ...more('ai', ai, 1), ...more('use', use, 1) });
const answers = { c: full('c', 2, 2, 2, 2), a: full('a', 3, 3, 3, 1), d: full('d', 4, 3, 2, 3), b: full('b', 4, 4, 3, 2) };
const now = (k: keyof typeof answers): number => heroLevel(KIT, answers[k]).level!;
const usual = (end: number): Step[] => way(28, end - 15, [[24, end - 12, true, 'Записать откат'], [20, end - 6, true], [16, end - 10, false], [11, end - 7, true], [5, end - 3, true, 'Закрыть ссылки'], [0, end, true, 'Защитить удаление отменой']]);
const PATHS = {
  usual: (end: number) => usual(end), one: (end: number) => way(21, end, []), flat: (end: number) => way(40, end - 2, [[21, end, false]]),
  long: (end: number) => way(89, 5, Array.from({ length: 199 }, (_, i): Move => [88 - i * 0.44, i === 198 ? end : Math.max(1, Math.min(99, Math.round(8 + (i / 199) * (end - 8) + 5 * Math.sin(i / 7)))), i % 5 !== 0])),
};
const NAMES = ['Диктофон', 'Календарь', 'Планировщик', 'Билеты', 'Маршруты', 'Копилка', 'Помощник', 'Путеводитель по самым дальним окрестностям города', 'Рецепты', 'Заметки', 'Погода', 'Книги', 'Тренировки', 'Почта'];
const KINDS = ['usual', 'one', 'flat', 'long'] as const;
const attacks = Array.from({ length: 12 }, (_, i) => ({ id: `t1-${i}`, title: 'Скидка прибавляется, а не вычитается', file: `src/core/part${i}.ts`, before: 'a', after: 'b', outcome: i % 4 === 1 ? 'missed' as const : 'blocked' as const, by: i % 4 === 1 ? null : 'проверка' }));
seed(w, NAMES.map((name, i) => {
  const key = (['c', 'a', 'd', 'b'] as const)[i % 4]!;
  const asleep = i === 13;
  return hero(`squad${i}`, {
    name, about: i === 0 ? 'Записывает и расшифровывает голосовые заметки' : 'Прогулки, дела и всё, что нужно на неделю', beast: BEASTS[i % 7]!, hue: i === 0 ? 'violet' : HUES[(i * 3) % 8]!, sources: [{ id: `s${i}`, kind: 'folder', path: project(w, `p${i}`, { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;' }, false), remote: null }],
    createdAt: day(30 - i), readers: ['claude'], ...(asleep ? {} : { answers: i === 0 ? main : answers[key], assessedAt: day(KINDS[i % 4] === 'flat' ? 8 : i === 5 ? 21 : 0), path: PATHS[KINDS[i % 4]!](i === 0 ? heroLevel(KIT, main).level! : now(key)) }),
    ...(i === 0 ? { trials: [{ id: 't1', at: day(1), bet: 9, command: 'npm test', attacks, tests: 1840, ms: 1_860_000, by: { runner: 'claude' as const, model: 'opus', effort: 'medium' }, flaky: [], broken: [], oneRunMs: 60_000, spares: [] }] } : {}),
  });
}));
const r = await launch(w, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const { page } = r;
page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
const shot = async (n: string): Promise<void> => { await page.waitForTimeout(250); await page.screenshot({ path: join(dir, `${n}.png`) }); };
await shot('40-armory');
await page.locator('.pr-stage-more').click(); await shot('40a-armory-all'); await page.locator('.pr-stage-more').click();
for (let i = 0; i < NAMES.length; i++) { await page.locator('.pr-rail-list .pr-rail-item').nth(i).click(); await shot(`41-${String(i).padStart(2, '0')}-${BEASTS[i % 7]!}`); }
await page.locator('.pr-rail-list .pr-rail-item').first().click();
if (await page.locator('.pr-path').count() > 0) {
  await page.locator('.pr-path').focus(); await page.keyboard.press('ArrowLeft'); await shot('42-path-tip');
  await page.keyboard.press('Escape');
}
await page.locator('.pr-rail-list .pr-rail-item').first().focus(); await page.keyboard.press('End'); for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp'); await shot('42a-rail-keys');
if (await page.locator('.pr-rail-tip').count() === 0) console.log('подсказка полосы пропала при прокрутке');
await page.locator('.pr-tabs nav button').filter({ hasText: 'Испытания' }).click(); await page.locator('.pr-quests button').first().click();
await page.getByRole('button', { name: 'Пересмотреть бой' }).click(); await page.waitForTimeout(300); await page.screenshot({ path: join(dir, '43-fight.png') });
await r.close();

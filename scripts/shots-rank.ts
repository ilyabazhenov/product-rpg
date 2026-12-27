/** Снимки заданий и важности находок: «Сначала это», «Ещё критичное», «Попутно», мелочи, первый выпуск, «нужен ваш ответ». npx vite-node scripts/shots-rank.ts <папка> [light|dark] [ширина] [высота] */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Hero, Quest } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import { graded, isMinor } from '../src/core/rank.ts';
import type { Answer, Cost, Flaw, Way } from '../src/core/types.ts';
import { hero, launch, plan, project, sample, seed, world, type Running } from '../tests/e2e/world.ts';

type Page = Running['page'];
const KIT = kitOf('app');
const [dir = '.e2e/rank', scheme = 'light', width = '1200', height = '820'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const day = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
const by = { runner: 'claude' as const, model: 'opus', effort: 'medium' };
const base = sample('c');
const rows = Array.from({ length: 40 }, (_, i) => `step${i + 1}();`);
const files = { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\n', 'src/a.ts': rows.join('\n') };
const spot = (n: number, what: string): Flaw => ({ what, harm: false, file: 'src/a.ts', line: n, quote: rows[n - 1]!, near: { rows: [rows[n - 1]!], up: rows[n - 2] ?? null, down: rows[n] ?? null } });
const shot = async (n: string, p: Page): Promise<void> => {
  await p.waitForTimeout(300); await p.screenshot({ path: join(dir, `${n}.png`) });
  const wide = await p.evaluate(() => [...document.querySelectorAll('main, main *')].filter((e) => e.scrollWidth > e.clientWidth + 12 && !e.matches('[data-tip], :has([data-tip]), pre, .pr-code *') && getComputedStyle(e).overflowX === 'visible').map((e) => e.className).slice(0, 3));
  if (wide.length > 0) console.log(n, 'не помещается:', wide);
};
const flaw = (n: number, what: string, way: Way, cost: Cost, story: string): Flaw => graded({ ...spot(n, what), grade: { way, cost, story, v: 1 }, ...(cost === 'loss' && way !== 'rare' ? { recheck: { harm: true, why: 'Копии нет, очередь лежит только в памяти.' } } : {}) });
const queue = flaw(3, 'Очередь расшифровок живёт только в памяти.', 'work', 'loss', 'Вы поставили пять записей в очередь и закрыли программу: очередь пропала, расшифровок нет, и об этом нигде не сказано.');
const backup = flaw(9, 'Копия пишется поверх прежней, а не рядом.', 'rare', 'loss', 'Файл повредился ровно во время восстановления из копии: пропала и сама копия.');
const import40 = Array.from({ length: 40 }, (_, i) => (i < 39 ? flaw(i + 1, `Шаг ${i + 1} не показывает ход и не отменяется.`, 'work', 'trouble', `Вы импортируете часовую запись, и на шаге ${i + 1} окно три минуты выглядит зависшим.`) : spot(40, 'Шаг 40 не показывает ход и не отменяется.')));
const rules = flaw(14, 'В правилах для агента осталась старая команда сборки.', 'work', 'cosmetic', 'Агент запустит её, увидит ошибку и найдёт нужную рядом.');
const button = flaw(31, 'Кнопка «Экспорт» в узком окне переносится на вторую строку.', 'work', 'cosmetic', 'Вы сузили окно, и кнопка стала выше на строку.');
const rated = (id: string, all: Flaw[]): Answer => {
  const [flaws, minor] = [all.filter((f) => !isMinor(f)), all.filter(isMinor)];
  const a = { ...base['Б11']!, id, checkVersion: KIT.get(id)!.version };
  if (flaws.length === 0) return { ...a, verdict: 'yes', why: 'Выполнено: нашли в коде.', probe: { outcome: 'clean', was: 'yes', places: ['src/a.ts: шаги'], flaws: [], minor } };
  return { ...a, verdict: flaws.some((x) => x.harm) || flaws.length > 3 ? 'no' : 'almost', why: `Нашлись исключения: ${flaws.slice(0, 5).map((f) => f.what.replace(/\.$/, '')).join('; ')}.`,
    evidence: flaws.slice(0, 8).map((f) => ({ kind: 'quote', file: f.file, line: f.line!, quote: f.quote, status: 'verified', note: f.what })),
    probe: { outcome: 'found', was: 'yes', places: ['src/a.ts: шаги'], flaws, ...(minor.length ? { minor } : {}) } };
};
const calm = Object.fromEntries(KIT.checks.map((c): [string, Answer] => [c.id, { ...base['Б11']!, id: c.id, checkVersion: c.version, verdict: 'yes', why: 'Выполнено: нашли в коде и в истории.' }]));
const scene = async (name: string, own: Record<string, Answer>, go: (p: Page) => Promise<void>, more: Partial<Hero> = {}): Promise<void> => {
  const x = world(`shots-rank-${name}-${scheme}-${width}`);
  plan(x, {});
  const home = project(x, 'recorder', files);
  seed(x, [hero('recorder', { name: 'Диктофон', about: 'Записывает и расшифровывает голосовые заметки', answers: own, assessedAt: day(0), readers: ['claude'], sources: [{ id: 'src-recorder', kind: 'folder', path: home, remote: null }], runs: [{ id: 'r1', reason: 'assess', at: day(0), ms: 60_000, by, stats: [...KIT.assessed], input: 1, output: 1, usd: null }], ...more, createdAt: day(12), ...more })]);
  const run = await launch(x, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
  await run.page.locator('.pr-solo-hero, .pr-tabs').first().waitFor();
  if (await run.page.locator('.pr-solo-hero').count() > 0) await run.page.locator('.pr-solo-hero').click();
  await go(run.page); await run.close();
};
const aside = (p: Page) => p.locator('.pr-later > summary');
const open = (p: Page, name: string): Promise<void> => p.locator('.pr-tabs nav button').filter({ hasText: name }).click();
await scene('mixed', { ...base, Н6: rated('Н6', [rules, backup, queue, button]), И12: rated('И12', import40) }, async (p) => {
  await open(p, 'Задания'); await shot('12-shelves', p);
  await aside(p).click(); await aside(p).evaluate((e) => e.scrollIntoView({ block: 'start' })); await shot('13-aside', p);
  await p.getByText('Можно не трогать: 2').click(); await p.getByText('Можно не трогать: 2').evaluate((e) => e.scrollIntoView({ block: 'start' })); await shot('13-trifles', p);
  await open(p, 'Характеристики'); await p.locator('.pr-stats button').filter({ hasText: 'Надёжность' }).first().click();
  const line = p.locator('.pr-answers > li').filter({ hasText: KIT.get('Н6')!.title }); await line.locator('.pr-answer').click(); await line.evaluate((e) => e.scrollIntoView({ block: 'start' })); await shot('14-ranks', p);
  await open(p, 'Задания'); if (!await p.locator('.pr-later').evaluate((e) => (e as HTMLDetailsElement).open)) await aside(p).click(); await p.locator('.pr-quests button').filter({ hasText: KIT.get('И12')!.todo }).first().click(); await shot('15-quest', p);
  await p.locator('.pr-back').click(); await p.locator('.pr-quests button').filter({ hasText: KIT.get('Н6')!.todo }).first().click(); await p.locator('.pr-flaw').first().waitFor(); await shot('15a-quest-critical', p);
  await p.getByText('Можно не трогать: 2').click(); await p.locator('.pr-fold > summary').filter({ hasText: 'Текст для Claude Code' }).click(); await p.waitForTimeout(300); await shot('15b-quest-unfolded', p);
  await p.getByRole('button', { name: 'Скопировать задание' }).click(); await p.getByText('Изменений пока не видно').waitFor(); await p.locator('main').evaluate((e) => e.scrollTo(0, 0)); await shot('15c-quest-sent', p);
});
// Уровень вырос: задание засчитано и не засчитано.
for (const refused of [false, true]) await scene(refused ? 'refused' : 'proven', { ...base, Н6: rated('Н6', [queue]) }, async (p) => {
  await open(p, 'Задания'); await p.locator('.pr-news').waitFor(); await shot(refused ? '11-news-refused' : '11-news-proven', p);
}, { scenes: [{ stat: 'arm', from: 4, to: 5, healed: [], title: 'Хранить копию данных и проверить восстановление из неё', ...(refused ? { refused: true as const } : {}) }] });
await scene('ship', { ...calm, Н6: rated('Н6', [rules, button]), ...Object.fromEntries(['Р5', 'Г8', 'П9'].map((id) => [id, { ...calm[id]!, verdict: 'unknown' as const, evidence: [], why: 'Записи о живой проверке не нашлось.' }])) }, async (p) => {
  await open(p, 'Задания'); await shot('16-ship', p);
  await open(p, 'Характеристики'); await p.locator('.pr-stats button').filter({ hasText: 'Надёжность' }).first().click();
  const line = p.locator('.pr-answers > li').filter({ hasText: KIT.get('Н6')!.title }); await line.locator('.pr-answer').click(); await line.evaluate((e) => e.scrollIntoView({ block: 'start' })); await shot('17-only-minor', p);
});
const need = KIT.checks.find((c) => c.wound)!.id;
const hole = Object.fromEntries(Object.entries(calm).filter(([id]) => id !== need));
await scene('early', { ...hole, Н6: rated('Н6', [rules]) }, async (p) => { await open(p, 'Задания'); await shot('18-early', p); });
// Находки прежней версии: важность ещё не узнавали.
const old = (n: number, harm = false): Flaw => ({ ...spot(n, `Шаг ${n} не показывает ход и не отменяется.`), harm });
await scene('old', { ...calm, И12: { ...rated('И12', []), verdict: 'no', why: 'Нашлись исключения: долгие шаги не показывают ход.', probe: { outcome: 'found', was: 'yes', places: [], flaws: Array.from({ length: 40 }, (_, i) => old(i + 1)) } }, И8: { ...rated('И8', []), verdict: 'no', why: 'Нашлось исключение: очередь удаляется без вопроса.', probe: { outcome: 'found', was: 'yes', places: [], flaws: [old(3, true)] } } }, async (p) => {
  await open(p, 'Задания'); await shot('19-unranked', p);
  await p.getByRole('button', { name: 'Выбрать главное' }).click(); await p.getByRole('button', { name: 'Выбрать главное' }).waitFor({ state: 'detached' }); await shot('20-ranking', p);
  await p.locator('.pr-notice.is-busy').waitFor({ state: 'detached' }); await shot('21-ranked', p);
});
// Без чатов модель ответа не дала: исправлять нечего, отвечает владелец.
const word = 'В документах и коде открытых ошибок, теряющих данные, не нашлось; но записей чатов в снимке нет, поэтому жалобы пользователей проверить нечем.';
const asked: Quest = { id: 'q-word', plan: { key: 'Н10', checks: ['Н10'], title: KIT.get('Н10')!.todo, why: word, wound: false, gains: [] }, text: 'Задание ProductRPG: Диктофон', state: 'failed', reason: word, openedAt: day(1), base: {}, agent: { name: 'Claude Code', runs: 1 } };
await scene('word', { ...base, Н10: { ...base['Б11']!, id: 'Н10', checkVersion: KIT.get('Н10')!.version, verdict: 'unknown', why: word, evidence: [] } }, async (p) => {
  await open(p, 'Задания'); await shot('22-word-list', p);
  await p.locator('.pr-quests button').filter({ hasText: KIT.get('Н10')!.todo }).click(); await shot('23-word', p);
  await p.getByRole('button', { name: 'Ответить самому' }).click(); await shot('24-word-form', p);
  await p.getByRole('button', { name: 'Отменить' }).click(); await p.getByRole('button', { name: 'Разрешить чаты' }).click(); await shot('25-word-chats', p);
}, { tasks: [asked] });
// Модель выбрала пять, но одно критичное она не назвала, а ещё одно появилось позже.
const silent = flaw(5, 'Без сети расшифровка молча пропускается.', 'fault', 'trouble', 'Вы записали встречу в поезде: расшифровки нет, а почему — программа не говорит.');
const slow = flaw(12, 'Импорт не показывает ход и не отменяется.', 'work', 'trouble', 'Вы импортируете часовую запись, и окно три минуты выглядит зависшим.');
const leak = flaw(20, 'Письмо с записью уходит без подтверждения адреса.', 'work', 'loss', 'Вы ошиблись буквой в адресе, и запись разговора ушла чужому человеку.');
const fresh: Flaw = { ...flaw(27, 'Удаление проекта стирает записи без вопроса.', 'work', 'loss', 'Вы убрали проект из списка, и вместе с ним пропали все его записи.') };
delete fresh.recheck;
const [IMPORT, NET, MAIL, WIPE] = ['И12', 'И13', 'Б5', 'И8'];
const at = (check: string, f: Flaw | null) => ({ check, flaw: f });
const picked = { at: day(1), of: 24, picks: [at('Н6', queue), at(NET, silent), at(IMPORT, slow), at('Р5', null)], passed: [at(MAIL, leak)] };
const found = { ...calm, Н6: rated('Н6', [rules, backup, queue, button]), [NET]: rated(NET, [silent]), [IMPORT]: rated(IMPORT, [slow, flaw(33, 'Экспорт не показывает ход.', 'fault', 'trouble', 'Диск занят, и экспорт идёт дольше обычного.')]), [MAIL]: rated(MAIL, [leak]), [WIPE]: rated(WIPE, [fresh]), Р5: { ...calm.Р5!, verdict: 'unknown' as const, evidence: [], why: 'Записи о живой проверке не нашлось.' } };
await scene('focus', found, async (p) => {
  await open(p, 'Задания'); await shot('26-focus', p);
  await aside(p).click(); await aside(p).evaluate((e) => e.scrollIntoView({ block: 'start' })); await shot('27-focus-aside', p);
  await p.locator('.pr-quests button').filter({ hasText: KIT.get(IMPORT)!.todo }).first().click(); await shot('28-focus-quest', p);
}, { focus: picked });
await scene('finished', { ...calm, [IMPORT]: found[IMPORT]! }, async (p) => { await open(p, 'Задания'); await shot('29-finished', p); await open(p, 'Характеристики'); await shot('29-finished-next', p); }, { focus: { ...picked, picks: [at('Н6', queue), at(NET, silent), at(IMPORT, slow)].map((x) => (x.check === IMPORT ? at(IMPORT, flaw(38, 'Старое место.', 'work', 'trouble', 'Его исправили.')) : x)), passed: [] } });
const unborn = { unreleased: true, release: { seen: false, repos: [] } };
await scene('unborn-fix', found, async (p) => { await open(p, 'Задания'); await shot('30-unborn-fix', p); }, { focus: picked, ...unborn });
await scene('unborn-ship', { ...calm, [NET]: found[NET]!, [IMPORT]: found[IMPORT]! }, async (p) => { await open(p, 'Задания'); await shot('31-unborn-ship', p); }, { focus: { ...picked, picks: [at(NET, silent), at(IMPORT, slow)], passed: [] }, ...unborn });

/** Снимки того, что бывает с заданиями агента: возражения, принятые находки, очередь, принятая работа. npx vite-node scripts/shots-agents.ts <папка> [light|dark] [ширина] [высота] */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Quest } from '../src/contract/state.ts';
import type { Objection } from '../src/core/accepted.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Answer, Flaw } from '../src/core/types.ts';
import { agentUser } from '../tests/agentUser.ts';
import { hero, launch, plan, project, sample, seed, world } from '../tests/e2e/world.ts';

const KIT = kitOf('app');
const [dir = '.e2e/agents', scheme = 'light', width = '1200', height = '820'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const w = world(`shots-agents-${scheme}-${width}`);
plan(w, {});
const day = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
const rows = Array.from({ length: 40 }, (_, i) => `step${i + 1}();`);
const files = { 'package.json': '{"name":"demo"}', 'src/sum.ts': 'export const sum = (a: number, b: number): number => a + b;\n', 'src/a.ts': rows.join('\n') };
const spot = (n: number, what: string, harm = false): Flaw => ({ what, harm, file: 'src/a.ts', line: n, quote: rows[n - 1]!, near: { rows: [rows[n - 1]!], up: rows[n - 2] ?? null, down: rows[n] ?? null } });
const found = (a: Answer, flaws: Flaw[]): Answer => ({
  ...a, verdict: flaws.some((f) => f.harm) ? 'no' : 'almost', why: `${flaws.length > 1 ? 'Нашлись исключения' : 'Нашлось исключение'}: ${flaws.slice(0, 5).map((f) => f.what.replace(/\.$/, '')).join('; ')}.`,
  evidence: flaws.slice(0, 8).map((f) => ({ kind: 'quote', file: f.file, line: f.line!, quote: f.quote, status: 'verified', note: f.what })),
  probe: { outcome: 'found', was: 'yes', places: ['src/a.ts: шаги'], flaws, first: { why: 'Владельца сверяем в одном месте.', evidence: [{ kind: 'quote', file: 'src/sum.ts', line: 1, quote: 'export const sum', status: 'verified' }], named: 0 } },
});
const shared = [spot(3, 'Общая запись: ссылка открывает её по номеру, а чей это номер, сервер не сверяет — чужую запись увидит любой, кто поменяет цифру.', true), spot(9, 'Общие папки: удалить папку может любой вошедший, и вместе с ней пропадут записи всех, кто ею пользовался, а вернуть их сможете только вы из копии.', true)];
const many = Array.from({ length: 12 }, (_, i) => spot(15 + i, `Шаг ${i + 1} выполняется без подсказки, что делать без сети.`));
const said = (check: string, flaw: Flaw | null, kind: Objection['kind'], why: string, n: number): Objection => ({ check, version: KIT.get(check)!.version, flaw, kind, why, at: day(n), agent: 'Claude Code' });
const long = 'Общая запись открывается по ссылке намеренно: так ею делятся. Номер случайный, 128 бит, подобрать его нельзя. Ссылку можно отозвать в настройках записи, и тогда сервер ответит, что её больше нет. Это описано в docs/sharing.md и проверено тестом на чужой номер. Если закрыть доступ совсем, перестанет работать главное, за что люди платят: отправить расшифровку встречи тому, у кого программы нет. Больше 400 нельзя';
const base = sample('c');
const answers: Record<string, Answer> = {
  ...base, Б11: found(base['Б11']!, shared), Н7: found({ ...base['Б11']!, id: 'Н7', checkVersion: KIT.get('Н7')!.version }, many),
  Б4: { ...base['Б4']!, probe: { outcome: 'clean', was: 'yes', places: ['src/a.ts: шаги'], flaws: [], doubted: [{ ...spot(5, 'Имя файла из ссылки попадает в команду без проверки.'), doubt: { why: 'Имя проверяет общий разбор ссылки: лишние знаки он отбрасывает до запуска команды.', file: 'src/sum.ts' } }] } },
  Н3: { ...base['Н3']!, verdict: 'no', why: 'Копию данных никто не восстанавливал.', evidence: [], judge: base['Б11']!.judge, checkVersion: KIT.get('Н3')!.version },
};
const done: Quest = { id: 'q-done', plan: { key: 'Б5', checks: ['Б5'], title: KIT.get('Б5')!.todo, why: '', wound: false, gains: [] }, text: 'Текст', state: 'done', openedAt: day(1), base: {}, places: { Б5: [spot(30, 'Адрес справочника не назван пользователю'), spot(31, 'Адрес обновлений не назван пользователю')] }, others: 2, agent: { name: 'Claude Code', runs: 1, sent: true } } as Quest;
const by = { runner: 'claude' as const, model: 'opus', effort: 'medium' };
const at = project(w, 'recorder', files);
seed(w, [hero('recorder', {
  name: 'Диктофон', about: 'Записывает и расшифровывает голосовые заметки', answers: { ...answers, Б5: found(base['Б5']!, [spot(33, 'Адрес карты не назван пользователю'), spot(34, 'Адрес оплаты не назван пользователю')]) }, assessedAt: day(0), readers: ['claude'], tasks: [done],
  sources: [{ id: 'src-recorder', kind: 'folder', path: at, remote: null }], runs: [{ id: 'r1', reason: 'assess', at: day(0), ms: 60_000, by, stats: [...KIT.assessed], input: 1, output: 1, usd: null }], createdAt: day(12),
  unreleased: true, release: { seen: false, repos: [] },
  path: [{ at: day(8), from: null, to: 38, note: 'Оценка', title: '', scale: 2, of: 80, items: [] }, { at: day(0.2), from: 47, to: 40, note: 'Оценка', title: '', run: 'r1', scale: 2, of: 80, items: [{ check: 'И1', from: 'no', to: 'yes', cause: 'code', own: true, w: 2 }, { check: 'А1', from: 'yes', to: 'no', cause: 'again', w: 3 }, { check: 'А2', from: 'yes', to: 'no', cause: 'again', w: 3 }, { check: 'Б4', from: 'yes', to: 'no', cause: 'missed', w: 2 }] }],
  changes: [{ at: day(0.2), stat: 'arc', from: 8, to: 5, note: 'Оценка', run: 'r1', code: 'same', scale: 2, items: [{ check: 'А1', from: 'yes', to: 'no', cause: 'again' }, { check: 'А2', from: 'yes', to: 'no', cause: 'again' }] }],
  objections: [said('Б11', shared[0]!, 'meant', long, 0.1), said('Н7', many[10]!, 'wrong', 'Подсказка есть: её показывает общая обёртка запроса.', 0.09), said('Н3', null, 'checked', 'код исправлен, а восстановление на живых данных закроет только человек', 0.08), said('И8', null, 'wrong', 'Разбор файла идёт через схему, а она отбрасывает лишнее. Проверка смотрела только место вызова.', 0.07)],
})]);
const r = await launch(w, { width: Number(width), height: Number(height), scheme: scheme as 'light' });
const { page } = r;
page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
const shot = async (n: string): Promise<void> => {
  await page.waitForTimeout(300); await page.screenshot({ path: join(dir, `${n}.png`) });
  const wide = await page.evaluate(() => [...document.querySelectorAll('main, main *')].filter((e) => e.scrollWidth > e.clientWidth + 12 && !e.matches('[data-tip], :has([data-tip]), pre, .pr-code *') && getComputedStyle(e).overflowX === 'visible').map((e) => e.className).slice(0, 3));
  if (wide.length > 0) console.log(n, 'не помещается:', wide);
};
const tab = (name: string): Promise<void> => page.locator('.pr-tabs nav button').filter({ hasText: name }).click();
const row = (id: string) => page.locator('.pr-answers > li').filter({ hasText: KIT.get(id)!.title });
/** Один герой открывается без Оружейной. */
const enter = page.locator('.pr-solo-hero');
await page.locator('.pr-solo-hero, .pr-tabs').first().waitFor(); if (await enter.count() > 0) await enter.click();
await shot('01-notice');
await page.locator('.pr-log summary').click(); await page.waitForTimeout(300); await page.locator('.pr-log').evaluate((e) => e.scrollIntoView()); await shot('01a-history'); await page.locator('.pr-log summary').click();
await page.locator('.pr-notice').filter({ hasText: 'Агент не согласен' }).getByRole('button').click(); await shot('02-objected');
await row('Б11').getByRole('button', { name: 'Так задумано' }).click(); await shot('03-form');
await row('Б11').locator('.pr-dispute').getByRole('textbox').fill('Папка общая по замыслу'); await row('Б11').getByRole('button', { name: 'Отменить' }).click();
await row('Б11').getByRole('button', { name: 'Согласен', exact: true }).click(); await row('Б11').getByText('Вы приняли: 1').click(); await shot('04-taken');
await page.locator('.pr-back').click(); await page.locator('.pr-notice').filter({ hasText: 'Агент не согласен' }).getByRole('button').click(); await shot('05-many');
await row('Н7').getByRole('button', { name: 'Нет, исправить' }).click(); await row('Н7').getByText('Вы решили: исправить').waitFor().catch(() => undefined); await shot('06-refused');
await tab('Характеристики'); await page.locator('.pr-stats button').filter({ hasText: 'Безопасность' }).first().click(); await row('Б4').locator('.pr-answer').click(); await row('Б4').getByText('Не подтвердилось: 1').click(); await row('Б4').scrollIntoViewIfNeeded(); await shot('06a-doubted');
await tab('Задания'); await page.getByText('Подтверждаете вы').scrollIntoViewIfNeeded(); await shot('07-owner');
await page.locator('.pr-quests button').filter({ hasText: 'Claude Code:' }).click(); await shot('08-whole');
await tab('Характеристики'); await shot('09-ceiling');
{ // Очередь: одну работу проверяют, вторая ждёт.
  await page.evaluate(() => window.prpg.call('saveSettings', { agents: true, agentsSubmit: true }));
  const own = (await page.evaluate(() => window.prpg.agent()))!;
  const agent = agentUser(spawn(own.command, own.args, { cwd: at }));
  await agent.ask('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code', version: '1' } });
  const keys = [...(await agent.tool('list_tasks')).text.matchAll(/Ключ: (\S+?)\.?(?: |$)/gm)].map((m) => m[1]!).filter((k) => /^[ИН]\d+$/.test(k) && k !== 'И8').slice(0, 2);
  const ids: string[] = [];
  for (const key of keys) ids.push(/Номер задания: (q-[\w-]+)/.exec((await agent.tool('take_task', { task: key })).text)![1]!);
  writeFileSync(join(at, 'src', 'new.ts'), 'export const x = 1;\n'); writeFileSync(join(w.bin, 'hold'), '');
  for (const task of ids) { const x = await agent.tool('submit_task', { task }); if (x.bad) console.log(x.text); }
  await tab('Задания'); await page.locator('main').evaluate((e) => e.scrollTo(0, 0)); await shot('10-queue');
  await page.locator('.pr-quests button').nth(1).click(); await shot('11-queued');
  rmSync(join(w.bin, 'hold')); agent.child.kill();
}
await r.close();

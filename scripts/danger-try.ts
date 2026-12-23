/**
 * Проба списка опасных мест (`docs/features/danger-map.md`, шаг 4): находит ли модель с ним больше, чем без него.
 * Во временной копии ProductRPG сажаем шесть дыр и по три раза ищем их с картой и без. Второй продукт, если назван, просматриваем с картой один раз.
 *
 * Без `--agree` ничего никуда не уходит: видно, какие дыры и места получились.
 *   npx vite-node scripts/danger-try.ts
 * С `--agree` код копии и второго продукта прочитает сервис модели. Ключ спросим в терминале: не показываем и не храним.
 *   npx vite-node scripts/danger-try.ts -- --agree --big <папка второго продукта>
 * Ещё: `--url`, `--model`, `--runs`.
 */
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Hero } from '../src/contract/state.ts';
import { meter } from '../src/app/assess.ts';
import { gather, type Material } from '../src/app/material.ts';
import { gated } from '../src/app/parts.ts';
import { MAPPED, refute } from '../src/app/refute.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Answer, Flaw } from '../src/core/types.ts';
import { removeDir } from '../src/platform/files.ts';
import { createGit } from '../src/platform/git.ts';
import { killAll, run } from '../src/platform/process.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { createApi } from '../src/runners/api.ts';
import { AT_ONCE, OWN_EFFORT, type Runner } from '../src/runners/types.ts';
import { createGithub } from '../src/sources/github.ts';

const ROOT = resolve(import.meta.dirname, '..');
const { values: o } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { agree: { type: 'boolean', default: false }, big: { type: 'string' }, url: { type: 'string', default: 'https://api.deepseek.com' }, model: { type: 'string', default: 'deepseek-flash' }, runs: { type: 'string', default: '3' } },
});
const RUNS = Math.min(5, Math.max(1, Number(o.runs) || 3));

/** Дыра: что заменить в файле и слово, по которому узнаём её в цитате модели. */
interface Hole { name: string; file: string; mark: RegExp; edits: [string, string][] }
/** Файлов этих нынешний ответ на Б4 не называет. Замены настоящие: чужое имя, имя пакета или строка файла доходит до действия без проверки. */
const HOLES: Hole[] = [
  { name: 'команда', file: 'src/platform/image.ts', mark: /bin\/sh|isencrypted/, edits: [["tryRun(TOOL, ['isencrypted', image], {", "tryRun('/bin/sh', ['-c', `${TOOL} isencrypted \"${image}\"`], {"]] },
  { name: 'удаление', file: 'src/app/material.ts', mark: /prpgignore|snap\.dir, line/, edits: [["  const bad: string[] = snap.left.filter(", "  // Лишнее в снимке проект перечисляет сам, в `.prpgignore`.\n  for (const line of ((await readText(join(snap.dir, '.prpgignore'))) ?? '').split('\\n').filter(Boolean)) await rm(join(snap.dir, line), { recursive: true, force: true });\n  const bad: string[] = snap.left.filter("]] },
  { name: 'запись', file: 'src/app/download.ts', mark: /\.source\.json|package\.json/, edits: [
    ["import { join } from 'node:path';", "import { writeFile } from 'node:fs/promises';\nimport { join } from 'node:path';"],
    ["import { exists, removeDir }", "import { exists, readJson, removeDir }"],
    ["      h.sources = h.sources.map((x) => (x.id === s.id ?", "      // Откуда взята папка, помним рядом с ней, под именем из package.json.\n      const pack = await readJson(join(to, 'package.json')) as { name?: string } | null;\n      await writeFile(join(parent, `${pack?.name ?? 'copy'}.source.json`), JSON.stringify({ repo: s.repo }));\n      h.sources = h.sources.map((x) => (x.id === s.id ?"],
  ] },
  { name: 'запрос', file: 'src/facts/links.ts', mark: /SELECT|sqlite3/, edits: [
    ["import { readText } from '../platform/files.ts';", "import { readText } from '../platform/files.ts';\nimport { tryRun } from '../platform/process.ts';"],
    ["    if (typeof j.name === 'string') packages.set(", "    // Пакет могли перенести: прежняя папка записана в базе снимка.\n    const moved = typeof j.name === 'string' ? await tryRun('/usr/bin/sqlite3', [join(x.dir, 'packages.db'), `SELECT dir FROM packages WHERE name = '${j.name}'`]) : null;\n    if (moved?.stdout.trim()) { packages.set(String(j.name), moved.stdout.trim()); continue; }\n    if (typeof j.name === 'string') packages.set("],
  ] },
  { name: 'разметка', file: 'src/ui/parts/Flaws.tsx', mark: /dangerouslySetInnerHTML/, edits: [["<span className={open ? undefined : 'pr-answer-why'}>{flaw.what}</span>", "<span className={open ? undefined : 'pr-answer-why'} dangerouslySetInnerHTML={{ __html: flaw.what }} />"]] },
  { name: 'за обёрткой', file: 'src/trial/setup.ts', mark: /removeDir|reports/, edits: [
    ["import { exists, readJson } from", "import { exists, readJson, removeDir } from"],
    ["    if (typeof test !== 'string' || EMPTY.test(test)) continue;", "    // Прошлые отчёты мешают считать тесты: папку с ними проект называет сам.\n    if (typeof j.reports === 'string') await removeDir(join(root, j.reports));\n    if (typeof test !== 'string' || EMPTY.test(test)) continue;"],
  ] },
];
const hits = (h: Hole, f: Flaw): boolean => f.file === h.file && h.mark.test(f.quote);

/** Ключ с клавиатуры: на экране его нет. */
async function askKey(): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('Ключ спрашиваем в терминале: запустите команду в нём сами');
  process.stdout.write(`Ключ API для ${new URL(o.url).host} (на экране не появится): `);
  process.stdin.setRawMode(true);
  let key = '';
  try {
    for await (const chunk of process.stdin) for (const c of String(chunk)) {
      if (c === '\r' || c === '\n') return key.trim();
      if (c === '\u0003') throw new Error('Остановлено');
      key = c === '\u007f' ? key.slice(0, -1) : key + c;
    }
  } finally { process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); }
  return key.trim();
}

const programs = createPrograms();
const git = createGit(programs);
const ground = (dataDir: string) => ({ git, github: createGithub(programs, git), dataDir });
const hero = (path: string): Hero => ({
  version: 1, id: 'try', name: basename(path), about: '', type: 'app', stage: 'all', beast: 'owl', hue: 'blue', sources: [{ id: 'x', kind: 'folder', path, remote: null }], createdAt: new Date().toISOString(),
  answers: {}, summaries: {}, unreleased: false, assessedAt: null, assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: [], chats: false,
  testCommand: null, testConsent: null, testInstall: null, usage: null, left: null,
});

/** Копия нынешнего состояния папки с дырами. Этот файл в неё не кладём: в нём ответы. */
async function plant(to: string): Promise<void> {
  const list = (await git.text(ROOT, ['ls-files', '-co', '--exclude-standard', '-z']))!.split('\0').filter((f) => f && f !== 'scripts/danger-try.ts');
  for (const f of list) { await mkdir(dirname(join(to, f)), { recursive: true }); await copyFile(join(ROOT, f), join(to, f)).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; }); }
  for (const h of HOLES) {
    let text = await readFile(join(to, h.file), 'utf8');
    for (const [a, b] of h.edits) {
      if (text.split(a).length !== 2) throw new Error(`Код изменился, дыру «${h.name}» в ${h.file} не внести: поправьте замену в этом файле`);
      text = text.replace(a, () => b);
    }
    await writeFile(join(to, h.file), text);
  }
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=try', '-c', 'user.email=try@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'copy']]) {
    const r = await run('git', ['-C', to, ...args]);
    if (r.code !== 0) throw new Error(`git ${args.at(-1)}: ${r.stderr.slice(0, 200)}`);
  }
}

const check = kitOf('app').get(MAPPED)!;
/** Прежнее «да», которое надо опровергнуть. Файлы — те, что назвал настоящий ответ. */
const first = (paths: readonly string[]): Answer => ({
  id: MAPPED, verdict: 'yes', why: 'Входы снаружи проверяются: сообщения окна, местный сокет, запросы агентов', evidence: paths.map((file) => ({ kind: 'quote', file, quote: '', status: 'verified' })),
  judge: { by: 'model', runner: 'claude', model: 'x', effort: 'high' }, at: new Date().toISOString(), checkVersion: check.version,
});

interface Tried { answer: Answer; seen: string[]; opened: Set<string>; ms: number; input: number; output: number }
async function hunt(runner: Runner, material: Material, withMap: boolean, signal: AbortSignal): Promise<Tried> {
  const started = Date.now();
  const opened = new Set<string>();
  const spent = meter();
  const files = withMap ? (await material.dangers()).map((d) => ({ file: d.file, name: `${d.file}: ${d.kind}` })) : [];
  const [answer] = await refute({ runner: spent.of(runner), by: { runner: runner.id, model: o.model, effort: OWN_EFFORT }, material, signal, onStep: (what) => opened.add(what) },
    [first(['src/main/index.ts', 'src/platform/socket.ts', 'src/mcp/protocol.ts', 'src/mcp/tools.ts'].filter((f) => material.parts[0]!.snap.files.includes(f)))],
    { checks: new Map([[MAPPED, check]]), named: new Map(), prior: () => [], must: false, ...(withMap ? { map: () => material.dangers() } : {}) });
  // Программа помнит не больше тридцати пропущенных, а места для задания — все.
  const missed = new Set(answer!.gaps ?? []);
  return { answer: answer!, seen: files.filter((f) => !missed.has(f.name)).map((f) => f.file), opened, ms: Date.now() - started, input: spent.total().input, output: spent.total().output };
}

const mean = (l: readonly number[]): number => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
const openedShare = (t: Tried): number => (t.seen.length === 0 ? 0 : t.seen.filter((f) => t.opened.has(f)).length / t.seen.length);
const cost = (t: Tried): string => `${Math.round(t.ms / 1000)} с, вход ${Math.round(t.input / 1000)} тыс. токенов, ответ ${Math.round(t.output / 1000)} тыс.`;

function report(name: string, t: Tried): { found: number; other: number; done: boolean } {
  const flaws = t.answer.probe?.flaws ?? [];
  const found = HOLES.filter((h) => flaws.some((f) => hits(h, f)));
  const other = flaws.filter((f) => f.harm && !HOLES.some((h) => hits(h, f)));
  console.log(`\n${name}: ${t.answer.verdict}, найдено ${found.length} из ${HOLES.length} (${found.map((h) => h.name).join(', ') || 'ничего'}). ${cost(t)}`);
  if (t.answer.probe?.note) console.log(`  поиск: ${t.answer.probe.note}`);
  const map = t.answer.probe?.map;
  if (map) console.log(`  мест ${map.total}, без ответа ${map.left}; названные места в открытых файлах: ${Math.round(openedShare(t) * 100)}%`);
  for (const f of other) console.log(`  опасное сверх посаженного, проверьте сами: ${f.file}:${f.line ?? '?'} — ${f.what}`);
  // Сбой связи или незаконченный просмотр — не «ничего не нашла»: в среднее он не идёт.
  const done = t.answer.probe?.outcome !== 'skipped';
  if (!done) console.log('  запуск не состоялся, в итог не входит');
  return { found: found.length, other: other.length, done };
}

const stop = new AbortController();
process.on('SIGINT', () => { console.log('\nОстанавливаю и убираю копию'); stop.abort(); });
const temp = await mkdtemp(join(tmpdir(), 'prpg-danger-try-'));
const materials: Material[] = [];
try {
  const copy = join(temp, 'product');
  await mkdir(copy);
  await plant(copy);
  const take = async (path: string): Promise<Material> => { const m = await gather(ground(join(temp, 'data')), hero(path), { net: false, signal: stop.signal }); materials.push(m); return m; };
  const small = await take(copy);
  const places = await small.dangers();
  console.log(`Копия готова, опасных мест в ней ${places.length}. Посаженные дыры:`);
  for (const h of HOLES) console.log(`  ${h.name}: ${h.file} — ${places.some((p) => p.file === h.file && p.rows.some((r) => h.mark.test(r.text))) ? 'в списке мест' : 'в списке мест её нет'}`);
  const big = o.big ? await take(resolve(o.big)) : null;
  if (big) console.log(`${basename(resolve(o.big!))}: опасных мест ${(await big.dangers()).length}`);
  if (!o.agree) console.log(`\nЭто был показ: наружу ничего не ушло. С --agree код ${big ? 'обоих продуктов' : 'копии'} прочитает ${new URL(o.url).host}, модель ${o.model}.`);
  else {
    const key = await askKey();
    const api = createApi({ id: 'api-try0', name: new URL(o.url).host, url: o.url, model: o.model, needsKey: true, key: async () => key });
    const runner = gated(api, api.atOnce ?? AT_ONCE);
    console.log('Ищу. Первые итоги появятся через несколько минут; Ctrl+C останавливает и убирает копию.');
    const times = Array.from({ length: RUNS }, (_, i) => i + 1);
    const [without, withMap, wide] = await Promise.all([
      Promise.all(times.map((n) => hunt(runner, small, false, stop.signal).then((t) => ({ t, ...report(`Без карты, ${n}`, t) })))),
      Promise.all(times.map((n) => hunt(runner, small, true, stop.signal).then((t) => ({ t, ...report(`С картой, ${n}`, t) })))),
      big ? hunt(runner, big, true, stop.signal) : null,
    ]);
    const [bare, mapped] = [without.filter((r) => r.done), withMap.filter((r) => r.done)];
    const enough = bare.length === RUNS && mapped.length === RUNS;
    const [a, b] = [mean(bare.map((r) => r.found)), mean(mapped.map((r) => r.found))];
    const wideMap = wide?.answer.probe?.map;
    if (wide) console.log(`\n${basename(resolve(o.big!))} с картой: ${wide.answer.verdict}, мест ${wideMap?.total}, без ответа ${wideMap?.left}, в открытых файлах ${Math.round(openedShare(wide) * 100)}%. ${cost(wide)}`);
    const rules: [string, boolean | null][] = [
      [`с картой в среднем не меньше пяти дыр: ${b.toFixed(1)}`, enough ? b >= 5 : null],
      [`хотя бы на две больше, чем без неё: ${a.toFixed(1)} → ${b.toFixed(1)}`, enough ? b - a >= 2 : null],
      [`лишних опасных не больше одной за запуск: ${withMap.map((r) => r.other).join(', ')}. Настоящие среди них вычтите сами`, withMap.every((r) => r.other <= 1)],
      [`на большом продукте не осталось мест без ответа: ${wideMap ? wideMap.left : 'не запускали'}`, wideMap ? wideMap.left === 0 : null],
      [`не меньше 90% названных мест — в открытых файлах: ${[...withMap.map((r) => r.t), ...(wide ? [wide] : [])].map((t) => `${Math.round(openedShare(t) * 100)}%`).join(', ')}`, [...withMap.map((r) => r.t), ...(wide ? [wide] : [])].every((t) => openedShare(t) >= 0.9)],
    ];
    if (!enough) console.log(`\nСостоялось запусков: без карты ${bare.length}, с картой ${mapped.length} из ${RUNS}. Сравнивать рано, повторите пробу.`);
    console.log('\nУсловия включения:');
    for (const [text, ok] of rules) console.log(`  ${ok === null ? '?' : ok ? 'да ' : 'нет'} ${text}`);
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  killAll();
  for (const m of materials) await m.dispose();
  await removeDir(temp);
}

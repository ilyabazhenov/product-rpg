import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { STOPPED } from '../contract/api.ts';
import type { Attack, Effort, Hero, Trial, Work } from '../contract/state.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { NOTES, type Compared } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { kitFor, kitOf } from '../core/checks.ts';
import { ATTACK_SCHEMA, FormError, readAttacks, type AttackIdea } from '../core/form.ts';
import { isTest } from '../core/files.ts';
import { isMarked, mark } from '../core/marks.ts';
import type { Answer, Evidence, Stat, Verdict } from '../core/types.ts';
import { decimal, tagged } from '../lang/index.ts';
import { cloneDir, exists, inside, readText, realPath, removeDir } from '../platform/files.ts';
import { RunnerError } from '../runners/types.ts';
import { copyProject, copyWork, headOf, plainFiles, safePath } from '../sources/repo.ts';
import { Battle, install, objection, runTests, summarize, types, type Arena, type Clean, type Typed } from '../trial/battle.ts';
import { guessTests, type Setup } from '../trial/setup.ts';
import { apply } from './apply.ts';
import { meter, runId, type AskContext } from './assess.ts';
import { allow, busy, keepChoice, message, runnerOf, startJob, trialProgress, type Ctx, type Running } from './context.ts';
import { refreshCopies } from './download.ts';
import { gather, repoDir, repoOf, workPlace, type Material } from './material.ts';
import { ATTACK_SYSTEM, attackPrompt } from './prompts.ts';
import { begin, cutOf, finish } from './runs.ts';
import { answer, trialNotes, type Studied } from './study.ts';
import { paysOf } from './spend.ts';
import { W } from './words/index.ts';

export const FIGHT = 12;
/** Столько атак надо отбить. */
export const NEED = 10;
const PLAN_MS = 20 * 60_000;

/** Последний бой, где были удары: сорванное испытание прошлых не отменяет. */
export const lastFight = (h: Hero): Trial | undefined => h.trials.findLast((t) => t.attacks.length > 0);

export const trialsDir = (dataDir: string): string => join(dataDir, 'trials');

/** Место занято: файл на месте папки или наоборот. Полный диск и запрет сюда не входят, о них надо сказать. */
const SAME_NAME = new Set(['EISDIR', 'ENOTDIR', 'EEXIST']);

/** Источник, в котором лежат тесты, и команда, которой их запускают в самом проекте. */
export async function testsOf(c: Ctx, h: Hero): Promise<{ sourceId: string; setup: Setup } | null> {
  let first: { sourceId: string; setup: Setup } | null = null;
  for (const s of h.sources) {
    const repo = await repoOf(c, h.id, s);
    if (!(await exists(repo.dir))) continue;
    const bare = s.kind === 'repo';
    const list = repo.git ? await c.git.text(repo.dir, ['ls-tree', '-r', '--name-only', '-z', '--full-tree', repo.ref]) : null;
    const files = repo.git ? list?.split('\0').filter(Boolean).filter(safePath) ?? [] : await plainFiles(repo.dir);
    let setup: Setup;
    if (bare) {
      // В своей копии рабочих файлов нет: выписываем только описания пакетов.
      const tmp = join(trialsDir(c.dataDir), `look-${runId()}`);
      try {
        await mkdir(tmp, { recursive: true });
        for (const f of files.filter((x) => /(^|\/)package\.json$/.test(x)).sort((a, b) => a.split('/').length - b.split('/').length).slice(0, 30)) {
          const text = await c.git.text(repo.dir, ['show', '--no-textconv', `${repo.ref}:${f}`]);
          if (text === null) continue;
          // Имена, которые git различает, а диск Mac нет, вместе не лягут: второе пропустим. Корневое идёт первым.
          await mkdir(join(tmp, f, '..'), { recursive: true }).then(() => writeFile(join(tmp, f), text)).catch((e: NodeJS.ErrnoException) => { if (!SAME_NAME.has(e.code ?? '')) throw e; });
        }
        setup = await guessTests(tmp, files);
      } finally { await removeDir(tmp); }
    } else setup = await guessTests(repo.dir, files);
    first ??= { sourceId: s.id, setup };
    if (setup.command) return { sourceId: s.id, setup };
  }
  return first;
}

interface Field { arena: Arena; files: string[]; dispose(): Promise<void>; sourceId: string }

/** Копия проекта вне его папки. `work` — сделанная работа вместо последнего коммита. */
async function field(c: Ctx, h: Hero, r: Running, command: string, work: Work | null): Promise<Field> {
  const t = await testsOf(c, h);
  if (!t) throw new Error(W.fight.noFolder);
  const dir = join(trialsDir(c.dataDir), r.view.id);
  await mkdir(dir, { recursive: true });
  const dispose = (): Promise<void> => removeDir(dir);
  try {
    const source = h.sources.find((s) => s.id === t.sourceId)!;
    const to = join(dir, 'project');
    const place = work?.sourceId === source.id ? workPlace(c.dataDir, h.id, work) : undefined;
    let files: string[];
    if (place && !place.ref) {
      await copyWork(c.git, place.path, to, r.stop.signal);
      files = (await c.git.text(place.path, ['ls-files', '-z', '-co', '--exclude-standard']))?.split('\0').filter(Boolean).filter(safePath) ?? await plainFiles(to);
    } else files = await copyProject(c.git, await repoOf(c, h.id, source, place), to, r.stop.signal);
    let setup = await guessTests(to, files);
    if (setup.install && place && source.kind === 'folder' && await borrow(source.path, to, setup, r)) setup = await guessTests(to, files);
    // Без своего хранилища git из тестов искал бы чужое в папках выше.
    const arena: Arena = { dir: to, env: { ...await c.programs.env(), GIT_CEILING_DIRECTORIES: (await realPath(dir)) ?? dir }, command, setup, signal: r.stop.signal, onLine: (l) => trialProgress(c, r, { log: hideSecrets(l).slice(0, 160) }) };
    return { arena, files, dispose, sourceId: source.id };
  } catch (e) { await dispose(); throw e; }
}

const PINS = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock'];
/** У рабочей копии своих библиотек обычно нет. Описание пакетов то же — берём из основной папки, ставить заново незачем. */
async function borrow(from: string, to: string, setup: Setup, r: Running): Promise<boolean> {
  const dirs = [...new Set(['', ...setup.packages.map((p) => p.dir)])];
  for (const d of dirs) for (const f of PINS) if (await readText(join(from, d, f), 30_000_000) !== await readText(join(to, d, f), 30_000_000)) return false;
  let took = false;
  for (const d of dirs) {
    // Папка пакета в работе бывает ссылкой: библиотеки легли бы по ней в чужую папку.
    const place = await inside(to, d);
    if (!place) continue;
    const [own, copy] = [join(from, d, 'node_modules'), join(place, 'node_modules')];
    if (await exists(copy) || !(await exists(own))) continue;
    await cloneDir(own, copy, r.stop.signal);
    took = true;
  }
  return took;
}

async function prepareLibraries(c: Ctx, r: Running, f: Field, command: string | null): Promise<void> {
  const need = f.arena.setup.install;
  if (!need) return;
  if (!command) throw new Error(W.fight.noConsent(need));
  trialProgress(c, r, { phase: 'install' });
  const i = await install(f.arena, command);
  if (i.code !== 0) throw new Error(W.fight.noLibraries(need, i.tail.split('\n').filter((l) => l.trim()).slice(-2).join(' ').slice(0, 300)));
}

const measured = (command: string, output: string): Evidence => ({ kind: 'measure', command, output, status: 'verified', date: new Date().toISOString().slice(0, 10) });
/** Условия испытания одни у всех типов: их задаёт запуск, а не чтение. */
const given = (id: string, verdict: Verdict, why: string, evidence: Evidence[]): Answer => ({ id, verdict, why, evidence, judge: { by: 'trial' }, at: new Date().toISOString(), checkVersion: kitOf('app').get(id)!.version, ...tagged() });
const seconds = (ms: number): string => (ms < 90_000 ? W.fight.seconds(Math.max(1, Math.round(ms / 1000))) : W.fight.minutes(decimal((ms / 60_000).toFixed(1))));

/** По этим словам видно, что прошлая проверка находила ошибки типов. */
const BAD_TYPES = mark('badTypes');
const some = (l: readonly string[]): string => `${l.slice(0, 3).join(', ')}${l.length > 3 ? W.fight.more(l.length - 3) : ''}`;

/** Три чистых запуска и проверка типов — одна проверка. `files` — файлы проекта: по ним видно, есть ли тесты вообще. */
export function cleanAnswer(command: string, c: Clean, t: Typed | null, files: readonly string[]): Answer {
  const ev = [measured(W.fight.thrice(command), W.fight.runs(c.total, c.broken.slice(0, 5).join(', ') || W.fight.none, c.flaky.slice(0, 5).join(', ') || W.fight.none, seconds(c.ms)))];
  if (c.refused && c.empty && !files.some(isTest)) return given('К1', 'no', W.fight.noTests, ev);
  // Запустить не вышло — о тестах ничего не известно; «нет» только за названные упавшие.
  if (c.refused) return given('К1', 'unknown', c.refused, ev);
  if (t?.command) ev.push(measured(t.command, t.output));
  const bad = [c.broken.length > 0 ? W.fight.broken(some(c.broken)) : '', c.flaky.length > 0 ? W.fight.flaky(some(c.flaky)) : '', t?.ok === false ? BAD_TYPES : ''].filter(Boolean);
  if (bad.length > 0) return given('К1', 'no', bad.join('. '), ev);
  // Команда названа, а не сработала. Команды нет — судим по тестам.
  if (t?.ok === null && t.command) return given('К1', 'unknown', W.fight.noTypes, ev);
  return given('К1', 'yes', W.fight.passed(c.total, t?.ok === true), ev);
}

const counted = (attacks: readonly Attack[]): { blocked: number; missed: number } =>
  ({ blocked: attacks.filter((a) => a.outcome === 'blocked').length, missed: attacks.filter((a) => a.outcome === 'missed').length });

/** Оспоренная атака из счёта уходит, но итог не портит: место в бою за ней остаётся. */
export function battleAnswer(attacks: readonly Attack[]): Answer {
  const { blocked, missed } = counted(attacks);
  const disputed = attacks.filter((a) => a.outcome === 'disputed').length;
  const ev = [measured(W.fight.how, attacks.filter((a) => a.outcome === 'blocked' || a.outcome === 'missed').map((a) => W.fight[a.outcome === 'blocked' ? 'seen' : 'unseen'](a.title, a.file)).join('\n'))];
  if (blocked + missed + disputed >= FIGHT && blocked >= NEED && missed <= FIGHT - NEED) return given('К6', 'yes', W.fight.held(blocked, blocked + missed), ev);
  if (missed > FIGHT - NEED) return given('К6', 'no', W.fight.pierced(missed, blocked + missed), ev);
  return given('К6', 'unknown', W.fight.short(blocked + missed, FIGHT), ev);
}

async function cleanRuns(c: Ctx, r: Running, f: Field, n: number): Promise<Clean> {
  const runs = [];
  for (let i = 0; i < n; i += 1) {
    trialProgress(c, r, { phase: 'clean', clean: i });
    runs.push(await runTests(f.arena));
    if (r.stop.signal.aborted) throw new Error(STOPPED);
    // Не запустились с первого раза — повторять незачем.
    if (i === 0 && summarize(runs).refused) break;
  }
  trialProgress(c, r, { clean: runs.length });
  return summarize(runs);
}

/** Падают и без проверки типов — искать дальше незачем. */
async function typesOf(c: Ctx, r: Running, f: Field, clean: Clean): Promise<Typed | null> {
  if (clean.refused || clean.broken.length > 0) return null;
  trialProgress(c, r, { phase: 'extras' });
  const t = await types(f.arena, f.files);
  if (r.stop.signal.aborted) throw new Error(STOPPED);
  return t;
}

/** Атаки от исполнителя, уже проверенные: место есть, оно одно, раньше не было. */
async function ideas(x: AskContext, f: Field, count: number, used: Set<string>): Promise<AttackIdea[]> {
  const run = runId();
  const sub = x.material.parts.find((p) => p.source.id === f.sourceId)?.sub ?? '';
  const ask = async (): Promise<AttackIdea[]> => {
    const reply = await x.runner.ask({
      dir: x.material.dir, system: ATTACK_SYSTEM, schema: ATTACK_SCHEMA, model: x.by.model, effort: x.by.effort, timeoutMs: PLAN_MS, signal: x.signal,
      prompt: attackPrompt(x.material.prompt(run), count, [...used].map((u) => u.split('\n')[0]!)),
    });
    return readAttacks(reply.json, run);
  };
  // Ответ не по форме стоит одного повтора, как и в оценке.
  const got = await ask().catch((e: unknown) => {
    if (x.signal.aborted || !(e instanceof FormError || (e instanceof RunnerError && e.kind === 'format'))) throw e;
    return ask();
  });
  const list: AttackIdea[] = [];
  for (const raw of got) {
    const a = sub && raw.file.startsWith(`${sub}/`) ? { ...raw, file: raw.file.slice(sub.length + 1) } : raw;
    // Место с секретом пришлось бы хранить и показывать: такая атака не годится.
    if (hideSecrets(a.before) !== a.before || hideSecrets(a.after) !== a.after || await objection(f.arena.dir, a, used)) continue;
    used.add(`${a.file}\n${a.before.trim()}`);
    list.push(a);
  }
  return list;
}

const toAttack = (trial: Trial, a: AttackIdea, v: { outcome: Attack['outcome']; by: string | null }): Attack => ({ id: `${trial.id}-${trial.attacks.length + 1}`, title: hideSecrets(a.title), file: a.file, before: a.before, after: a.after, outcome: v.outcome, by: v.by && hideSecrets(v.by) });

export function startTrial(c: Ctx, h: Hero, bet: number, tests: { command: string; install: string | null }, by: Effort, agreed: boolean): void {
  if (kitOf(h.type).of('tst').length === 0) throw new Error(W.fight.typeless);
  if (!Number.isInteger(bet) || bet < 0 || bet > FIGHT) throw new Error(W.fight.bet);
  const command = tests.command.trim();
  if (!command || command.length > 500 || command.includes('\n')) throw new Error(W.fight.command);
  allow(c, h, by, agreed);
  startJob(c, 'trial', h.id, by, [], (r) => fight(c, h, bet, command, tests.install, by, r));
}

/** Коммиты, по которым идёт бой: незакоммиченное в нём не участвует. null — есть папка без git. */
async function headsNow(c: Ctx, h: Hero): Promise<Record<string, string> | null> {
  const list = await Promise.all(h.sources.map(async (s) => { const repo = await repoOf(c, h.id, s); return [s.id, repo.git ? (await headOf(c.git, repo).catch(() => null))?.hash : undefined] as const; }));
  return list.every(([, x]) => x) ? Object.fromEntries(list) as Record<string, string> : null;
}

/** Проверки прошлого боя, если код с тех пор сменился: тот же код мог пройти испытание лучше и сам по себе. */
function fresh(h: Hero, heads: Record<string, string> | null): Set<string> {
  return new Set(kitOf(h.type).of('tst').filter((k) => k.by === 'trial' && !k.reads).map((k) => k.id).filter((id) => {
    const was = ofProgram(h.answers[id]);
    if (!was?.base || was.verdict === 'unknown' || !heads) return false;
    return Object.keys({ ...was.base, ...heads }).some((s) => was.base![s] !== heads[s]);
  }));
}

async function fight(c: Ctx, h: Hero, bet: number, command: string, libs: string | null, by: Effort, r: Running): Promise<void> {
  const started = Date.now();
  const log = begin(h, r, 'trial', paysOf(c, by));
  const trial: Trial = { id: r.view.id, at: new Date(started).toISOString(), bet, command, attacks: [], tests: 0, flaky: [], broken: [], ms: 0, oneRunMs: 0, by, spares: [] };
  h.testCommand = command; h.testConsent = command; h.testInstall = libs;
  c.settings.last = by;
  await Promise.all([c.save(h), keepChoice(c)]);
  let f: Field | null = null;
  let m: Material | null = null;
  const spent = meter();
  const answers: Answer[] = [];
  /** По каким коммитам шёл бой; null — не узнали. */
  let heads: Record<string, string> | null = null;
  let seen: Map<string, Compared> | undefined;
  // Чтение тестов идёт рядом: бой сорвался — оно уходит вместе с ним.
  const aside = new AbortController();
  let reading: ReturnType<typeof read> | null = null;
  trialProgress(c, r, { phase: 'copy', bet });
  try {
    await refreshCopies(c, h, r);
    heads = await headsNow(c, h);
    f = await field(c, h, r, command, null);
    await prepareLibraries(c, r, f, libs);
    const clean = await cleanRuns(c, r, f, 3);
    Object.assign(trial, { tests: clean.total, flaky: clean.flaky, broken: clean.broken, oneRunMs: clean.ms });
    if (clean.refused || clean.broken.length > 0) {
      answers.push(cleanAnswer(command, clean, null, f.files));
      trial.refused = clean.refused ?? W.fight.already(clean.broken.slice(0, 5).join(', '));
      return;
    }
    let broke: { e: unknown } | null = null;
    try {
      trialProgress(c, r, { phase: 'plan' });
      m = await gather(c, h, { net: c.settings.net, notes: trialNotes(h, trial), signal: r.stop.signal });
      const x: AskContext = { runner: spent.of(runnerOf(c, by.runner)), by, material: m, signal: r.stop.signal };
      // Чтение тестов идёт рядом с боем: процессор ему не нужен.
      reading = read(c, h, { ...x, signal: AbortSignal.any([r.stop.signal, aside.signal]) }, m);
      const used = new Set(h.trials.flatMap((t) => t.attacks.map((a) => `${a.file}\n${a.before.trim()}`)));
      let queue: AttackIdea[] = [];
      const battle = new Battle(f.arena, clean);
      for (let asked = 0; ;) {
        const { blocked, missed } = counted(trial.attacks);
        if (blocked + missed >= FIGHT) break;
        if (queue.length === 0) {
          if (asked === 2) break;
          trialProgress(c, r, { phase: 'plan', current: null });
          queue = await ideas(x, f, asked === 0 ? FIGHT + 6 : FIGHT - blocked - missed + 4, used);
          asked += 1;
          continue;
        }
        const a = queue.shift()!;
        trialProgress(c, r, { phase: 'fight', current: { title: a.title, file: a.file } });
        const v = await battle.attack(a);
        if (r.stop.signal.aborted) throw new Error(STOPPED);
        trial.attacks.push(toAttack(trial, a, v));
        trialProgress(c, r, { attacks: [...trial.attacks], current: null });
      }
      trial.spares = queue.slice(0, 6);
      answers.push(battleAnswer(trial.attacks));
      const done = await reading;
      if (done.error) trial.unread = hideSecrets(done.error);
      answers.push(...done.answers);
      seen = done.seen;
    } catch (e) {
      if (r.stop.signal.aborted) throw e;
      broke = { e };
    }
    // Только после боя: проверка типов может записать собранные файлы рядом с кодом, и тесты возьмут их вместо сломанного.
    answers.push(cleanAnswer(command, clean, await typesOf(c, r, f, clean), f.files));
    if (broke) throw broke.e;
  } catch (e) {
    if (r.stop.signal.aborted) { answers.length = 0; return; }
    trial.refused = message(e);
  } finally {
    aside.abort();
    await reading;
    if (!r.stop.signal.aborted) {
      trial.ms = Date.now() - started;
      // Итог боя попадает в уровень, только если бой был.
      apply(h, answers.map((a) => (a.judge.by === 'trial' ? { ...a, base: heads } : a)), { scene: true, note: NOTES.trial, title: 'Испытание', seen, run: r.view.id, mine: fresh(h, heads) });
      if (trial.refused) trial.refused = hideSecrets(trial.refused);
      h.trials = [...h.trials, trial];
    }
    // Остановленный бой уровня не даёт, но за атаки уже заплачено.
    const judged: Stat[] = r.stop.signal.aborted || answers.length === 0 ? [] : ['tst'];
    const { blocked, missed } = counted(trial.attacks);
    finish(h, log, cutOf(r) ?? (trial.refused ? { how: 'failed', why: trial.refused } : { how: 'done' }), { stats: judged, ...(blocked + missed > 0 ? { score: { hit: blocked, of: blocked + missed } } : {}), ...spent.total() });
    await Promise.all([m?.dispose(), f?.dispose()]);
    await c.save(h);
  }
}

/** Проверки, где ответ даёт чтение тестов, а не запуск. Сбой чтения бой не отменяет, а прочитанное до него остаётся. */
async function read(c: Ctx, h: Hero, x: AskContext, m: Material): Promise<{ answers: Answer[]; seen: Map<string, Compared>; error: string | null }> {
  const got: { answers: Answer[]; seen: Map<string, Compared> } = { answers: [], seen: new Map() };
  const take = (a: Studied): void => { got.answers.push(...a.answers); for (const [id, s] of a.seen) got.seen.set(id, s); };
  try {
    const tst = await answer(c, h, 'tst', kitFor(h).asks('tst').filter((k) => k.reads || k.by === 'program').map((k) => k.id), x, m);
    take(tst);
    if (tst.summary) h.summaries.tst = hideSecrets(tst.summary);
    // «Архитектуру» могли выключить: о ней тогда не спрашиваем.
    if (kitFor(h).get('А2')) take(await answer(c, h, 'arc', ['А2'], x, m));
    return { ...got, error: null };
  } catch (e) {
    return { ...got, error: e instanceof RunnerError && e.kind === 'stopped' ? null : message(e) };
  }
}

/** Повтор одной атаки на сделанной работе: отбита ли теперь. */
export async function replay(c: Ctx, h: Hero, r: Running, attack: AttackIdea, work: Work | null): Promise<{ outcome: Attack['outcome']; by: string | null }> {
  const command = h.testConsent;
  if (!command) throw new Error(W.fight.first);
  trialProgress(c, r, { phase: 'copy' });
  const f = await field(c, h, r, command, work);
  try {
    await prepareLibraries(c, r, f, h.testInstall);
    const clean = await cleanRuns(c, r, f, 1);
    if (clean.refused) return { outcome: 'invalid', by: clean.refused };
    if (clean.broken.length > 0) return { outcome: 'invalid', by: W.fight.alone(clean.broken.slice(0, 3).join(', ')) };
    const no = await objection(f.arena.dir, attack, new Set());
    if (no) return { outcome: 'invalid', by: W.fight.moved(no) };
    trialProgress(c, r, { phase: 'fight', current: { title: attack.title, file: attack.file } });
    return await new Battle(f.arena, clean).attack(attack);
  } finally { await f.dispose(); }
}

/** Проверки «Тестов», которые решает запуск, без боя. */
export async function rerun(c: Ctx, h: Hero, r: Running, ids: readonly string[], work: Work | null): Promise<Answer[]> {
  const command = h.testConsent;
  if (!command) throw new Error(W.fight.needsTrial);
  const f = await field(c, h, r, command, work);
  try {
    await prepareLibraries(c, r, f, h.testInstall);
    const clean = await cleanRuns(c, r, f, 3);
    const t = await typesOf(c, r, f, clean);
    const a = cleanAnswer(command, clean, t, f.files);
    // Раньше ошибки типов были: «проверять нечем» после этого — не сделанное задание.
    const lost = a.verdict === 'yes' && !t?.ok && isMarked('badTypes', ofProgram(h.answers['К1'])?.why);
    return [lost ? given('К1', 'unknown', W.fight.lostTypes, a.evidence) : a].filter((x) => ids.includes(x.id));
  } finally { await f.dispose(); }
}

/** Столько запусков программы пробуем довести замену: если закрывает программу она сама, иначе это повторялось бы каждый раз. */
const TRIES = 3;

/** Замены больше не будет: К6 считаем по тем атакам, что есть. */
function recount(h: Hero, t: Trial): void {
  delete t.replacing;
  const { base } = h.answers['К6'] ?? {};
  apply(h, [{ ...battleAnswer(t.attacks), ...(base === undefined ? {} : { base }) }], { scene: false, note: 'Атаку оспорили', title: '', said: 'said' });
}

/** Оспоренную атаку заменяет запасная; запасных нет — считаем по оставшимся. Остановили — запасная ждёт дальше. */
async function replace(c: Ctx, h: Hero, r: Running, t: Trial): Promise<void> {
  while (t.replacing! <= TRIES && t.spares.length > 0 && !r.stop.signal.aborted) {
    const next = t.spares.shift()!;
    const v = await replay(c, h, r, next, null).catch((e: unknown) => ({ outcome: 'invalid' as const, by: message(e) }));
    if (r.stop.signal.aborted) { t.spares.unshift(next); break; }
    t.attacks.push(toAttack(t, next, v));
    if (v.outcome !== 'invalid') break;
  }
  // Остановил не человек, а закрытие программы: пометка остаётся, и замену доведём после запуска.
  if (!r.stop.signal.aborted || r.view.stopping) recount(h, t);
  await c.save(h);
}

export function dispute(c: Ctx, h: Hero, attackId: string): void {
  const t = lastFight(h);
  const a = t?.attacks.find((x) => x.id === attackId);
  if (!t || !a || a.outcome !== 'missed') throw new Error(W.fight.onlyMissed);
  startJob(c, 'trial', h.id, t.by, [], async (r) => {
    trialProgress(c, r, { phase: 'fight', bet: t.bet });
    a.outcome = 'disputed';
    a.by = W.fight.disputed;
    t.replacing = 1;
    await c.save(h);
    await replace(c, h, r, t);
  });
}

/** Прошлый запуск закрыли посреди замены: доводим её. Герой занят, папки нет на месте или копия с GitHub ещё не загружена — ждём, иначе запасные пропали бы зря. Согласия на запуск тестов больше нет — считаем без замены. `open` — программа ещё не закрывается. */
export async function finishReplacing(c: Ctx, h: Hero, open: () => boolean = () => true): Promise<void> {
  const t = lastFight(h);
  if (!t || typeof t.replacing !== 'number' || busy(c, h.id)) return;
  if (!h.testConsent) { recount(h, t); await c.save(h); return; }
  const here = await Promise.all(h.sources.map((s) => (s.kind === 'folder' ? exists(s.path) : s.fetchedAt !== null && exists(repoDir(c.dataDir, h.id, s.id)))));
  if (!here.every(Boolean) || !open() || busy(c, h.id) || c.heroes.get(h.id) !== h || t.replacing === undefined) return;
  startJob(c, 'trial', h.id, t.by, [], async (r) => {
    r.view.note = W.fight.goOn;
    trialProgress(c, r, { phase: 'fight', bet: t.bet });
    t.replacing! += 1;
    await c.save(h);
    await replace(c, h, r, t);
  });
}

/** Пробитые атаки последнего боя, которые ещё не закрыли тестом. */
export const openAttacks = (h: Hero): Attack[] => lastFight(h)?.attacks.filter((a) => a.outcome === 'missed' && !a.defended) ?? [];

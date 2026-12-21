import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Attack, Effort, Hero, Trial, Work } from '../contract/state.ts';
import { hideSecrets } from '../facts/secrets.ts';
import type { Compared } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { checkById, checksOf } from '../core/checks.ts';
import { ATTACK_SCHEMA, FormError, readAttacks, type AttackIdea } from '../core/form.ts';
import { isTest } from '../core/files.ts';
import type { Answer, Evidence, Stat, Verdict } from '../core/types.ts';
import { cloneDir, exists, readText, removeDir } from '../platform/files.ts';
import { RunnerError } from '../runners/types.ts';
import { copyProject, copyWork, plainFiles } from '../sources/repo.ts';
import { Battle, coverage, install, objection, runTests, summarize, types, type Arena, type Clean, type Extra, type Typed } from '../trial/battle.ts';
import { guessTests, type Setup } from '../trial/setup.ts';
import { apply } from './apply.ts';
import { isFinal, meter, runId, type AskContext } from './assess.ts';
import { allow, message, runnerOf, startJob, trialProgress, type Ctx, type Running } from './context.ts';
import { refreshCopies } from './download.ts';
import { gather, repoOf, workPlace, type Material } from './material.ts';
import { ATTACK_SYSTEM, attackPrompt } from './prompts.ts';
import { answer, trialNotes } from './study.ts';

export const FIGHT = 12;
/** Столько атак надо отбить. */
export const NEED = 10;
const PLAN_MS = 20 * 60_000;

/** Последний бой, где были удары: сорванное испытание прошлых не отменяет. */
export const lastFight = (h: Hero): Trial | undefined => h.trials.findLast((t) => t.attacks.length > 0);

export const trialsDir = (dataDir: string): string => join(dataDir, 'trials');

/** Источник, в котором лежат тесты, и команда, которой их запускают в самом проекте. */
export async function testsOf(c: Ctx, h: Hero): Promise<{ sourceId: string; setup: Setup } | null> {
  let first: { sourceId: string; setup: Setup } | null = null;
  for (const s of h.sources) {
    const repo = await repoOf(c, h.id, s);
    if (!(await exists(repo.dir))) continue;
    const bare = s.kind === 'repo';
    const list = repo.git ? await c.git.text(repo.dir, ['ls-tree', '-r', '--name-only', '-z', '--full-tree', repo.ref]) : null;
    const files = repo.git ? list?.split('\0').filter(Boolean) ?? [] : await plainFiles(repo.dir);
    let setup: Setup;
    if (bare) {
      // В своей копии рабочих файлов нет: выписываем только описания пакетов.
      const tmp = join(trialsDir(c.dataDir), `look-${runId()}`);
      try {
        await mkdir(tmp, { recursive: true });
        for (const f of files.filter((x) => /(^|\/)package\.json$/.test(x)).slice(0, 30)) {
          const text = await c.git.text(repo.dir, ['show', '--no-textconv', `${repo.ref}:${f}`]);
          if (text !== null) { await mkdir(join(tmp, f, '..'), { recursive: true }); await writeFile(join(tmp, f), text); }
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
  if (!t) throw new Error('У героя нет папки с кодом');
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
      files = (await c.git.text(place.path, ['ls-files', '-z', '-co', '--exclude-standard']))?.split('\0').filter(Boolean) ?? await plainFiles(to);
    } else files = await copyProject(c.git, await repoOf(c, h.id, source, place), to, r.stop.signal);
    let setup = await guessTests(to, files);
    if (setup.install && place && source.kind === 'folder' && await borrow(source.path, to, setup, r)) setup = await guessTests(to, files);
    const arena: Arena = { dir: to, env: await c.programs.env(), command, setup, signal: r.stop.signal, onLine: (l) => trialProgress(c, r, { log: hideSecrets(l).slice(0, 160) }) };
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
    const [own, copy] = [join(from, d, 'node_modules'), join(to, d, 'node_modules')];
    if (await exists(copy) || !(await exists(own))) continue;
    await cloneDir(own, copy, r.stop.signal);
    took = true;
  }
  return took;
}

async function prepareLibraries(c: Ctx, r: Running, f: Field, command: string | null): Promise<void> {
  const need = f.arena.setup.install;
  if (!need) return;
  if (!command) throw new Error(`В проверяемой копии нет библиотек, а на их установку нет вашего согласия. Выполните в ней сами: ${need} — и проверьте снова`);
  trialProgress(c, r, { phase: 'install' });
  const i = await install(f.arena, command);
  if (i.code !== 0) throw new Error(`Библиотеки не установились: ${i.tail.split('\n').filter((l) => l.trim()).slice(-2).join(' ').slice(0, 300)}`);
}

const measured = (command: string, output: string): Evidence => ({ kind: 'measure', command, output, status: 'verified', date: new Date().toISOString().slice(0, 10) });
const given = (id: string, verdict: Verdict, why: string, evidence: Evidence[]): Answer => ({ id, verdict, why, evidence, judge: { by: 'trial' }, at: new Date().toISOString(), checkVersion: checkById(id)!.version });
const seconds = (ms: number): string => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} с` : `${(ms / 60_000).toFixed(1).replace('.', ',')} мин`);

/** Ответы, которые дают три чистых запуска. `files` — файлы проекта: по ним видно, есть ли тесты вообще. */
export function cleanAnswers(command: string, c: Clean, files: readonly string[]): Answer[] {
  const ev = [measured(`${command}, три раза`, `тестов ${c.total}; всегда падают: ${c.broken.slice(0, 5).join(', ') || 'нет'}; через раз: ${c.flaky.slice(0, 5).join(', ') || 'нет'}; один прогон ${seconds(c.ms)}`)];
  if (c.refused && c.empty && !files.some(isTest)) return [given('К1', 'no', 'В проекте нет ни одного теста', ev)];
  // Запустить не вышло — о тестах ничего не известно; «нет» только за названные упавшие.
  if (c.refused) return [given('К1', 'unknown', c.refused, ev)];
  return [
    given('К1', c.broken.length === 0 ? 'yes' : 'no', c.broken.length === 0 ? `Прошли все тесты: ${c.total}` : `Всегда падают тесты: ${c.broken.slice(0, 3).join(', ')}${c.broken.length > 3 ? ` и ещё ${c.broken.length - 3}` : ''}`, ev),
    given('К8', c.flaky.length === 0 ? 'yes' : 'no', c.flaky.length === 0 ? 'Три запуска подряд дали один итог' : `Падают через раз: ${c.flaky.slice(0, 3).join(', ')}`, ev),
    given('К10', c.ms <= 300_000 ? 'yes' : 'no', `Полный прогон идёт ${seconds(c.ms)}, предел 5 минут`, ev),
  ];
}
export function typesAnswer(t: Typed | null): Answer {
  if (!t) return given('Н2', 'na', 'В проекте нет языка с проверкой типов', []);
  if (t.ok === null) return given('Н2', 'unknown', t.command ? 'Проверка типов не запустилась' : t.output, t.command ? [measured(t.command, t.output)] : []);
  return given('Н2', t.ok ? 'yes' : 'no', t.ok ? 'Проверка типов прошла без ошибок' : 'Проверка типов находит ошибки', [measured(t.command, t.output)]);
}
export function coverageAnswer(x: Extra | null): Answer {
  if (!x || x.share === null) return given('К3', 'unknown', x?.note ?? 'Для этих тестов покрытие мы пока не считаем', []);
  return given('К3', x.share >= 70 ? 'yes' : 'no', `Тесты выполняют ${x.share.toFixed(1).replace('.', ',')}% строк своего кода, нужно 70%`, [measured(x.command, `${x.covered} из ${x.lines} строк`)]);
}

const counted = (attacks: readonly Attack[]): { blocked: number; missed: number } =>
  ({ blocked: attacks.filter((a) => a.outcome === 'blocked').length, missed: attacks.filter((a) => a.outcome === 'missed').length });

/** Оспоренная атака из счёта уходит, но итог не портит: место в бою за ней остаётся. */
export function battleAnswer(attacks: readonly Attack[]): Answer {
  const { blocked, missed } = counted(attacks);
  const disputed = attacks.filter((a) => a.outcome === 'disputed').length;
  const ev = [measured('намеренные ошибки в копии проекта, по одной', attacks.filter((a) => a.outcome === 'blocked' || a.outcome === 'missed').map((a) => `${a.outcome === 'blocked' ? 'замечена' : 'НЕ замечена'}: ${a.title} (${a.file})`).join('\n'))];
  if (blocked + missed + disputed >= FIGHT && blocked >= NEED && missed <= FIGHT - NEED) return given('К6', 'yes', `Тесты заметили ${blocked} ошибок из ${blocked + missed}`, ev);
  if (missed > FIGHT - NEED) return given('К6', 'no', `Тесты не заметили ${missed} ошибок из ${blocked + missed}, можно пропустить не больше двух`, ev);
  return given('К6', 'unknown', `Удалось провести только ${blocked + missed} атак из ${FIGHT}`, ev);
}

async function cleanRuns(c: Ctx, r: Running, f: Field, n: number): Promise<Clean> {
  const runs = [];
  for (let i = 0; i < n; i += 1) {
    trialProgress(c, r, { phase: 'clean', clean: i });
    runs.push(await runTests(f.arena));
    if (r.stop.signal.aborted) throw new Error('Остановлено');
    // Не запустились с первого раза — повторять незачем.
    if (i === 0 && summarize(runs).refused) break;
  }
  trialProgress(c, r, { clean: runs.length });
  return summarize(runs);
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
  if (h.type !== 'app') throw new Error('Испытаний для этого типа пока нет');
  if (!Number.isInteger(bet) || bet < 0 || bet > FIGHT) throw new Error('Ставка — от 0 до 12');
  const command = tests.command.trim();
  if (!command || command.length > 500 || command.includes('\n')) throw new Error('Впишите команду тестов одной строкой');
  allow(c, h, by, agreed);
  startJob(c, 'trial', h.id, by, [], (r) => fight(c, h, bet, command, tests.install, by, r));
}

async function fight(c: Ctx, h: Hero, bet: number, command: string, libs: string | null, by: Effort, r: Running): Promise<void> {
  const started = Date.now();
  const trial: Trial = { id: r.view.id, at: new Date(started).toISOString(), bet, command, attacks: [], tests: 0, flaky: [], broken: [], ms: 0, oneRunMs: 0, coverage: null, by, spares: [] };
  h.testCommand = command; h.testConsent = command; h.testInstall = libs;
  c.settings.last = by;
  await Promise.all([c.save(h), c.store.saveSettings(c.settings)]);
  let f: Field | null = null;
  let m: Material | null = null;
  const spent = meter();
  const answers: Answer[] = [];
  let seen: Map<string, Compared> | undefined;
  // Чтение тестов идёт рядом: бой сорвался — оно уходит вместе с ним.
  const aside = new AbortController();
  let reading: ReturnType<typeof read> | null = null;
  trialProgress(c, r, { phase: 'copy', bet });
  try {
    await refreshCopies(c, h, r);
    f = await field(c, h, r, command, null);
    await prepareLibraries(c, r, f, libs);
    const clean = await cleanRuns(c, r, f, 3);
    Object.assign(trial, { tests: clean.total, flaky: clean.flaky, broken: clean.broken, oneRunMs: clean.ms });
    answers.push(...cleanAnswers(command, clean, f.files));
    if (clean.refused || clean.broken.length > 0) {
      trial.refused = clean.refused ?? `Тесты падают и без наших ошибок: ${clean.broken.slice(0, 5).join(', ')}`;
      return;
    }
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
      if (r.stop.signal.aborted) throw new Error('Остановлено');
      trial.attacks.push(toAttack(trial, a, v));
      trialProgress(c, r, { attacks: [...trial.attacks], current: null });
    }
    trial.spares = queue.slice(0, 6);
    answers.push(battleAnswer(trial.attacks));
    trialProgress(c, r, { phase: 'extras' });
    const t = await types(f.arena, f.files);
    answers.push(typesAnswer(t));
    const cov = await coverage(f.arena, clean.ms * 6, join(f.arena.dir, '..', 'coverage'));
    trial.coverage = cov?.share ?? null;
    answers.push(coverageAnswer(cov));
    const done = await reading;
    answers.push(...done.answers);
    seen = done.seen;
  } catch (e) {
    if (r.stop.signal.aborted) { answers.length = 0; return; }
    trial.refused = message(e);
  } finally {
    aside.abort();
    await reading;
    await Promise.all([m?.dispose(), f?.dispose()]);
    if (!r.stop.signal.aborted) {
      trial.ms = Date.now() - started;
      // Итог боя попадает в уровень, только если бой был.
      apply(h, answers, { scene: true, note: 'Испытание', title: 'Испытание', seen });
      if (trial.refused) trial.refused = hideSecrets(trial.refused);
      h.trials = [...h.trials, trial].slice(-20);
    }
    // Остановленный бой уровня не даёт, но за атаки уже заплачено.
    const judged: Stat[] = r.stop.signal.aborted || answers.length === 0 ? [] : ['tst'];
    if (judged.length > 0 || spent.any()) h.runs.push({ id: r.view.id, reason: 'trial', at: trial.at, ms: Date.now() - started, by, stats: judged, ...spent.total() });
    await c.save(h);
  }
}

/** Проверки, где ответ даёт чтение тестов, а не запуск. Сбой чтения бой не отменяет. */
async function read(c: Ctx, h: Hero, x: AskContext, m: Material): Promise<{ answers: Answer[]; seen: Map<string, Compared>; error: string | null }> {
  try {
    const tst = await answer(c, h, 'tst', checksOf('tst').filter((k) => k.reads || k.by === 'program').map((k) => k.id), x, m);
    const arc = await answer(c, h, 'arc', ['А2'], x, m);
    if (tst.summary) h.summaries.tst = hideSecrets(tst.summary);
    return { answers: [...tst.answers, ...arc.answers], seen: new Map([...tst.seen, ...arc.seen]), error: null };
  } catch (e) {
    if (e instanceof RunnerError && e.kind === 'stopped') return { answers: [], seen: new Map(), error: null };
    return { answers: [], seen: new Map(), error: isFinal(e) ? e.message : message(e) };
  }
}

/** Повтор одной атаки на сделанной работе: отбита ли теперь. */
export async function replay(c: Ctx, h: Hero, r: Running, attack: AttackIdea, work: Work | null): Promise<{ outcome: Attack['outcome']; by: string | null }> {
  const command = h.testConsent;
  if (!command) throw new Error('Сначала проведите испытание');
  trialProgress(c, r, { phase: 'copy' });
  const f = await field(c, h, r, command, work);
  try {
    await prepareLibraries(c, r, f, h.testInstall);
    const clean = await cleanRuns(c, r, f, 1);
    if (clean.refused) return { outcome: 'invalid', by: clean.refused };
    if (clean.broken.length > 0) return { outcome: 'invalid', by: `Тесты падают и без ошибки: ${clean.broken.slice(0, 3).join(', ')}` };
    const no = await objection(f.arena.dir, attack, new Set());
    if (no) return { outcome: 'invalid', by: `${no}: код с тех пор изменился. Проведите новое испытание` };
    trialProgress(c, r, { phase: 'fight', current: { title: attack.title, file: attack.file } });
    return await new Battle(f.arena, clean).attack(attack);
  } finally { await f.dispose(); }
}

/** Проверки «Тестов», которые решает запуск, без боя. */
export async function rerun(c: Ctx, h: Hero, r: Running, ids: readonly string[], work: Work | null): Promise<Answer[]> {
  const command = h.testConsent;
  if (!command) throw new Error('Эту проверку подтверждает запуск тестов. Сначала проведите испытание');
  const f = await field(c, h, r, command, work);
  try {
    await prepareLibraries(c, r, f, h.testInstall);
    const out: Answer[] = [];
    if (ids.some((id) => id === 'К1' || id === 'К8' || id === 'К10')) out.push(...cleanAnswers(command, await cleanRuns(c, r, f, 3), f.files));
    trialProgress(c, r, { phase: 'extras' });
    if (ids.includes('Н2')) {
      const t = typesAnswer(await types(f.arena, f.files));
      // Раньше ошибки типов были: «проверять нечего» после этого — не сделанное задание.
      out.push(t.verdict === 'na' && ofProgram(h.answers['Н2'])?.verdict === 'no' ? given('Н2', 'unknown', 'Не нашли, чем проверить типы, хотя раньше проверка находила ошибки', []) : t);
    }
    if (ids.includes('К3')) out.push(coverageAnswer(await coverage(f.arena, 0, join(f.arena.dir, '..', 'coverage'))));
    return out.filter((a) => ids.includes(a.id));
  } finally { await f.dispose(); }
}

/** Оспоренную атаку заменяет запасная; запасных нет — считаем по оставшимся. Остановили — запасная ждёт дальше. */
export function dispute(c: Ctx, h: Hero, attackId: string): void {
  const t = lastFight(h);
  const a = t?.attacks.find((x) => x.id === attackId);
  if (!t || !a || a.outcome !== 'missed') throw new Error('Оспорить можно только пробитую атаку последнего испытания');
  startJob(c, 'trial', h.id, t.by, [], async (r) => {
    trialProgress(c, r, { phase: 'fight', bet: t.bet });
    a.outcome = 'disputed';
    a.by = 'Вы решили, что эта ошибка ничего не меняет для пользователя';
    await c.save(h);
    while (t.spares.length > 0 && !r.stop.signal.aborted) {
      const next = t.spares.shift()!;
      const v = await replay(c, h, r, next, null).catch((e: unknown) => ({ outcome: 'invalid' as const, by: message(e) }));
      if (r.stop.signal.aborted) { t.spares.unshift(next); break; }
      t.attacks.push(toAttack(t, next, v));
      if (v.outcome !== 'invalid') break;
    }
    apply(h, [battleAnswer(t.attacks)], { scene: false, note: 'Атаку оспорили', title: '', said: 'said' });
    await c.save(h);
  });
}

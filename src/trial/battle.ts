import { readFile, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { isCode, isTest } from '../core/files.ts';
import type { AttackIdea } from '../core/form.ts';
import { inside } from '../platform/files.ts';
import { tryRun } from '../platform/process.ts';
import { parseTests, type Parsed } from './parse.ts';
import type { Package, Setup } from './setup.ts';

export interface TestRun extends Parsed { code: number; ms: number; stopped: 'signal' | 'timeout' | null; tail: string }

export interface Arena {
  /** Копия проекта: только в ней что-то меняется и запускается. */
  dir: string;
  env: Record<string, string>;
  command: string;
  setup: Setup;
  signal?: AbortSignal;
  onLine?: (line: string) => void;
}

/** Пользователь вписал свою команду: другие команды с тестами сами не запускаем, он мог обойти их намеренно. */
const own = (a: Arena): boolean => a.command !== a.setup.command;

const quote = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`;

async function shell(a: Arena, command: string, dir: string, timeoutMs: number): Promise<TestRun> {
  const bins = [join(dir, 'node_modules/.bin'), join(a.dir, 'node_modules/.bin')];
  const r = await tryRun('/bin/sh', ['-c', command], {
    cwd: dir, timeoutMs, keep: 4_000_000, ...(a.signal ? { signal: a.signal } : {}),
    env: { ...a.env, PATH: [...bins, a.env.PATH ?? ''].join(delimiter), CI: '1', NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb' },
    ...(a.onLine ? { onLine: (l: string) => a.onLine!(l) } : {}),
  });
  const text = `${r.stdout}\n${r.stderr}`;
  return { ...parseTests(text), code: r.code, ms: r.ms, stopped: r.stopped, tail: text.trim().slice(-1500) };
}

const LONG = 20 * 60_000;
export const runTests = (a: Arena, timeoutMs = LONG): Promise<TestRun> => shell(a, a.command, a.dir, timeoutMs);
export const install = (a: Arena, command: string): Promise<TestRun> => shell(a, command, a.dir, LONG);

export interface Clean {
  total: number;
  /** Падают всегда: боя не будет. */
  broken: string[];
  /** Падают через раз: в бою не участвуют. */
  flaky: string[];
  ms: number;
  /** Тесты не запустились: причина. */
  refused: string | null;
  /** Команда сработала, но тестов не увидела. */
  empty: boolean;
}

export function summarize(runs: readonly TestRun[]): Clean {
  const times = runs.map((r) => r.ms).sort((a, b) => a - b);
  const ms = times[Math.floor(times.length / 2)] ?? 0;
  const count = new Map<string, number>();
  for (const r of runs) for (const f of r.failed) count.set(f, (count.get(f) ?? 0) + 1);
  const total = Math.max(0, ...runs.map((r) => r.total ?? 0));
  const slow = runs.find((r) => r.stopped === 'timeout');
  const dead = runs.find((r) => r.failed.length === 0 && r.code !== 0);
  const refused = slow ? 'Тесты не закончились за 20 минут'
    : dead ? `Тесты не запустились: ${dead.broken ?? dead.tail.split('\n').filter((l) => l.trim()).slice(-3).join(' ').slice(0, 300)}`
      : total === 0 && count.size === 0 ? 'Команда прошла, но ни одного теста не видно' : null;
  return {
    total, ms, refused, empty: total === 0 && count.size === 0 && runs.length > 0 && runs.every((r) => r.code === 0 || /\bno tests?( files?)?( were)? found\b|\bcollected 0 items\b/i.test(r.tail)),
    broken: [...count].filter(([, n]) => n === runs.length).map(([f]) => f),
    flaky: [...count].filter(([, n]) => n < runs.length).map(([f]) => f),
  };
}

export type Verdict = { outcome: 'blocked' | 'missed' | 'invalid'; by: string | null; ms: number };

/** Почему атаку нельзя провести; null — можно. */
export async function objection(dir: string, idea: AttackIdea, used: ReadonlySet<string>): Promise<string | null> {
  if (!isCode(idea.file) || isTest(idea.file)) return 'Это не код программы';
  const path = await inside(dir, idea.file);
  if (!path) return 'Такого файла в проекте нет';
  if (used.has(`${idea.file}\n${idea.before.trim()}`)) return 'Это место уже проверяли';
  const text = await readFile(path, 'utf8').catch(() => '');
  const n = text.split(idea.before).length - 1;
  return n === 1 ? null : n === 0 ? 'Такого места в файле нет' : 'Место в файле не одно';
}

/** Тесты рядом с местом атаки: у vitest это отдельная команда, остальные запускаются целиком. */
function near(a: Arena, file: string): { command: string; dir: string } | null {
  if (own(a)) return null;
  const p = a.setup.packages.filter((x: Package) => x.dir === '' || file.startsWith(`${x.dir}/`)).sort((x, y) => y.dir.length - x.dir.length)[0];
  if (!p || !/\bvitest(\.mjs)?\s+run\s*$/.test(p.script)) return null;
  const local = p.dir ? file.slice(p.dir.length + 1) : file;
  return { command: p.script.replace(/\brun\s*$/, `related --run --passWithNoTests ${quote(local)}`), dir: join(a.dir, p.dir) };
}

export class Battle {
  private fast: boolean | null = null;
  private readonly a: Arena;
  private readonly clean: Clean;

  constructor(a: Arena, clean: Clean) { this.a = a; this.clean = clean; }

  private judge(r: TestRun): Verdict | null {
    if (r.stopped === 'timeout') return { outcome: 'invalid', by: 'Вышло время', ms: r.ms };
    const hit = r.failed.filter((f) => !this.clean.flaky.includes(f) && !/^[^>›]*\[\s*\S+\s*\]$/.test(f));
    if (r.broken && (hit.length === 0 || /SyntaxError|Transform failed|Parse failure|PARSE_ERROR|\.swift:\d+:\d+: error|build failed|could not compile|error TS/.test(r.broken))) return { outcome: 'invalid', by: 'Программа не собралась', ms: r.ms };
    if (hit[0]) return { outcome: 'blocked', by: hit[0].slice(0, 200), ms: r.ms };
    // Файл теста не загрузился, а ошибки сборки нет: поломка сработала при запуске.
    if (r.failed.some((f) => !this.clean.flaky.includes(f))) return { outcome: 'blocked', by: r.failed.find((f) => !this.clean.flaky.includes(f))!.slice(0, 200), ms: r.ms };
    if (r.code !== 0 && r.failed.length === 0) return { outcome: 'blocked', by: 'Команда тестов закончилась ошибкой', ms: r.ms };
    return null;
  }

  async attack(idea: AttackIdea): Promise<Verdict> {
    const path = await inside(this.a.dir, idea.file);
    if (!path) return { outcome: 'invalid', by: 'Такого файла в проекте нет', ms: 0 };
    const before = await readFile(path, 'utf8');
    const close = near(this.a, idea.file);
    const limit = Math.max(120_000, this.clean.ms * 4);
    if (close && this.fast === null) {
      // Короткой команде верим, только если без поломки она проходит.
      const r = await shell(this.a, close.command, close.dir, limit);
      this.fast = r.code === 0 && !r.broken;
    }
    try {
      await writeFile(path, before.replace(idea.before, () => idea.after));
      if (close && this.fast) {
        const r = await shell(this.a, close.command, close.dir, limit);
        const v = this.judge(r);
        if (v || r.stopped) return v ?? { outcome: 'invalid', by: 'Остановлено', ms: r.ms };
      }
      const r = await runTests(this.a, limit);
      return this.judge(r) ?? { outcome: r.stopped ? 'invalid' : 'missed', by: r.stopped ? 'Остановлено' : null, ms: r.ms };
    } finally { await writeFile(path, before); }
  }
}

export interface Extra { share: number | null; covered: number; lines: number; note: string | null; command: string }

/** Доля строк, которые выполняют тесты. */
export async function coverage(a: Arena, limit: number, out: string): Promise<Extra | null> {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  let covered = 0;
  let lines = 0;
  if (own(a)) return { share: null, covered: 0, lines: 0, note: 'Команда тестов ваша: покрытие считаем только по команде самого проекта', command: a.command };
  if (a.setup.swift) {
    const at = /^cd (\S+) && /.exec(a.command)?.[1];
    const dir = at ? join(a.dir, at) : a.dir;
    const command = 'swift test --enable-code-coverage';
    const r = await shell(a, command, dir, Math.max(LONG, limit));
    const where = await shell(a, 'swift test --show-codecov-path', dir, 120_000);
    const file = where.tail.split('\n').reverse().find((l) => l.trim().endsWith('.json'))?.trim();
    const j = file ? JSON.parse(await readFile(file, 'utf8').catch(() => 'null')) as unknown : null;
    const data = isObj(j) && Array.isArray(j.data) ? j.data[0] as unknown : null;
    for (const f of isObj(data) && Array.isArray(data.files) ? data.files as unknown[] : []) {
      if (!isObj(f) || typeof f.filename !== 'string' || /\/(\.build|Tests?|[\w.-]*Tests)\//.test(f.filename) || !isObj(f.summary) || !isObj(f.summary.lines)) continue;
      covered += Number(f.summary.lines.covered); lines += Number(f.summary.lines.count);
    }
    return { share: lines ? (100 * covered) / lines : null, covered, lines, note: lines ? null : `Покрытие не посчиталось${r.code === 0 ? '' : ': тесты с ним не прошли'}`, command };
  }
  const ready = a.setup.packages.filter((p) => /\bvitest(\.mjs)?\s+run\s*$/.test(p.script));
  if (ready.length === 0 || ready.length < a.setup.packages.length) return null;
  for (const [i, p] of ready.entries()) {
    const dir = join(a.dir, p.dir);
    const to = `${out}-${i}`;
    const src = (await inside(dir, 'src')) !== null;
    const command = `${p.script} --coverage.enabled --coverage.provider=v8 ${quote(`--coverage.include=${src ? 'src/' : ''}**/*.{ts,tsx,js,jsx,mjs}`)} --coverage.reporter=json-summary --coverage.reportOnFailure --coverage.reportsDirectory=${quote(to)}`;
    const r = await shell(a, command, dir, Math.max(LONG, limit));
    const j = JSON.parse(await readFile(join(to, 'coverage-summary.json'), 'utf8').catch(() => 'null')) as unknown;
    const l = isObj(j) && isObj(j.total) && isObj(j.total.lines) ? j.total.lines : null;
    if (!l) return { share: null, covered: 0, lines: 0, command: 'vitest run --coverage', note: /coverage-v8|MISSING DEPENDENCY/i.test(r.tail) ? 'В проекте не установлено средство замера покрытия: @vitest/coverage-v8' : 'Покрытие не посчиталось' };
    covered += Number(l.covered); lines += Number(l.total);
  }
  return { share: lines ? (100 * covered) / lines : null, covered, lines, note: null, command: 'vitest run --coverage' };
}

export interface Typed { /** null — проверить не вышло. */ ok: boolean | null; command: string; output: string }
/** Проверка типов: команда проекта или компилятор. null — языка с проверкой типов в проекте нет. */
export async function types(a: Arena, files: readonly string[]): Promise<Typed | null> {
  if (a.setup.swift) return { ok: true, command: a.command, output: 'Сборка Swift прошла: типы проверяет компилятор' };
  const packs = a.setup.packages.length ? a.setup.packages : [];
  const todo = packs.flatMap((p) => {
    const at = p.dir ? `${p.dir}/` : '';
    if (p.types) return [{ dir: p.dir, command: `npm run ${p.types}` }];
    return files.includes(`${at}tsconfig.json`) ? [{ dir: p.dir, command: 'npx --no-install tsc --noEmit' }] : [];
  });
  if (todo.length === 0) {
    const built = /\bgo test\b/.test(a.command) ? 'Go' : /\bcargo test\b/.test(a.command) ? 'Rust' : null;
    if (built) return { ok: true, command: a.command, output: `Сборка ${built} прошла: типы проверяет компилятор` };
    return files.some((f) => /\.(tsx?|mts|cts|go|rs|swift|java|kt|cs|dart|scala|cpp|cc|c)$/.test(f) && !f.endsWith('.d.ts')) ? { ok: null, command: '', output: 'В проекте не названа команда проверки типов' } : null;
  }
  for (const t of todo) {
    const r = await shell(a, t.command, join(a.dir, t.dir), LONG);
    if (r.stopped) return { ok: null, command: t.command, output: 'Проверка типов не закончилась' };
    // Ошибка типа названа местом или номером; остальное — программа не запустилась.
    if (r.code !== 0) return { ok: /error TS\d+|:\d+:\d+\b.*error|\berror\[E\d+\]|Found \d+ errors?/i.test(r.tail) ? false : null, command: t.command, output: r.tail.slice(-800) };
  }
  return { ok: true, command: todo.map((t) => (t.dir ? `${t.dir}: ${t.command}` : t.command)).join('; '), output: 'ошибок нет' };
}

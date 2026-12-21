import { join } from 'node:path';
import { exists, readJson } from '../platform/files.ts';

export interface Package {
  /** Папка внутри проекта; '' — корень. */
  dir: string;
  /** Текст команды `test` из package.json. */
  script: string;
  types: string | null;
  /** Есть ли что устанавливать. */
  needs: boolean;
}
export interface Setup {
  command: string | null;
  /** Установка библиотек: нужна, если их в копии ещё нет. */
  install: string | null;
  why: string | null;
  packages: Package[];
  swift: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const EMPTY = /no test specified/;
const depth = (f: string): number => f.split('/').length;
const quote = (s: string): string => (/^[\w./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

/** Что приложение запустит само, кроме команды тестов: показываем вместе с согласием. `own` — только с командой самого проекта. */
export function extraCommands(s: Setup): { always: string[]; own: string[] } {
  if (s.swift) return { always: [], own: ['swift test --enable-code-coverage'] };
  const at = (p: Package, c: string): string => (p.dir ? `${p.dir}: ${c}` : c);
  return {
    always: s.packages.map((p) => at(p, p.types ? `npm run ${p.types}` : 'npx tsc --noEmit')),
    own: s.packages.some((p) => /\bvitest(\.mjs)?\s+run\s*$/.test(p.script)) ? ['vitest related', 'vitest run --coverage'] : [],
  };
}

/** Как в проекте запускают тесты. Берём только объявленное самим проектом. */
export async function guessTests(root: string, files: readonly string[]): Promise<Setup> {
  const none: Setup = { command: null, install: null, why: 'Не нашли, чем запускаются тесты. Впишите команду сами', packages: [], swift: false };
  const own = files.filter((f) => !/(^|\/)(node_modules|fixtures?|examples?|bench|vendor|docs?|\.build)\//.test(f));
  const packs = own.filter((f) => /(^|\/)package\.json$/.test(f)).sort((a, b) => depth(a) - depth(b)).slice(0, 30);
  const found: Package[] = [];
  let manager = 'npm';
  for (const f of packs) {
    const j = await readJson(join(root, f));
    if (!isObj(j)) continue;
    const scripts = isObj(j.scripts) ? j.scripts : {};
    const test = scripts.test;
    if (typeof test !== 'string' || EMPTY.test(test)) continue;
    if (found[0] && depth(f) > depth(`${found[0].dir ? `${found[0].dir}/` : ''}package.json`)) break;
    const types = ['typecheck', 'type-check', 'types', 'tsc'].find((n) => typeof scripts[n] === 'string');
    found.push({ dir: f === 'package.json' ? '' : f.slice(0, -'/package.json'.length), script: test, types: types ?? null, needs: [j.dependencies, j.devDependencies].some((d) => isObj(d) && Object.keys(d).length > 0) });
  }
  if (found.length > 0) {
    for (const [lock, m] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']] as const) if (own.includes(lock)) manager = m;
    const run = manager === 'bun' ? 'bun run test' : `${manager} test`;
    const command = found.map((p) => (p.dir ? `(cd ${quote(p.dir)} && ${run})` : run)).join(' && ');
    const at = (await exists(join(root, 'package.json'))) ? '' : found[0]!.dir;
    const ready = await Promise.all(found.map(async (p) => !p.needs || (await exists(join(root, p.dir, 'node_modules'))) || (await exists(join(root, 'node_modules')))));
    const install = manager === 'npm' ? (own.includes(at ? `${at}/package-lock.json` : 'package-lock.json') ? 'npm ci' : 'npm install') : `${manager} install`;
    return { command, install: ready.every(Boolean) ? null : at ? `cd ${quote(at)} && ${install}` : install, why: null, packages: found, swift: false };
  }
  const simple: [RegExp, (dir: string) => string][] = [
    [/(^|\/)Package\.swift$/, () => 'swift test'],
    [/(^|\/)Cargo\.toml$/, () => 'cargo test'],
    [/(^|\/)go\.mod$/, () => 'go test -v ./...'],
    [/(^|\/)(pytest\.ini|conftest\.py|tox\.ini)$/, () => 'python3 -m pytest'],
  ];
  for (const [re, cmd] of simple) {
    const f = own.filter((x) => re.test(x)).sort((a, b) => depth(a) - depth(b))[0];
    if (!f) continue;
    const dir = f.includes('/') && !/conftest/.test(f) ? f.slice(0, f.lastIndexOf('/')) : '';
    return { ...none, command: dir ? `cd ${quote(dir)} && ${cmd(dir)}` : cmd(dir), why: null, swift: /swift/.test(f) };
  }
  if (own.some((f) => /(^|\/)test_[^/]+\.py$/.test(f))) return { ...none, command: 'python3 -m pytest', why: null };
  const hasTests = own.some((f) => /[._-](test|spec)\.|(^|\/)tests?\//.test(f));
  return hasTests ? none : { ...none, why: 'Тестов в проекте не нашли' };
}

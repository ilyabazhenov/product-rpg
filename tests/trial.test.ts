import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { battleAnswer, cleanAnswer } from '../src/app/fight.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { copyProject, copyWork, worktrees } from '../src/sources/repo.ts';
import { Battle, objection, runTests, summarize, types, type Arena, type TestRun } from '../src/trial/battle.ts';
import { parseTests } from '../src/trial/parse.ts';
import { guessTests } from '../src/trial/setup.ts';
import { commit, g, put, repo, tmp } from './helpers.ts';

const programs = createPrograms();
const git = createGit(programs);

describe('разбор вывода тестов', () => {
  it('vitest', () => {
    const r = parseTests(' ✓ tests/a.test.ts (2 tests) 3ms\n FAIL  tests/b.test.ts > сумма > считает 12ms\n\n Test Files  1 failed | 1 passed (2)\n      Tests  1 failed | 3 passed (4)\n');
    expect(r).toEqual({ failed: ['tests/b.test.ts > сумма > считает'], total: 4, broken: null });
  });
  it('swift: XCTest и Swift Testing', () => {
    const t = "Test Case '-[AppTests.Sum testA]' passed (0.001 seconds).\n/x/Sum.swift:5: error: -[AppTests.Sum testB] : XCTAssertEqual failed\nTest Case '-[AppTests.Sum testB]' failed (0.2 seconds).\n✘ Test \"складывает\" recorded an issue at A.swift:3:1\n✘ Test run with 2 tests in 1 suite failed after 0.01 seconds with 1 issue.\n";
    expect(parseTests(t)).toEqual({ failed: ['AppTests.Sum testB', 'складывает'], total: 4, broken: null });
  });
  it('swift не собрался', () => expect(parseTests('/x/A.swift:3:5: error: cannot find \'b\' in scope\nerror: fatalError\n').broken).toContain('cannot find'));
  it('node --test, pytest, go, cargo, jest', () => {
    expect(parseTests('✖ падает (1.2ms)\nℹ tests 3\n').failed).toEqual(['падает']);
    expect(parseTests('not ok 2 - имя\n# tests 2\n')).toMatchObject({ failed: ['имя'], total: 2 });
    expect(parseTests('FAILED tests/test_a.py::test_b - assert 1\n==== 1 failed, 2 passed in 0.10s ====\n')).toMatchObject({ failed: ['tests/test_a.py::test_b'], total: 3 });
    expect(parseTests('--- PASS: TestA (0.00s)\n--- FAIL: TestB (0.00s)\n')).toMatchObject({ failed: ['TestB'], total: 2 });
    expect(parseTests('test a::b ... FAILED\ntest result: FAILED. 2 passed; 1 failed; 0 ignored\n')).toMatchObject({ failed: ['a::b'], total: 3 });
    expect(parseTests('  12 passing (30ms)\n  1 failing\n\n  1) Сумма\n       считает:\n     AssertionError: 1 == 2\n')).toMatchObject({ failed: ['Сумма › считает'], total: 13 });
    expect(parseTests('(pass) a [0.1ms]\n(fail) сумма > считает [0.40ms]\n\n 1 pass\n 1 fail\nRan 2 tests across 1 file. [8.00ms]\n')).toMatchObject({ failed: ['сумма > считает'], total: 2 });
    expect(parseTests('  ✔ a\n  ✘ [fail]: сумма\n  ─\n\n  1 test failed\n  1 test passed\n')).toMatchObject({ failed: ['сумма'], total: 2 });
    expect(parseTests('  ● сумма › считает\n\nTests:       1 failed, 2 passed, 3 total\n')).toMatchObject({ failed: ['сумма › считает'], total: 3 });
  });
});

const run = (failed: string[], code = failed.length ? 1 : 0, more: Partial<TestRun> = {}): TestRun => ({ failed, total: 5, broken: null, code, ms: 100, stopped: null, tail: '', ...more });
describe('три чистых запуска', () => {
  it('всегда падающий и падающий через раз различаются', () => expect(summarize([run(['a', 'b']), run(['a']), run(['a'])])).toMatchObject({ broken: ['a'], flaky: ['b'], refused: null, total: 5 }));
  it('команды нет', () => expect(summarize([run([], 127, { total: null, broken: 'sh: foo: command not found' })]).refused).toContain('command not found'));
  it('тестов не видно', () => expect(summarize([run([], 0, { total: null })]).refused).toContain('ни одного теста'));
});

describe('команда тестов', () => {
  it('корень, вложенные пакеты, другие языки', async () => {
    const one = tmp(); put(one, { 'package.json': '{"scripts":{"test":"vitest run"},"devDependencies":{"vitest":"3"}}', 'package-lock.json': '{}' });
    expect(await guessTests(one, ['package.json', 'package-lock.json'])).toMatchObject({ command: 'npm test', install: 'npm ci' });
    const many = tmp(); put(many, { 'package.json': '{}', 'd/a/package.json': '{"scripts":{"test":"vitest run"}}', 'd/b/package.json': '{"scripts":{"test":"vitest run"}}', 'node_modules/x': '' });
    expect(await guessTests(many, ['package.json', 'd/a/package.json', 'd/b/package.json'])).toMatchObject({ command: '(cd d/a && npm test) && (cd d/b && npm test)', install: null });
    expect(await guessTests(one, ['App/Package.swift'])).toMatchObject({ command: 'cd App && swift test', swift: true });
    expect((await guessTests(one, ['README.md'])).why).toBe('Тестов в проекте не нашли');
  });
});

describe('копия для испытания', () => {
  it('последний коммит, библиотеки на месте, проект не тронут', async () => {
    const d = repo({ 'a.ts': 'one\n', 'gone.ts': 'x\n', '.gitignore': 'node_modules\n' });
    g(d, 'remote', 'add', 'origin', 'https://github.com/a/b.git');
    put(d, { 'a.ts': 'правка\n', 'new.ts': 'новый\n', 'node_modules/lib/i.js': 'lib' });
    g(d, 'rm', '-q', '--cached', 'gone.ts');
    const before = g(d, 'status', '--porcelain', '-uall');
    const to = join(tmp(), 'копия');
    await copyProject(git, { dir: d, git: true, ref: 'HEAD' }, to);
    expect(readFileSync(join(to, 'a.ts'), 'utf8')).toBe('one\n');
    expect([existsSync(join(to, 'new.ts')), existsSync(join(to, 'gone.ts')), existsSync(join(to, 'node_modules/lib/i.js'))]).toEqual([false, true, true]);
    expect(g(to, 'remote')).toBe('');
    expect(g(d, 'remote')).toBe('origin');
    expect(g(d, 'status', '--porcelain', '-uall')).toBe(before);
  });
  it('источник — ссылка на папку: копия настоящая, проект не тронут', async () => {
    const d = repo({ 'a.ts': 'one\n' });
    g(d, 'remote', 'add', 'origin', 'https://github.com/a/b.git');
    put(d, { 'a.ts': 'правка\n', 'new.ts': 'новый\n' });
    const link = join(tmp(), 'link');
    symlinkSync(d, link);
    for (const copy of [(to: string) => copyProject(git, { dir: link, git: true, ref: 'HEAD' }, to), (to: string) => copyProject(git, { dir: link, git: false, ref: 'HEAD' }, to), (to: string) => copyWork(git, link, to)]) {
      const to = join(tmp(), 'c');
      await copy(to);
      put(to, { 'a.ts': 'поломка\n' });
      expect([readFileSync(join(d, 'a.ts'), 'utf8'), readFileSync(join(d, 'new.ts'), 'utf8'), g(d, 'remote')]).toEqual(['правка\n', 'новый\n', 'origin']);
    }
  });
  it('рабочая копия внутри проекта в копию не попадает: её git пишет в настоящее хранилище', async () => {
    const d = repo({ 'a.ts': 'one\n', '.gitignore': '.claude/\nlib/\n' });
    put(d, { 'lib/i.js': 'lib' });
    g(d, 'worktree', 'add', '-q', '-b', 'side', join(d, '.claude/worktrees/x'));
    for (const copy of [(to: string) => copyProject(git, { dir: d, git: true, ref: 'HEAD' }, to), (to: string) => copyWork(git, d, to)]) {
      const to = join(tmp(), 'c');
      await copy(to);
      expect([existsSync(join(to, '.claude/worktrees/x')), existsSync(join(to, 'lib/i.js'))]).toEqual([false, true]);
    }
    expect(existsSync(join(d, '.claude/worktrees/x/a.ts'))).toBe(true);
  });
  it('путь рабочей копии подделан — вне нашей копии ничего не удаляется', async () => {
    for (const way of ['../Documents', '..', '.', 'link/Documents']) for (const kind of ['project', 'work']) {
      const base = tmp();
      put(base, { 'data/Documents/keep.txt': 'важное', 'data/trials/other.txt': 'соседнее', 'home/Documents/keep.txt': 'важное' });
      const d = join(base, 'code/evil');
      put(d, { 'a.ts': 'one\n' });
      symlinkSync(join(base, 'home'), join(d, 'link'));
      g(d, 'init', '-q', '-b', 'main');
      commit(d, {});
      put(d, { '.git/worktrees/w/HEAD': 'ref: refs/heads/main\n', '.git/worktrees/w/commondir': '../..\n', '.git/worktrees/w/gitdir': `${d}/${way}/.git\n`, '.git/worktrees/w/locked': '' });
      expect((await worktrees(git, d)).map((w) => w.path)).toContain(`${d}/${way}`);
      const to = join(base, 'data/trials/c');
      await (kind === 'work' ? copyWork(git, d, to) : copyProject(git, { dir: d, git: true, ref: 'HEAD' }, to));
      expect([way, ...['data/Documents/keep.txt', 'data/trials/other.txt', 'home/Documents/keep.txt', 'data/trials/c/a.ts'].map((f) => existsSync(join(base, f)))]).toEqual([way, true, true, true, true]);
    }
  });
  it('испорченное хранилище копии не уводит к чужому, которое лежит выше', async () => {
    const above = repo();
    g(above, 'remote', 'add', 'origin', 'https://github.com/a/b.git');
    const d = tmp();
    put(d, { 'a.ts': 'one\n', '.git/junk': '' });
    const to = join(above, 'c');
    await copyWork(git, d, to);
    expect(g(above, 'remote')).toBe('origin');
  });
  it('ссылка и папка поменялись местами: удаление не уходит по ссылке, файлы коммита на месте', async () => {
    const shared = tmp();
    put(shared, { 'notes.md': 'настоящее' });
    const was = repo({ 'lib/x.ts': 'x\n' });
    symlinkSync(shared, join(was, 'link'));
    commit(was, {});
    // В коммите ссылка, на диске папка с тем же файлом; и наоборот.
    rmSync(join(was, 'link'));
    put(was, { 'link/notes.md': 'своё' });
    rmSync(join(was, 'lib'), { recursive: true });
    symlinkSync(shared, join(was, 'lib'));
    const to = join(tmp(), 'c');
    await copyProject(git, { dir: was, git: true, ref: 'HEAD' }, to);
    expect(readFileSync(join(shared, 'notes.md'), 'utf8')).toBe('настоящее');
    expect(lstatSync(join(to, 'link')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(to, 'lib/x.ts'), 'utf8')).toBe('x\n');
    expect(readdirSync(shared)).toEqual(['notes.md']);
  });
  it('хранилище по ссылкам из копии убирается, настоящее не меняется', async () => {
    const d = repo();
    g(d, 'remote', 'add', 'origin', 'https://github.com/a/b.git');
    g(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    for (const kind of ['whole', 'config', 'worktree', 'refs', 'commondir', 'CommonDir']) {
      const w = join(tmp(), kind);
      cpSync(d, w, { recursive: true });
      if (kind === 'whole') { rmSync(join(w, '.git'), { recursive: true }); symlinkSync(join(d, '.git'), join(w, '.git')); }
      if (kind === 'config') { rmSync(join(w, '.git/config')); symlinkSync(join(d, '.git/config'), join(w, '.git/config')); }
      if (kind === 'refs') { rmSync(join(w, '.git/refs/remotes/origin'), { recursive: true }); symlinkSync(join(d, '.git/refs/remotes/origin'), join(w, '.git/refs/remotes/origin')); }
      if (kind.toLowerCase() === 'commondir') put(w, { [`.git/${kind}`]: `${join(d, '.git')}\n` });
      if (kind === 'worktree') g(w, 'config', 'core.worktree', d);
      const to = join(tmp(), 'c');
      await copyWork(git, w, to);
      expect([kind, existsSync(join(to, '.git')), g(d, 'remote'), existsSync(join(d, '.git/refs/remotes/origin/main'))]).toEqual([kind, false, 'origin', true]);
    }
  });
  it('исходную папку git не признал, а из копии её хранилище ведёт в чужое — его убираем', async () => {
    const base = tmp();
    const near = join(base, 'data/near');
    put(near, { 'a.ts': 'one\n' });
    g(near, 'init', '-q');
    const d = join(base, 'code/deep/evil');
    put(d, { 'a.ts': 'one\n' });
    g(d, 'init', '-q');
    put(d, { '.git/CommonDir': '../../near/.git\n' });
    const to = join(base, 'data/c');
    await copyProject(git, { dir: d, git: false, ref: 'HEAD' }, to);
    expect([existsSync(join(to, '.git')), existsSync(join(to, 'a.ts')), existsSync(join(near, '.git'))]).toEqual([false, true, true]);
  });
  it('у рабочей копии связь с настоящим хранилищем рвётся', async () => {
    const d = repo();
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', w);
    const to = join(tmp(), 'c');
    await copyProject(git, { dir: w, git: true, ref: 'HEAD' }, to);
    expect(existsSync(join(to, '.git'))).toBe(false);
    expect(existsSync(join(w, '.git'))).toBe(true);
  });
});

describe('бой на настоящем vitest', () => {
  it('отбито, пробито, не собралось, зависло', async () => {
    const d = repo({
      'package.json': '{"type":"module","scripts":{"test":"vitest run","typecheck":"tsc --noEmit -p ."}}', 'tsconfig.json': '{"compilerOptions":{"strict":true,"skipLibCheck":true,"types":[]}, "include":["src/sum.ts"]}',
      '.gitignore': 'node_modules\n',
      'src/sum.ts': 'export function sum(a: number, b: number): number {\n  return a + b;\n}\nexport const times = (n: number): number => {\n  let i = 0;\n  while (i < n) i += 1;\n  return i;\n};\nexport const quiet = (a: number): number => a * 2;\n',
      'src/sum.test.ts': "import { expect, it } from 'vitest';\nimport { quiet, sum, times } from './sum.ts';\nit('складывает', () => expect(sum(2, 3)).toBe(5));\nit('считает', () => expect(times(3)).toBe(3));\nit('молчит', () => { quiet(1); });\n",
    });
    symlinkSync(resolve('node_modules'), join(d, 'node_modules'));
    const files = ['package.json', 'tsconfig.json', 'src/sum.ts', 'src/sum.test.ts'];
    const setup = await guessTests(d, files);
    const a: Arena = { dir: d, env: await programs.env(), command: setup.command!, setup };
    const clean = summarize([await runTests(a), await runTests(a)]);
    expect(clean).toMatchObject({ total: 3, broken: [], flaky: [], refused: null });
    const b = new Battle(a, clean);
    const idea = (before: string, after: string) => ({ title: 't', file: 'src/sum.ts', before, after, hidden: false });
    expect(await b.attack(idea('a + b', 'a - b'))).toMatchObject({ outcome: 'blocked', by: expect.stringContaining('складывает') as string });
    expect(await b.attack(idea('a * 2', 'a * 3'))).toMatchObject({ outcome: 'missed', by: null });
    expect(await b.attack(idea('a * 2;', 'a * ;'))).toMatchObject({ outcome: 'invalid', by: 'Программа не собралась' });
    expect(g(d, 'status', '--porcelain')).toBe('');
    expect(await objection(d, idea('a + b', 'a - b'), new Set(['src/sum.ts\na + b']))).toBe('Это место уже проверяли');
    expect(await objection(d, idea('return', 'x'), new Set())).toBe('Место в файле не одно');
    expect(await objection(d, { ...idea('a', 'b'), file: '../x.ts' }, new Set())).toBe('Такого файла в проекте нет');
    expect(await objection(d, { ...idea('a', 'b'), file: 'src/sum.test.ts' }, new Set())).toBe('Это не код программы');
    expect(await types(a, files)).toMatchObject({ ok: true });
  }, 120_000);

  it('своя команда: других команд с тестами не запускаем; нет компилятора — «неизвестно»', async () => {
    const d = repo({ 'package.json': '{"scripts":{"test":"vitest run","typecheck":"touch ran; no-such-compiler"}}', 'src/a.ts': 'export const a = 1;\n' });
    const files = ['package.json', 'src/a.ts'];
    const setup = await guessTests(d, files);
    const a: Arena = { dir: d, env: await programs.env(), command: 'echo ok', setup };
    const b = new Battle(a, { total: 1, broken: [], flaky: [], ms: 10, refused: null, empty: false });
    expect(await b.attack({ title: 't', file: 'src/a.ts', before: '1', after: '2', hidden: false })).toMatchObject({ outcome: 'missed' });
    const good = summarize([run([], 0), run([], 0), run([], 0)]);
    const typed = async (x: Arena, list: string[]) => cleanAnswer('x', good, await types(x, list), list);
    expect(await typed(a, files)).toMatchObject({ id: 'К1', verdict: 'unknown', why: expect.stringContaining('не запустилась') as string });
    expect(await typed({ ...a, command: 'cargo test', setup: { ...setup, packages: [] } }, ['src/main.rs'])).toMatchObject({ verdict: 'yes', why: expect.stringContaining('ошибок типов нет') as string });
    // Проверять типы нечем или команда не названа — судим по тестам.
    for (const list of [['a.py'], ['src/Main.java']]) expect(await typed({ ...a, setup: { ...setup, packages: [] } }, list)).toMatchObject({ verdict: 'yes' });
    expect(cleanAnswer('x', summarize([run([], 127, { total: null, broken: 'sh: x: command not found' })]), null, files)).toMatchObject({ id: 'К1', verdict: 'unknown' });
    // Команда прошла, тестов нет ни в выводе, ни среди файлов — «нет»; файлы тестов есть, а вывод непонятен — «неизвестно».
    const quiet = summarize([run([], 0, { total: null })]);
    expect(cleanAnswer('x', quiet, null, files)).toMatchObject({ id: 'К1', verdict: 'no' });
    expect(cleanAnswer('x', quiet, null, [...files, 'src/a.test.ts'])).toMatchObject({ id: 'К1', verdict: 'unknown' });
    expect(cleanAnswer('x', summarize([run([], 1, { total: null, tail: 'No test files found, exiting with code 1' })]), null, files)).toMatchObject({ id: 'К1', verdict: 'no' });
  });
  it('К1: падение всегда, через раз и ошибка типов — «нет», и названо всё сразу', () => {
    const say = (runs: TestRun[], ok: boolean | null = true) => cleanAnswer('x', summarize(runs), { ok, command: 'tsc', output: '' }, []);
    expect(say([run([], 0), run([], 0), run([], 0)])).toMatchObject({ verdict: 'yes' });
    expect(say([run(['а'], 1), run(['а'], 1), run(['а'], 1)])).toMatchObject({ verdict: 'no', why: 'Всегда падают тесты: а' });
    expect(say([run(['б'], 1), run([], 0), run([], 0)])).toMatchObject({ verdict: 'no', why: 'Падают через раз: б' });
    expect(say([run([], 0), run([], 0), run([], 0)], false)).toMatchObject({ verdict: 'no', why: 'Проверка типов находит ошибки' });
    expect(say([run(['б'], 1), run([], 0), run([], 0)], false).why).toBe('Падают через раз: б. Проверка типов находит ошибки');
  });
  it('tsconfig без установленного компилятора — не проверка типов: судим по тестам', async () => {
    const files = { 'package.json': '{"scripts":{"test":"vitest run"}}', 'tsconfig.json': '{}', 'src/a.ts': 'export const a = 1;\n' };
    const d = repo(files);
    const list = Object.keys(files);
    const setup = await guessTests(d, list);
    const a: Arena = { dir: d, env: await programs.env(), command: 'echo ok', setup };
    expect(cleanAnswer('x', summarize([run([]), run([]), run([])]), await types(a, list), list)).toMatchObject({ verdict: 'yes' });
  });
  it('спор не опускает итог боя', () => {
    const at = (n: number, outcome: 'blocked' | 'missed' | 'disputed') => Array.from({ length: n }, (_, i) => ({ id: `${outcome}${i}`, title: 't', file: 'a.ts', before: '1', after: '2', outcome, by: null }));
    expect(battleAnswer([...at(10, 'blocked'), ...at(2, 'missed')]).verdict).toBe('yes');
    expect(battleAnswer([...at(10, 'blocked'), ...at(1, 'missed'), ...at(1, 'disputed')]).verdict).toBe('yes');
    expect(battleAnswer([...at(9, 'blocked'), ...at(2, 'missed'), ...at(1, 'disputed')]).verdict).toBe('unknown');
    expect(battleAnswer([...at(9, 'blocked'), ...at(3, 'missed')]).verdict).toBe('no');
  });
  it('остановка посреди запуска', async () => {
    const d = repo();
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 200);
    const a: Arena = { dir: d, env: await programs.env(), command: 'sleep 30', setup: { command: null, install: null, why: null, packages: [], swift: false }, signal: stop.signal };
    expect((await runTests(a)).stopped).toBe('signal');
  });
});

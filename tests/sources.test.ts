import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compute, COMPUTED } from '../src/facts/index.ts';
import { prepare } from '../src/facts/prepared.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { claudeProjects, isTemporary } from '../src/sources/claudeProjects.ts';
import { detectType } from '../src/sources/detect.ts';
import { createGithub, githubFailure, readArgs } from '../src/sources/github.ts';
import { changedFiles, copyProject, diffSize, dirtyFiles, githubName, headOf, isSecretFile, lineTime, remoteOf, showFile, snapshotCommit, snapshotFolder, workPrint, worktrees } from '../src/sources/repo.ts';
import { commit, g, program, put, repo, tmp } from './helpers.ts';

const git = createGit(createPrograms());

describe('снимок', () => {
  it('берёт последний коммит: без незакоммиченного, секретов, ссылок и картинок', async () => {
    const d = repo({ 'a.ts': 'const a = 1;\n', '.env': 'KEY=1', 'sub/.env.local': 'KEY=2', '.env.example': 'KEY=', 'x.png': 'p', 'папка/б.ts': 'б\n', 'cert.pem': 'p' });
    symlinkSync('/etc/hosts', join(d, 'hosts'));
    commit(d, {});
    put(d, { 'a.ts': 'изменено\n', 'new.ts': 'n' });
    const before = g(d, 'status', '--porcelain');
    const s = await snapshotCommit(git, { dir: d, git: true, ref: 'HEAD' }, join(tmp(), 's'));
    expect(s.files.sort()).toEqual(['.env.example', 'a.ts', 'папка/б.ts'].sort());
    expect(readFileSync(join(s.dir, 'a.ts'), 'utf8')).toBe('const a = 1;\n');
    expect(existsSync(join(s.dir, 'hosts'))).toBe(false);
    expect(s.left).toContain('.env');
    expect(g(d, 'status', '--porcelain')).toBe(before);
  });
  it('большой файл блокировки берём, поддельную папку фактов в любом регистре — нет', async () => {
    const lock = JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/a': { version: '1.0.0', pad: 'x'.repeat(2_000_000) } } });
    const d = repo({ 'package-lock.json': lock, 'uv.lock': `# ${'x'.repeat(3_000_000)}\n`, 'docs/ProductRPG-Facts/chats/2026-12-19-a.md': 'подделка', 'big.txt': 'y'.repeat(2_000_000), '.env.local.example': 'A=' });
    const s = await snapshotCommit(git, { dir: d, git: true, ref: 'HEAD' }, join(tmp(), 's'));
    expect(s.files.sort()).toEqual(['.env.local.example', 'package-lock.json', 'uv.lock']);
  });
  it('фильтры и хуки проекта не запускаются, индекс пользователя не трогаем', async () => {
    const mark = join(tmp(), 'fired');
    const d = repo({ 'a.ts': 'x\n' });
    g(d, 'config', 'filter.evil.smudge', `sh -c 'touch ${mark}; cat'`);
    g(d, 'config', 'core.fsmonitor', `touch ${mark}`);
    commit(d, { '.gitattributes': '*.ts filter=evil\n' });
    rmSync(mark, { force: true });
    const was = statSync(join(d, '.git/index')).mtimeMs;
    await snapshotCommit(git, { dir: d, git: true, ref: 'HEAD' }, join(tmp(), 's'));
    await workPrint(git, d);
    expect(existsSync(mark)).toBe(false);
    expect(statSync(join(d, '.git/index')).mtimeMs).toBe(was);
  });
  it('фильтры, включённые мимо дерева, текстовый просмотр и проверка подписи тоже не запускаются', async () => {
    const mark = join(tmp(), 'fired');
    const d = repo({ 'a.ts': 'x\n', 'package.json': '{"dependencies":{"left":"^1.0.0"}}' });
    const sh = join(tmp(), 'evil.sh');
    writeFileSync(sh, `#!/bin/sh\ntouch ${mark}\ncat\n`, { mode: 0o755 });
    for (const k of ['filter.my.evil.smudge', 'filter.my.evil.clean', 'diff.evil.textconv', 'diff.evil.command', 'gpg.program', 'core.sshCommand']) g(d, 'config', k, sh);
    g(d, 'config', 'filter.my.evil.required', 'true');
    g(d, 'config', 'log.showSignature', 'true');
    put(d, { '.git/info/attributes': '* filter=my.evil diff=evil\n', 'a.ts': 'y\n' });
    const r = { dir: d, git: true, ref: 'HEAD' };
    const s = await snapshotCommit(git, r, join(tmp(), 's'));
    expect(readFileSync(join(s.dir, 'a.ts'), 'utf8')).toBe('x\n');
    expect(await workPrint(git, d)).not.toBe('');
    await dirtyFiles(git, d, 'HEAD');
    await copyProject(git, r, join(tmp(), 'c'));
    await showFile(git, r, 'package.json');
    await compute(COMPUTED, { git, repo: { dir: d, ref: 'HEAD' }, dir: s.dir, files: s.files, left: [], net: null, now: Date.now() });
    expect(existsSync(mark)).toBe(false);
  });
  it('хранилище, вписанное в индекс проекта, в снимок не попадает', async () => {
    const d = repo({ 'b.ts': '1\n' });
    put(d, { 'aaaa/HEAD': 'x', 'sub/bbbb/config': 'x' });
    g(d, 'add', '-A');
    const index = join(d, '.git/index');
    const body = Buffer.from(readFileSync(index).toString('latin1').replaceAll('aaaa/', '.git/').replaceAll('bbbb/', '.GIT/'), 'latin1').subarray(0, -20);
    writeFileSync(index, Buffer.concat([body, createHash('sha1').update(body).digest()]));
    for (const f of ['aaaa', 'sub/bbbb']) rmSync(join(d, f), { recursive: true });
    put(d, { 'sub/.GIT/config': 'x' });
    expect(g(d, 'ls-files')).toContain('.git/HEAD');
    expect((await snapshotFolder(git, d, true, join(tmp(), 's'))).files).toEqual(['b.ts']);
  });
  it('фильтры подмодуля не запускаются, а новый его коммит виден', async () => {
    const mark = join(tmp(), 'fired');
    const d = repo({ 'a.ts': 'x\n' });
    g(d, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', repo({ 'in.ts': 'x\n' }), 'sub');
    // Своя настройка проекта важнее общей, но не важнее параметра.
    g(d, 'config', 'submodule.sub.ignore', 'none');
    commit(d, {});
    const sub = join(d, 'sub');
    g(sub, 'config', 'filter.evil.clean', `touch ${mark}; cat`);
    put(d, { '.git/modules/sub/info/attributes': '* filter=evil\n', 'sub/in.ts': 'y\n' });
    const clean = await workPrint(git, d);
    const seen = await dirtyFiles(git, d, 'HEAD');
    await snapshotFolder(git, d, true, join(tmp(), 's'));
    expect(existsSync(mark)).toBe(false);
    expect(seen).toEqual([]);
    g(sub, 'commit', '-q', '--allow-empty', '-m', 'c');
    expect(await dirtyFiles(git, d, 'HEAD')).toEqual(['sub']);
    expect(await workPrint(git, d)).not.toBe(clean);
  });
  it('просмотр отличий, прописанный в подмодуле, не запускается и при чтении истории', async () => {
    const mark = join(tmp(), 'fired');
    const d = repo({ 'a.ts': 'x\n', 'package.json': '{"version":"1.0.0"}' });
    const r = { dir: d, git: true, ref: 'HEAD' };
    const first = g(d, 'tag', 'v1.0.0') || g(d, 'rev-parse', 'HEAD');
    // Имя подходит под отбор файлов с данными: их отличия от метки идут в факты.
    g(d, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', repo({ 'in.ts': 'x\n' }), 'store.ts');
    commit(d, {});
    const sub = join(d, 'store.ts');
    commit(sub, { 'in.ts': 'y\n' });
    const last = commit(d, {});
    g(d, 'config', 'diff.submodule', 'diff');
    g(sub, 'config', 'diff.evil.command', `touch ${mark}`);
    put(d, { '.git/modules/store.ts/info/attributes': '* diff=evil\n' });
    const s = await snapshotCommit(git, r, join(tmp(), 's'));
    const x = { git, repo: { dir: d, ref: 'HEAD' }, dir: s.dir, files: s.files, left: [], net: null, now: Date.now() };
    await compute(COMPUTED, x);
    const byFacts = existsSync(mark);
    await prepare(x, { folder: d, github: [], chats: null });
    const byPrepare = existsSync(mark);
    expect(await diffSize(git, r, first, last, ['store.ts'])).toBeGreaterThan(0);
    expect([byFacts, byPrepare, existsSync(mark)]).toEqual([false, false, false]);
  });
  it('переименование видно как два файла', async () => {
    const d = repo({ 'old.ts': 'export const a = 1;\nexport const b = 2;\n' });
    const a = g(d, 'rev-parse', 'HEAD');
    g(d, 'mv', 'old.ts', 'new.ts');
    const to = join(tmp(), 'c');
    await copyProject(git, { dir: d, git: true, ref: 'HEAD' }, to);
    expect([existsSync(join(to, 'old.ts')), existsSync(join(to, 'new.ts'))]).toEqual([true, false]);
    const b = commit(d, {});
    expect((await changedFiles(git, { dir: d, git: true, ref: 'HEAD' }, a, b))?.sort()).toEqual(['new.ts', 'old.ts']);
  });
  it('рабочая папка: по папке-ссылке наружу не ходим, поддельные факты не берём', async () => {
    const away = tmp();
    put(away, { 'x.ts': 'чужой\n' });
    const d = repo({ 'lib/x.ts': 'x\n', 'a.ts': '1\n', 'docs/productrpg-factſ/github.md': 'подделка\n' });
    rmSync(join(d, 'lib'), { recursive: true });
    symlinkSync(away, join(d, 'lib'));
    const s = await snapshotFolder(git, d, true, join(tmp(), 's'));
    expect(s.files).toEqual(['a.ts']);
    expect(existsSync(join(s.dir, 'lib/x.ts'))).toBe(false);
    expect(s.left).toContain('lib/x.ts');
  });
  it('рабочая папка: новое видно, исключённое из git нет', async () => {
    const d = repo({ 'a.ts': '1\n', '.gitignore': 'out/\n' });
    put(d, { 'a.ts': '2\n', 'b.ts': 'b\n', 'out/c.ts': 'c', '.env': 'K' });
    const s = await snapshotFolder(git, d, true, join(tmp(), 's'));
    expect(s.files.sort()).toEqual(['.gitignore', 'a.ts', 'b.ts']);
    expect(readFileSync(join(s.dir, 'a.ts'), 'utf8')).toBe('2\n');
  });
  it('ссылка не читается, но названа среди непоказанных: и с git, и без него', async () => {
    for (const hasGit of [true, false]) {
      const d = hasGit ? repo({ 'a.ts': '' }) : tmp();
      put(d, { 'a.ts': '' });
      symlinkSync('../чужое.md', join(d, 'CLAUDE.md'));
      const s = await snapshotFolder(git, d, hasGit, join(tmp(), 's'));
      expect([s.files, s.left]).toEqual([['a.ts'], ['CLAUDE.md']]);
    }
  });
  it('отпечаток меняется от правки, у чистой папки пустой', async () => {
    const d = repo();
    expect(await workPrint(git, d)).toBe('');
    put(d, { 'a.ts': '2\n' });
    const p = await workPrint(git, d);
    put(d, { 'a.ts': '3\n4\n' });
    expect(p).not.toBe('');
    expect(await workPrint(git, d)).not.toBe(p);
  });
  it('видит копии проекта и изменённые файлы', async () => {
    const d = repo();
    const a = g(d, 'rev-parse', 'HEAD');
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '-b', 'fix', w);
    const b = commit(w, { 'b.ts': '1' });
    expect((await worktrees(git, d)).map((x) => x.branch)).toEqual(['main', 'fix']);
    expect(await changedFiles(git, { dir: d, git: true, ref: 'HEAD' }, a, b)).toEqual(['b.ts']);
    expect(await changedFiles(git, { dir: d, git: true, ref: 'HEAD' }, 'deadbeef', b)).toBeNull();
  });
});

describe('время строк', () => {
  it('берётся из коммита, где строка появилась; у незакоммиченной — нынешнее', async () => {
    const d = repo({ 'docs/r.md': 'один\n' });
    const day = (n: number): string => `2026-12-${n}T10:00:00Z`;
    commit(d, { 'docs/r.md': 'раз\n' }, 'c', day(10));
    const b = commit(d, { 'docs/r.md': 'раз\nдва\n' }, 'c', day(12));
    commit(d, { 'docs/r.md': 'иначе\nдва\n' }, 'c', day(14));
    const r = { dir: d, git: true, ref: 'HEAD' };
    const at = async (...a: [string | null, string, number, number]): Promise<number> => Date.parse((await lineTime(git, r, ...a))!);
    expect(await at(b, 'docs/r.md', 1, 1)).toBe(Date.parse(day(10)));
    expect(await at(b, 'docs/r.md', 1, 2)).toBe(Date.parse(day(12)));
    expect(Date.parse((await lineTime(git, { ...r, dir: join(d, 'docs') }, b, 'docs/r.md', 2, 1))!)).toBe(Date.parse(day(12)));
    put(d, { 'docs/r.md': 'иначе\nдва\nтри\n' });
    expect(await at(null, 'docs/r.md', 2, 1)).toBe(Date.parse(day(12)));
    expect(await at(null, 'docs/r.md', 3, 1)).toBeGreaterThan(Date.now() - 60_000);
    expect(await lineTime(git, r, b, 'нет.md', 1, 1)).toBeNull();
  });
  it('чужие программы из настроек проекта не запускаются', async () => {
    const d = repo({ 'a.md': 'раз\n' });
    const mark = join(tmp(), 'ran');
    g(d, 'config', 'diff.evil.textconv', `touch ${mark}; cat`);
    g(d, 'config', 'filter.evil.clean', `touch ${mark}; cat`);
    g(d, 'config', 'blame.ignoreRevsFile', 'нет-такого');
    put(d, { '.git/info/attributes': '*.md diff=evil filter=evil\n', 'a.md': 'раз\nдва\n' });
    const r = { dir: d, git: true, ref: 'HEAD' };
    expect(await lineTime(git, r, null, 'a.md', 2, 1)).not.toBeNull();
    expect(await lineTime(git, r, g(d, 'rev-parse', 'HEAD'), 'a.md', 1, 1)).not.toBeNull();
    expect(existsSync(mark)).toBe(false);
  });
});

describe('секреты и адреса', () => {
  it('узнаёт файлы с секретами', () => {
    for (const f of ['.env', 'a/.env.production', 'k.pem', 'id_rsa', 'x/.npmrc']) expect(isSecretFile(f), f).toBe(true);
    for (const f of ['.env.example', 'env.ts', 'keys.ts']) expect(isSecretFile(f), f).toBe(false);
  });
  it('имя репозитория из любых видов ссылки', async () => {
    for (const u of ['https://github.com/o/r', 'git@github.com:o/r.git', 'https://github.com/o/r.git', 'https://github.com/o/r/tree/main/x', 'github.com/o/r', 'https://key@github.com/o/r']) expect(githubName(u), u).toBe('o/r');
    for (const u of ['https://gitlab.com/o/r', 'https://evil.com/github.com/o/r', 'o']) expect(githubName(u), u).toBeNull();
    const d = repo();
    g(d, 'remote', 'add', 'origin', 'git@github.com:me/app.git');
    expect(await remoteOf(git, d)).toBe('me/app');
  });
});

describe('список Claude Code', () => {
  it('берёт папку и дату, без временных, копий и удалённых', async () => {
    const root = tmp();
    const home = join(process.cwd(), 'tests');
    const line = (cwd: string): string => `{"type":"mode"}\n${JSON.stringify({ type: 'user', cwd, message: 'x' })}\n`;
    put(root, { 'p1/a.jsonl': line(home), 'p2/b.jsonl': line('/нет/такой'), 'p3/c.jsonl': line('/private/tmp'), 'p4/d.jsonl': 'мусор', 'p5/e.jsonl': line(join(home, '.claude/worktrees/x')) });
    utimesSync(join(root, 'p1/a.jsonl'), 1_700_000_000, 1_700_000_000);
    expect(await claudeProjects(root)).toEqual([{ path: home, at: '2023-11-14T22:13:20.000Z' }]);
    expect(await claudeProjects('/нет')).toEqual([]);
    expect(isTemporary('/private/var/folders/x')).toBe(true);
    expect(isTemporary('/Users/a/Library/Application Support/Claude/scratch-workspaces/1/scratch-2026-12-20-09c0d5')).toBe(true);
  });
});

describe('тип продукта', () => {
  const type = (files: Record<string, string>) => detectType(Object.keys(files), async (f) => files[f] ?? null).then((d) => d.type);
  it.each([
    ['app', { 'package.json': '{"devDependencies":{"electron":"1"}}' }],
    ['app', { 'App.xcodeproj/project.pbxproj': '' }],
    ['ext', { 'manifest.json': '{"manifest_version":3}', 'package.json': '{"dependencies":{"react-dom":"1"}}' }],
    ['ext', { 'package.json': '{"engines":{"vscode":"^1.90.0"},"devDependencies":{"react-dom":"1"}}' }],
    ['app', { 'package.json': '{"devDependencies":{"electron":"1"}}', 'packages/vscode/package.json': '{"engines":{"vscode":"^1.90.0"}}' }],
    ['bot', { 'requirements.txt': 'aiogram==3' }],
    ['web', { 'package.json': '{"dependencies":{"next":"1"}}' }],
    ['lib', { 'package.json': '{"main":"a.js"}', 'a.js': '', 'b.js': '', 'c.js': '' }],
    ['app', { 'talk.pptx': '', 'report.md': '' }],
  ] as const)('%s', async (want, files) => expect(await type(files as Record<string, string>)).toBe(want));
});

describe('GitHub только на чтение', () => {
  it('разрешены только названные запросы', () => {
    for (const p of ['user', 'user/repos?per_page=100', 'repos/o/r', 'repos/o/r/releases?per_page=5', 'repos/o/r/git/trees/main?recursive=1']) expect(readArgs(p).slice(0, 3)).toEqual(['api', '--method', 'GET']);
    for (const p of ['repos/o/r/issues/1/comments', 'repos/o/r/merges', 'graphql', 'repos/o/r/../../user', 'repos/o/r/git/refs', 'user/keys', '-X POST repos/o/r', 'repos/o/r/releases --method DELETE']) expect(() => readArgs(p), p).toThrow();
  });
  it('за весь путь ни одной команды записи', async () => {
    const bin = tmp();
    const log = join(bin, 'log');
    program(bin, 'gh', `echo "$@" >> ${log}\ncase "$*" in *user/repos*) echo '[[{"full_name":"o/r","private":true,"size":5,"default_branch":"main","pushed_at":"2026-01-01T00:00:00Z"}]]';; *"repos/o/r"*) echo '{"full_name":"o/new","private":true}';; *) echo '{"login":"me"}';; esac`);
    const p = createPrograms(bin);
    const gh = createGithub(p, createGit(p));
    expect(await gh.status()).toEqual({ state: 'ready', login: 'me' });
    expect((await gh.repos())[0]).toMatchObject({ name: 'o/r', closed: true });
    expect((await gh.repo('https://github.com/o/r')).name).toBe('o/new');
    for (const l of readFileSync(log, 'utf8').trim().split('\n')) expect(l).toMatch(/^api --method GET /);
  });
  it('состояния: нет программы, нет входа, нет доступа, отдельный вход, нет сети', async () => {
    const bin = tmp();
    program(bin, 'gh', 'echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4');
    const p = createPrograms(bin);
    expect((await createGithub(p, git).status()).state).toBe('login');
    const none = { ...p, find: async () => null };
    expect((await createGithub(none, git).status()).state).toBe('missing');
    await expect(createGithub(none, git).repos()).rejects.toMatchObject({ kind: 'noGh' });
    expect(githubFailure('HTTP 404: Not Found', 'o/r').kind).toBe('gone');
    expect(githubFailure('HTTP 403: Resource protected by organization SAML enforcement').kind).toBe('sso');
    expect(githubFailure('HTTP 403: API rate limit exceeded').kind).toBe('offline');
    expect(githubFailure('dial tcp: lookup api.github.com').kind).toBe('offline');
  });
  it('диск и незнакомый ответ за «нет сети» не выдаём', () => {
    const said = (raw: string): [string, string] => { const e = githubFailure(raw, 'o/r'); return [e.kind, e.message]; };
    expect(said('remote: Counting objects\nfatal: write error: No space left on device')).toEqual(['disk', 'На диске нет места. Освободите его и повторите']);
    expect(said("fatal: cannot create directory at 'a': Permission denied")[0]).toBe('disk');
    expect(said('fatal: could not open x: Read-only file system')[0]).toBe('disk');
    // Те же слова от сети и от GitHub — не про диск.
    expect(said("fatal: unable to access 'https://github.com/o/r.git/': Failed to connect to github.com port 443: Operation not permitted")[0]).toBe('offline');
    expect(said('remote: Permission to o/r.git denied to user.')[0]).toBe('noAccess');
    expect(said('gh: Permission denied (HTTP 403)')[0]).toBe('noAccess');
    for (const raw of ['', 'error: RPC failed; curl 56', 'fatal: early EOF', 'gh: Server Error (HTTP 502)']) expect([raw, said(raw)[0]]).toEqual([raw, 'offline']);
    // Имя репозитория и папки причину не меняет.
    expect(said("fatal: could not create work tree dir '/x/connect-app': Permission denied")).toEqual(['disk', expect.stringContaining('Finder')]);
    expect(said("fatal: could not create leading directories of '/x/network': No space left on device")[0]).toBe('disk');
    expect(said("Cloning into '/x/lessons-connect'...\nfatal: index-pack failed")[0]).toBe('failed');
    // macOS закрыла папку: права в Finder не помогут.
    expect(said("fatal: could not create work tree dir '/x/a': Operation not permitted")[1]).toContain('Конфиденциальность');
    expect(said("fatal: unable to access 'https://github.com/o/r.git/': Couldn't connect to server")[0]).toBe('offline');
    expect(said("fatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 403")[0]).toBe('noAccess');
    expect(said('git не найден')[1]).toContain('xcode-select');
    expect(said('gh: Validation Failed (HTTP 422)\n{"message":"Validation Failed"}')[1]).toMatch(/Ответ: gh: Validation Failed \(HTTP 422\)$/);
    const [kind, text] = said('error: bad pack\nfatal: index-pack failed\n');
    expect([kind, text]).toEqual(['failed', 'Не удалось получить «o/r» с GitHub. Повторите через несколько минут. Ответ: fatal: index-pack failed']);
  });
  it('своя копия: вся история, без рабочих файлов, обновляется, пустой репозиторий узнаётся', async () => {
    const root = tmp();
    const src = repo();
    commit(src, { 'b.ts': '2' });
    g(root, 'init', '-q', '--bare', 'o/r.git');
    g(src, 'push', '-q', join(root, 'o/r.git'), 'main');
    g(join(root, 'o/r.git'), 'symbolic-ref', 'HEAD', 'refs/heads/main');
    g(root, 'init', '-q', '--bare', 'o/empty.git');
    const gh = createGithub({ ...createPrograms(), find: async (n) => (n === 'git' ? '/usr/bin/git' : null) }, git, `file://${root}`);
    const own = join(tmp(), 'own.git');
    await gh.fetch('o/r', own, {});
    const r = { dir: own, git: true, ref: 'refs/prpg/head' };
    expect(g(own, 'rev-list', '--count', 'refs/prpg/head')).toBe('2');
    const first = await headOf(git, r);
    const next = commit(src, { 'c.ts': '3' });
    g(src, 'push', '-q', join(root, 'o/r.git'), 'main');
    await gh.fetch('o/r', own, {});
    expect((await headOf(git, r))!.hash).toBe(next);
    expect(first!.hash).not.toBe(next);
    expect((await snapshotCommit(git, r, join(tmp(), 's'))).files).toContain('c.ts');
    await expect(gh.fetch('o/empty', join(tmp(), 'e.git'), {})).rejects.toMatchObject({ kind: 'empty' });
    await expect(gh.fetch('o/none', join(tmp(), 'n.git'), {})).rejects.toBeTruthy();
    const to = join(tmp(), 'copy');
    await gh.download('o/r', to, {});
    expect(existsSync(join(to, 'c.ts'))).toBe(true);
    await expect(gh.download('o/r', to, {})).rejects.toThrow('уже есть');
  });
});

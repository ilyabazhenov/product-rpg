import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compute, COMPUTED, type Fact, type Net } from '../src/facts/index.ts';
import { lockedVersions } from '../src/facts/deps.ts';
import { readCode } from '../src/facts/code.ts';
import { graph, pairs } from '../src/facts/links.ts';
import { bare } from '../src/facts/syntax.ts';
import { kitOf } from '../src/core/checks.ts';
import { MODEL_CHECKS, modelFiles, modelsText, modelUse } from '../src/facts/models.ts';
import { hideSecrets } from '../src/facts/secrets.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { asar, commit, repo, tmp } from './helpers.ts';

const git = createGit(createPrograms());
const list = (d: string, at = d): string[] => readdirSync(at).flatMap((n) => { const p = join(at, n); return n === '.git' ? [] : statSync(p).isDirectory() ? list(d, p) : [relative(d, p)]; });
const facts = (dir: string, ids: readonly string[], net: Net | null = null): Promise<Map<string, Fact | null>> =>
  compute(ids, { git, repo: { dir, ref: 'HEAD' }, dir, files: list(dir), left: [], net, now: Date.now() });
const one = async (files: Record<string, string>, id: string, net: Net | null = null): Promise<Fact | null> => (await facts(repo(files), [id], net)).get(id)!;
const LOCK = JSON.stringify({ name: 'x', lockfileVersion: 3, packages: { '': { name: 'x', dependencies: { left: '^1.0.0' } }, 'node_modules/left': { version: '1.0.0' } } });
const NPM = { 'package.json': '{"name":"x","dependencies":{"left":"^1.0.0"}}', 'package-lock.json': LOCK, 'src/a.ts': 'export const a = 1;\n' };
// Собираем из частей, чтобы в нашем репозитории не было похожей на ключ строки.
const KEY = ['sk', 'ant', 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi5C'].join('-');

describe('факты без сети', () => {
  it('без сети — «неизвестно», а не «нет»', async () => {
    const r = await facts(repo(NPM), ['Б2', 'Т2']);
    for (const id of ['Б2', 'Т2']) expect([id, r.get(id)?.verdict]).toEqual([id, 'unknown']);
  });
  it('сбой сети — тоже «неизвестно»', async () => {
    const net: Net = { json: async () => { throw new Error('нет связи'); }, github: async () => null };
    expect((await one(NPM, 'Б2', net))?.verdict).toBe('unknown');
  });
  it('считает только то, что просили', async () => {
    expect([...(await facts(repo(NPM), ['Т4'])).keys()]).toEqual(['Т4']);
    expect([...(await facts(repo(NPM), COMPUTED)).keys()].sort()).toEqual([...COMPUTED].sort());
  });
});

describe('секреты', () => {
  it('находит удалённый ключ в истории и не отдаёт само значение', async () => {
    const d = repo({ 'src/a.ts': `const k = '${KEY}';\n` });
    commit(d, { 'src/a.ts': 'const k = process.env.KEY;\n' });
    const f = (await facts(d, ['Б1'])).get('Б1')!;
    expect(f.verdict).toBe('no');
    expect(f.evidence[0]).toMatchObject({ kind: 'commit', note: expect.stringContaining('src/a.ts') as string });
    expect(JSON.stringify(f)).not.toContain(KEY);
  });
  it('ключ только в тесте и заглушка — не ранение', async () => {
    expect((await one({ 'tests/a.test.ts': `const k = '${KEY}';\n`, 'README.md': `sk-ant-${'x'.repeat(40)}\n` }, 'Б1'))?.verdict).toBe('yes');
  });
});

describe('ключи в готовой сборке', () => {
  const build = async (files: Record<string, string | Buffer>, code: Record<string, string> = { 'src/a.ts': 'export const a = 1;\n' }): Promise<Fact> => {
    const d = repo(code);
    const project = tmp();
    for (const [f, t] of Object.entries(files)) { mkdirSync(join(project, f, '..'), { recursive: true }); writeFileSync(join(project, f), t); }
    return (await compute(['Б1'], { git, repo: { dir: d, ref: 'HEAD' }, dir: d, files: list(d), left: [], net: null, now: Date.now(), builds: [project] })).get('Б1')!;
  };
  const GIT_NOTE = 'Готовой сборки рядом с проектом нет';
  const jwt = (role: string): string => [Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'), Buffer.from(JSON.stringify({ iss: 'supabase', role, exp: 2_000_000_000 })).toString('base64url'), 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi5C'].join('.');
  const APP = 'release/mac-arm64/Demo.app/Contents';
  it('ключ в коде программы, в самой программе и на границе куска найден; значения в ответе нет', async () => {
    for (const files of [
      { [`${APP}/Resources/app.asar`]: asar({ 'package.json': '{}', 'out/main.js': `const k = "${KEY}";` }) },
      { [`${APP}/MacOS/Demo`]: Buffer.concat([Buffer.alloc((1 << 20) - 20), Buffer.from(KEY), Buffer.alloc(50)]) },
      { 'dist/index.html': '<script src="a.js">', 'dist/assets/a.js': `x="${jwt('service_role')}"` },
    ] as Record<string, string | Buffer>[]) {
      const f = await build(files);
      expect([Object.keys(files), f.verdict]).toEqual([Object.keys(files), 'no']);
      expect(JSON.stringify(f)).not.toContain(KEY);
      expect(JSON.stringify(f)).not.toContain(jwt('service_role'));
    }
    expect(JSON.stringify((await build({ [`${APP}/Resources/app.asar`]: asar({ 'out/main.js': `const k = "${KEY}";` }) })).evidence)).toContain('app.asar, out/main.js');
  });
  it('чужие библиотеки, открытые ключи и серверная сборка — не находка; сборки нет — так и сказано', async () => {
    const google = ['AIza', 'SyD4kQ9vLp2TzXw7Nc8BmHs3JdFg6YuEaV1'].join('');
    const f = await build({ [`${APP}/Resources/app.asar`]: asar({ 'node_modules/x/test.js': `"${KEY}"`, 'out/main.js': `"${jwt('anon')}" "${google}"` }), [`${APP}/Frameworks/x.js`]: KEY });
    expect([f.verdict, f.why]).toEqual(['yes', expect.stringContaining('В готовой сборке их тоже нет') as string]);
    expect((await build({ 'dist/server.js': KEY })).why).toContain(GIT_NOTE);
    expect((await build({})).why).toContain(GIT_NOTE);
  });
  it('архив программы не прочитать — «неизвестно»; ключ в истории важнее', async () => {
    const broken = { [`${APP}/Resources/app.asar`]: Buffer.from('не архив, а обычный текст подлиннее') };
    expect((await build(broken)).verdict).toBe('unknown');
    expect((await build(broken, { 'src/a.ts': `const k = '${KEY}';\n` })).verdict).toBe('no');
  });
  it('сборка прочитана не вся — «неизвестно»', async () => {
    const whole = asar({ 'out/main.js': 'const a = 1;'.repeat(50) });
    for (const file of [whole.subarray(0, whole.length - 100), asar({}).subarray(0, 0), Buffer.from(asar({}).toString('latin1').replace('{"files":{}}', '{"other":{}}'), 'latin1')]) {
      expect((await build({ [`${APP}/Resources/app.asar`]: file })).verdict).toBe('unknown');
    }
    expect((await build({ [`${APP}/Resources/app.asar`]: whole })).verdict).toBe('yes');
  });
  it('серверная часть веб-сборки не в счёт, пароль в .env внутри программы — в счёт', async () => {
    expect((await build({ 'dist/index.html': '', 'dist/server/index.js': `"${KEY}"` })).verdict).toBe('yes');
    expect((await build({ [`${APP}/Resources/.env`]: 'A=1\nDB_PASSWORD=Zk8vQ2pLr9\n' })).verdict).toBe('no'); // leak-ok
  });
  it('учебный ключ Supabase, один на всех, — не находка', async () => {
    const demo = [Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'), Buffer.from('{"iss":"supabase-demo","role":"service_role","exp":1983812996}').toString('base64url'), 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi5C'].join('.');
    expect((await build({ 'dist/index.html': `"${demo}"` }, { '.env.example': `KEY=${demo}\n` })).verdict).toBe('yes');
  });
  it('служебный ключ Supabase найден и в истории git, обычный — нет', async () => {
    expect((await one({ 'src/db.ts': `const k = '${jwt('service_role')}';\n` }, 'Б1'))?.verdict).toBe('no');
    expect((await one({ 'src/db.ts': `const k = '${jwt('anon')}';\n` }, 'Б1'))?.verdict).not.toBe('no');
    expect(hideSecrets(`x ${jwt('service_role')} y`)).toBe('x [ключ Supabase service_role скрыт] y');
  });
});

describe('секреты, которые раньше терялись', () => {
  const body = Array.from({ length: 6 }, (_, i) => `MIIEvQ${'qR7zT2mKp9Xw'.repeat(4)}${i}`);
  const head = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  const tail = ['-----END', 'PRIVATE KEY-----'].join(' ');
  it('ключ одной строкой, пароль в адресе базы и файл .env', async () => {
    for (const files of [
      { 'key.json.txt': `{"private_key":"${head}\\n${body.join('\\n')}\\n${tail}\\n"}\n` },
      { 'src/db.ts': "const u = 'postgres://app:Zk8vQ2pLr9@db.prod.company.com/main';\n" }, // leak-ok
      { '.env': 'DB_PASSWORD=Zk8vQ2pLr9\n' },
    ] as Record<string, string>[]) {
      const f = await one(files, 'Б1');
      expect([Object.keys(files)[0], f?.verdict]).toEqual([Object.keys(files)[0], 'no']);
      expect(JSON.stringify(f)).not.toMatch(/Zk8vQ2pLr9|qR7zT2mKp9Xw/);
    }
  });
  it('похожие имена, образцы и примеры не ранят, пароль со знаком $ — ранит, сомнительное — «неизвестно»', async () => {
    const env = 'REDIS_KEY_PREFIX=myapp-prod\nTOKEN_LIMIT=200000\nKEYBOARD_LAYOUT=russian\nPASS_THROUGH=enabled\nSECRET_KEY=replace_me\nAPI_KEY=${API_KEY}\n';
    expect((await one({ '.env': env, '.env.local.example': 'DB_PASSWORD=Zk8vQ2pLr9\n', 'README.md': 'postgres://username:mypassword@db.host.com/x\n' }, 'Б1'))?.verdict).toBe('yes');
    expect((await one({ '.env': 'DB_PASSWORD=a$Bc9f8e7d\n' }, 'Б1'))?.verdict).toBe('no');
    expect(await one({ '.env': 'DB_PASSWORD=hunterzwei\n' }, 'Б1')).toMatchObject({ verdict: 'unknown', why: expect.stringContaining('.env') as string });
  });
  it('закрытый ключ в разнице коммитов скрывается вместе с телом', () => {
    for (const sign of ['+', '-']) {
      const diff = [`${sign}${head}`, ...body.map((l) => `${sign}${l}`), `${sign}${tail}`].join('\n');
      expect(hideSecrets(`diff\n${diff}\nдальше`)).not.toMatch(/qR7zT2mKp9Xw|END PRIVATE/);
      // Старый зашифрованный ключ: заголовки и пустая строка перед телом.
      const old = [`${sign}-----BEGIN RSA PRIVATE KEY-----`, `${sign}Proc-Type: 4,ENCRYPTED`, `${sign}DEK-Info: AES-128-CBC,0A1B2C3D`, sign, ...body.map((l) => `${sign}${l}`), `${sign}-----END RSA PRIVATE KEY-----`].join('\n');
      expect(hideSecrets(`diff\n${old}\nдальше`)).not.toMatch(/qR7zT2mKp9Xw/);
    }
  });
  it('длинный мусор после заголовка ключа не вешает поиск', () => {
    const t = Date.now();
    for (const junk of ['\n+', '\n-', '\n \n+\n-', '\n+Proc-Type: 4\n']) hideSecrets(head + junk.repeat(30_000));
    expect(Date.now() - t).toBeLessThan(1000);
  });
  it('образцы, свой компьютер и подстановки — не секрет', async () => {
    expect((await one({ 'a.ts': "const u = 'postgres://postgres:postgres@localhost:5432/x'; const v = `https://${user}:${pass}@host.com`;\n", '.env.example': 'DB_PASSWORD=Zk8vQ2pLr9\n', '.env': 'PORT=3000\nAPI_TOKEN=${TOKEN}\n' }, 'Б1'))?.verdict).toBe('yes');
  });
  it('в тексте закрытый ключ скрывается целиком, обычный код остаётся', () => {
    const hidden = hideSecrets(`до\n${head}\n${body.join('\n')}\n${tail}\nпосле DB_PASSWORD="Zk8vQ2pLr9" и ${KEY}`); // leak-ok
    expect(hidden).not.toMatch(/qR7zT2mKp9Xw|Zk8vQ2pLr9|END PRIVATE/);
    expect(hidden).toContain('до\n');
    expect(hidden).toContain('после DB_PASSWORD=');
    const code = "if (text.startsWith('-----BEGIN PRIVATE KEY-----')) return token.length > 10;\nconst apiKey = process.env.API_KEY;";
    expect(hideSecrets(code)).toBe(code);
  });
});

describe('версии из блокировки', () => {
  it('yarn, pnpm и bun', () => {
    const v = (f: string, t: string): Record<string, string[]> => Object.fromEntries([...(lockedVersions(f, t) ?? [])].map(([k, s]) => [k, [...s]]));
    expect(v('yarn.lock', '"@a/b@^1.0.0", "@a/b@^1.2.0":\n  version "1.2.3"\n  resolved "x"\n\nlodash@^4.17.0:\n  version "4.17.21"\n')).toEqual({ '@a/b': ['1.2.3'], lodash: ['4.17.21'] });
    expect(v('yarn.lock', '"lodash@npm:^4.17.0":\n  version: 4.17.21\n  resolution: "x"\n\n"me@workspace:.":\n  version: 0.0.0-use.local\n')).toEqual({ lodash: ['4.17.21'] });
    expect(v('pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      lodash:\n        version: 4.17.21\npackages:\n\n  '@a/b@1.2.3':\n    resolution: {}\n\n  lodash@4.17.21:\n    resolution: {}\n\nsnapshots:\n\n  lodash@4.17.21: {}\n")).toEqual({ '@a/b': ['1.2.3'], lodash: ['4.17.21'] });
    expect(v('pnpm-lock.yaml', 'packages:\n\n  /lodash/4.17.21:\n    dev: false\n\n  /@a/b@1.2.3(react@18.0.0):\n    dev: false\n')).toEqual({ lodash: ['4.17.21'], '@a/b': ['1.2.3'] });
    expect(v('bun.lock', '{"packages": {"lodash": ["lodash@4.17.21", "", {}, "sha"], "@a/b": ["@a/b@1.2.3", ""]}}')).toEqual({ lodash: ['4.17.21'], '@a/b': ['1.2.3'] });
    expect(lockedVersions('bun.lockb', 'двоичный')).toBeNull();
  });
  const osv = (asked: string[], bad: (n: string) => string | null): Net => ({
    json: async (url, body) => {
      if (!url.endsWith('querybatch')) return { summary: 's', database_specific: url.includes('MAL-') ? {} : { severity: 'HIGH' } };
      const q = (body as { queries: { package: { name: string }; version: string }[] }).queries;
      asked.push(...q.map((x) => `${x.package.name}@${x.version}`));
      return { results: q.map((x) => { const id = bad(x.package.name); return id ? { vulns: [{ id }] } : {}; }) };
    },
    github: async () => { throw new Error('нет gh'); },
  });
  const YARN = { 'package.json': '{"dependencies":{"lodash":"^4.17.0"}}', 'yarn.lock': 'deep@^1.0.0:\n  version "1.0.5"\n\nlodash@^4.17.0:\n  version "4.17.21"\n' };
  it('сверяется то, что закреплено, а не объявленный диапазон', async () => {
    const asked: string[] = [];
    expect((await one(YARN, 'Б2', osv(asked, () => null)))?.verdict).toBe('yes');
    expect(asked.sort()).toEqual(['deep@1.0.5', 'lodash@4.17.21']);
  });
  it('вредоносный пакет опасен без оценки; о вложенной библиотеке yarn не знает, едет ли она', async () => {
    expect((await one(YARN, 'Б2', osv([], (n) => (n === 'lodash' ? 'MAL-2026-1' : null))))?.verdict).toBe('no');
    expect((await one(YARN, 'Б2', osv([], (n) => (n === 'deep' ? 'GHSA-1' : null))))?.verdict).toBe('unknown');
    expect((await one(YARN, 'Б2', osv([], (n) => (n === 'deep' ? 'MAL-2026-1' : null))))?.verdict).toBe('no');
  });
  it('npm: первая версия блокировки читается, пустая — «неизвестно»', async () => {
    const asked: string[] = [];
    const v1 = JSON.stringify({ lockfileVersion: 1, dependencies: { lodash: { version: '4.17.21' }, mkdirp: { version: '0.5.1', dependencies: { minimist: { version: '1.0.0' } } }, local: { version: 'file:../x' } } });
    const files = { 'package.json': '{"dependencies":{"lodash":"^4.17.15","mkdirp":"^0.5.0"}}', 'package-lock.json': v1 };
    expect((await one(files, 'Б2', osv(asked, (n) => (n === 'minimist' ? 'GHSA-2' : null))))?.verdict).toBe('no');
    expect(asked.sort()).toEqual(['lodash@4.17.21', 'minimist@1.0.0', 'mkdirp@0.5.1']);
    const empty = JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { lodash: '^4.17.15' } } } });
    expect((await one({ ...files, 'package-lock.json': empty }, 'Б2', osv([], () => null)))?.verdict).toBe('unknown');
  });
  it('двоичную блокировку не прочитали, GitHub не ответил о Swift — «неизвестно»', async () => {
    expect((await one({ ...YARN, 'yarn.lock': '' }, 'Б2', osv([], () => null)))?.verdict).toBe('unknown');
    const swift = { 'Package.resolved': JSON.stringify({ pins: [{ location: 'https://github.com/a/b.git', state: { version: '1.0.0' } }] }), 'Package.swift': 'let a = 1\n' };
    expect((await one(swift, 'Б2', osv([], () => null)))?.verdict).toBe('unknown');
  });
});

describe('пути автора', () => {
  it('в коде и настройках — ранение; тесты, комментарии, примеры и адреса сайтов — нет', async () => {
    const me = ['', 'Users', 'masha', 'work'].join('/');
    for (const files of [{ 'src/a.ts': `const d = '${me}/x';\n` }, { 'src/a.ts': 'x', 'build.sh': `cd ${me}\n` }, { 'src/a.cs': 'var d = "C:\\\\Users\\\\masha\\\\x";\n' }] as Record<string, string>[]) expect([files, (await one(files, 'П5'))?.verdict]).toEqual([files, 'no']);
    const calm = { 'src/a.ts': `// ${me}\nconst u = 'https://site.com/Users/masha/x'; const v = '/Users/you/app'; const w = \`/Users/\${name}/x\`;\n`, 'tests/a.test.ts': `const d = '${me}';\n`, 'docs/a.sh': `cd ${me}\n`, 'ci.yml': 'dir: /home/runner/work\n', 'src/ui/mockFiles.ts': `const d = '${me}';\n`, 'src/b.ts': "const d = '/Users/demo/x';\n" };
    expect((await one(calm, 'П5'))?.verdict).toBe('yes');
    // Страницы сайта и хвостовые комментарии — не пути; путь в строке C с «#» — путь.
    const web = { 'src/r.tsx': "router.push('/home/settings'); const r = <Route path=\"/home/feed\" />;\nimport Home from '@/home/HomePage';\nfoo(); // раньше было /Users/anna/x\n" };
    expect((await one(web, 'П5'))?.verdict).toBe('yes');
    expect((await one({ 'src/a.c': '#define DATA "/Users/anna/data"\n' }, 'П5'))?.verdict).toBe('no');
    expect((await one({ 'src/a.py': 'x = 1\n', 'build.sh': 'cd /home/anna/projects/x  # мой путь\n' }, 'П5'))?.verdict).toBe('no');
    expect((await one({ 'src/a.ts': "navigate('/home/team/projects'); const s = 'a'; /* /Users/anna/x */\n/*\n   /Users/anna/y\n*/\n" }, 'П5'))?.verdict).not.toBe('no');
    // Сервер или чужой компьютер — по строке не понять: решает исполнитель.
    expect(await one({ 'src/a.ts': "const d = '/home/deploy/app';\n" }, 'П5')).toBeNull();
  });
});

describe('части, которые используют друг друга', () => {
  const loops = async (files: Record<string, string>): Promise<string[]> => { const d = repo(files); const x = { dir: d, files: list(d) }; return pairs(await graph(x, await readCode(x as never))); };
  it('подсказка исполнителю называет пары', async () => {
    expect(await loops({ 'src/a/x.ts': "import '../b/y';\n", 'src/b/y.ts': "import '../a/x';\n" })).toEqual(['src/a ⇄ src/b: ../b/y / ../a/x']);
    expect(await loops({ 'src/app/a/x.ts': "import '../b/y';\n", 'src/app/b/y.ts': "import '../a/x';\n" })).toHaveLength(1);
    const own = { 'packages/a/package.json': '{\n"name": "@me/a"\n}', 'packages/b/package.json': '{\n"name": "@me/b"\n}', 'packages/a/src/x.ts': "import '@me/b/src/y.ts';\n", 'packages/b/src/y.ts': "import '@me/a/src/x.ts';\n" };
    expect(await loops(own)).toHaveLength(1);
  });
  it('типы, комментарии, строки и файл в общей папке круга не создают', async () => {
    expect(await loops({
      'src/main.ts': "import { x } from './a/x';\nx();\n", 'src/config.ts': 'export const c = 1;\n',
      'src/a/x.ts': "import { c } from '../config';\nimport type { Y } from '../b/y';\nimport { type Z } from '../b/y';\nexport const x = (y: Y, z: Z) => [y, z, c];\n",
      'src/b/y.ts': "import { c } from '../config';\n// import { x } from '../a/x';\n/*\nimport { x } from '../a/x';\n*/\nexport const path = '../a/x';\nexport type Y = typeof c;\nexport type Z = string;\n",
    })).toEqual([]);
  });
  it('типы через import() при сборке исчезают', async () => {
    expect(await loops({ 'src/a/x.ts': "import '../b/y';\nexport type V = string;\n", 'src/b/y.ts': "type A = typeof import('../a/x');\nexport type B = import('../a/x').V | A;\n" })).toEqual([]);
    expect(await loops({ 'src/a/x.ts': "import '../b/y';\n", 'src/b/y.ts': "import('../a/x').then(() => 1);\n" })).toHaveLength(1);
  });
  it('необычно записанный импорт не теряется', async () => {
    const back = { 'src/b/y.ts': "import '../a/x';\n", 'src/b/index.ts': 'export const b = 1;\n' };
    const ways = ["import { b } from '../b/';", "import 'fs'; import '../b/y';", "'use strict';import '../b/y';", "\uFEFFimport '../b/y';", "import { имя } from '../b/y';", "import('../b/y', { with: { type: 'json' } });", "require('../b/y',);",
      "const t = `/*`;\nimport '../b/y';", "const r = /[/*]/;\nimport '../b/y';", "const r = `${`'`}`;\nimport '../b/y';", 'import {\n  a, // первое\n  b,\n} from "../b/y";', "export * as b from '../b/y';", 'import(`../b/y`);', "const all = [...require('../b/y')];", "import w from '../b/y?worker';", "new Worker(new URL('../b/y.ts', import.meta.url));", "const p = <p>Don't</p>;\nimport '../b/y';"];
    for (const w of ways) expect([w, (await loops({ ...back, 'src/a/x.tsx': `${w}\n` })).length]).toEqual([w, 1]);
  });
  it('текст строки и метод import импортом не считаются', async () => {
    const back = { 'src/b/y.ts': "import '../a/x';\n" };
    for (const w of ["const t = `\nimport '../b/y';\n`;", "const o = { import: 1, export: 2 };", 'export { o };\nconst o = 1;', 'const u = import.meta.url;', "import '../b/style.css';", 'const o = { async import(file: string) { return file; } };']) expect([w, await loops({ ...back, 'src/a/x.ts': `${w}\n` })]).toEqual([w, []]);
  });
  it('импорт одних типов без слова type связью не считается', async () => {
    const files = (y: string, w: string) => loops({ 'src/a/x.ts': `${w}\nexport const x = 1;\n`, 'src/b/y.ts': `import { x } from '../a/x';\n${y}\n` });
    expect((await files('export interface Shape { n: number }\nexport type Name = string;', "import { Shape, Name as N } from '../b/y';"))).toEqual([]);
    expect((await files('export interface Shape { n: number }\nexport const Shape = 1;', "import { Shape } from '../b/y';"))).toHaveLength(1);
    expect((await files('export interface Shape { n: number }\nexport const run = 1;', "import { Shape, run } from '../b/y';"))).toHaveLength(1);
  });
  it('Swift: код внутри строки виден, строки с решётками и вложенные комментарии не съедают остаток', () => {
    const code = (t: string): string => bare(t, 'swift').code;
    expect(code('let a = "имя \\(Alpha.name(x["k"])) Слово"; Beta()')).toMatch(/^let a = " +\\\(Alpha\.name\(x\[" "\]\)\) +"; Beta\(\)$/);
    expect(code('let a = #""""#; Beta()')).toContain('Beta()');
    expect(code('let a = #"\\(Нет) \\#(Alpha.n)"#; Beta()')).toMatch(/^(?!.*Нет).*Alpha\.n.*Beta\(\)$/);
    expect(code('/* а /* б */ Gamma */ Beta()')).toMatch(/^ +Beta\(\)$/);
  });
  it('испорченный package.json расчёту не мешает', async () => {
    expect(await loops({ 'src/a/x.ts': 'export const x = 1;\n', 'fixtures/package.json': 'null', 'fixtures/b/package.json': '{' })).toEqual([]);
  });
  it('нарочно построенные файлы и тысячи папок расчёт не вешают', async () => {
    const big = [`import${' '.repeat(200_000)}`, 'import a\n'.repeat(20_000), `export {${' '.repeat(100_000)}`, `"${'\\"'.repeat(200_000)}`, `'${"/'".repeat(100_000)}`, '=/['.repeat(200_000), 'require(e);\n'.repeat(60_000), '/*'.repeat(100_000)].join('\n');
    const x = { dir: '/нет', files: [] };
    const time = async (files: Record<string, string>): Promise<number> => { const t = Date.now(); const list = new Map(Object.entries(files).map(([k, v]) => [k, v.split('\n')])); const g = await graph(x, { files: list, lines: [...list.values()].reduce((n, l) => n + l.length, 0) }); pairs(g); return Date.now() - t; };
    expect(await time({ 'src/a/x.ts': big, 'src/b/y.swift': `${'word\n'.repeat(20_000)}${'public '.repeat(20_000)}\n${'"""x'.repeat(20_001)}` })).toBeLessThan(3_000);
    expect(await time(Object.fromEntries(Array.from({ length: 5_000 }, (_, i) => [`src/p${i}/x.ts`, `import '../p${(i + 1) % 5_000}/x';`])))).toBeLessThan(3_000);
    expect(await time(Object.fromEntries(Array.from({ length: 1_000 }, (_, i) => [`src/f${i}.ts`, Array.from({ length: 20 }, (_, k) => `import './f${(i + k * 7 + 1) % 1_000}';`).join('\n')])))).toBeLessThan(3_000);
  });
  it('Swift: связь — это тип из другой части; одинаковые имена и слова в тексте не в счёт', async () => {
    const swift = (back: string): Record<string, string> => ({
      'App/Views/List.swift': 'import SwiftUI\nstruct ListView { let store: Store }\nstruct Same {}\n',
      'App/Services/Store.swift': `final class Store {\n${back}\n}\nstruct Same {}\n`,
    });
    expect(await loops(swift('  let a: ListView'))).toHaveLength(1);
    expect(await loops(swift('  // ListView\n  let s = "ListView"\n  let a: Same'))).toEqual([]);
  });
});

describe('правила агента', () => {
  it('длина считается вместе с подключёнными файлами', async () => {
    const lines = (n: number): string => Array.from({ length: n }, (_, i) => `- правило ${i}`).join('\n');
    expect((await one({ 'CLAUDE.md': `${lines(100)}\n@docs/more.md\n`, 'docs/more.md': lines(80) }, 'Г1'))?.verdict).toBe('yes');
    expect((await one({ 'CLAUDE.md': `${lines(100)}\n@docs/more.md\n`, 'docs/more.md': lines(120) }, 'Г1'))?.verdict).toBe('no');
    expect((await one({ 'a.ts': '' }, 'Г1'))?.verdict).toBe('no');
  });
  it('правила в одном файле, а другой к нему только отсылает словами — «нет»; подключён через @ — «да»', async () => {
    const main = '- правило один\n- правило два\n';
    const of = (claude: string): Promise<Fact | null> => one({ 'AGENTS.md': main, 'CLAUDE.md': claude }, 'Г1');
    expect((await of('Прочитай AGENTS.md\n'))?.verdict).toBe('no');
    expect((await of('Прочитай AGENTS.md\n'))?.why).toContain('@AGENTS.md');
    for (const t of ['@AGENTS.md\n', main]) expect([t, (await of(t))?.verdict]).toEqual([t, 'yes']);
  });
  it('подключение через третий файл видно, пустой файл — это «правил нет»', async () => {
    const main = '- правило один\n- правило два\n- правило три\n';
    expect((await one({ 'AGENTS.md': main, 'GEMINI.md': '@AGENTS.md\n', 'CLAUDE.md': '@GEMINI.md\n' }, 'Г1'))?.verdict).toBe('yes');
    expect((await one({ 'CLAUDE.md': '\n' }, 'Г1'))?.verdict).toBe('no');
  });
  it('нет файла правил — «нет» по обеим; есть — о проверке своей работы решает исполнитель', async () => {
    const all = ['Г1', 'Г4'];
    const bare = await facts(repo({ 'README.md': 'Проверка: `npm test`\n' }), all);
    for (const id of all) expect([id, bare.get(id)?.verdict]).toEqual([id, 'no']);
    const has = await facts(repo({ 'package.json': '{"scripts":{"test":"tsc"}}', 'AGENTS.md': 'Проверка: `npm test`\n' }), all);
    expect([has.get('Г1')?.verdict, has.get('Г4')]).toEqual(['yes', null]);
  });
  it('правила отдельной папкой или ссылкой — не «нет»: решает исполнитель', async () => {
    const all = ['Г1', 'Г4'];
    for (const f of ['.claude/rules/code.md', '.cursor/rules/a.mdc']) for (const v of (await facts(repo({ [f]: '- правило' }), all)).values()) expect([f, v]).toEqual([f, null]);
    const d = repo({ 'a.ts': '' });
    for (const v of (await compute(all, { git, repo: { dir: d, ref: 'HEAD' }, dir: d, files: list(d), left: ['CLAUDE.md'], net: null, now: Date.now() })).values()) expect(v).toBeNull();
    // Ссылкой бывает и сама папка правил.
    for (const v of (await compute(all, { git, repo: { dir: d, ref: 'HEAD' }, dir: d, files: list(d), left: ['.claude/rules'], net: null, now: Date.now() })).values()) expect(v).toBeNull();
  });
  it('устаревшие пути и команды', async () => {
    const files = { 'package.json': '{"scripts":{"check":"tsc"}}', 'src/a.ts': '' };
    expect((await one({ ...files, 'CLAUDE.md': 'Запусти `npm run check`, смотри `src/a.ts`\n' }, 'Г1'))?.verdict).toBe('yes');
    const f = await one({ ...files, 'CLAUDE.md': 'Запусти `npm run lint`, смотри `src/old.ts`\n' }, 'Г1');
    expect(f?.verdict).toBe('almost');
    expect(f?.why).toContain('src/old.ts');
  });
  it('команды в правилах: папка, другой проект, ключи make', async () => {
    const files = {
      'package.json': '{"scripts":{"check":"tsc"}}', 'web/package.json': '{"scripts":{"dev":"vite"}}', 'web/src/a.ts': '', 'Makefile': 'include common.mk\nbuild test: src\n\ttsc\nX := 1\n', 'common.mk': 'lint:\n\ttsc\n',
      'api/Makefile': '-include .env\nserve::\n\tgo run .\n', 'gen/Makefile': 'include $(ROOT)/rules.mk\n', 'ops/deploy.mk': 'ship:\n\tssh\n',
    };
    const say = async (text: string): Promise<string | undefined> => (await one({ ...files, 'CLAUDE.md': `Запусти \`${text}\`, потом \`web/src/a.ts\`\n` }, 'Г1'))?.verdict;
    for (const t of [
      'make build', 'make lint', 'make -C api serve', 'make --directory=api serve', 'make -j4 build', 'make -j 4 build test', 'make -f ops/deploy.mk ship', 'make V=1 build', 'cd api && make serve', 'cd web && npm run dev', 'cd web/src && npm run dev', '(cd api && make serve) && make build',
      // Не в этом проекте или собирается на ходу: не проверяем и не ругаем.
      'cd ../other && make nothing', 'cd ../other && npm run nothing', 'make -C ../other nothing', 'make -C ~/other nothing', 'make -C $DIR nothing', 'cd api && cd ../.. && make nothing', 'make <цель>', 'make -C gen nothing', 'make -f ../a.mk nothing',
    ]) expect([t, await say(t)]).toEqual([t, 'yes']);
    for (const t of ['make nothing', 'make -C api build', 'make -j4 nothing', 'make build nothing', 'cd api && make nothing', 'cd web && npm run check', 'npm run check && npm run nothing', 'make -f ops/deploy.mk build', 'cd web && make build', '(cd api && make serve) && make nothing']) expect([t, await say(t)]).toEqual([t, 'almost']);
  });
  it('звёздочка в пути: есть подходящий файл — путь верный', async () => {
    const files = { 'src/main/updater.ts': '', 'src/main/updates.ts': '', 'src/ui/a.ts': '' };
    const rule = async (p: string): Promise<string | undefined> => (await one({ ...files, 'CLAUDE.md': `Правишь \`${p}\` — проверь\n` }, 'Г1'))?.verdict;
    for (const p of ['src/main/updat*.ts', 'src/main/updat*', 'src/main/u*er.ts', 'src/m*n/updater.ts', 'src/main/u*t*s.ts', 'src/ma*/*', 'src/main/*', 'src/**']) expect([p, await rule(p)]).toEqual([p, 'yes']);
    // Звёздочка не переходит через папку, а части имени не накладываются друг на друга.
    for (const p of ['src/main/old*.ts', 'src/main/old*', 'src/upd*.ts', 'src/main/updater*er.ts']) expect([p, await rule(p)]).toEqual([p, 'almost']);
  });
  it('разрешение на любые команды — ранение', async () => {
    expect((await one({ '.claude/settings.json': '{"permissions":{"allow":["Bash(npm test)"]}}' }, 'Г9'))?.verdict).toBe('yes');
    expect((await one({ '.claude/settings.json': '{\n"permissions":{"allow":["Bash(*)"]}}' }, 'Г9'))?.verdict).toBe('no');
  });
});

it('расчёт ничего не меняет в проекте', async () => {
  const d = repo(NPM);
  const was = list(d).map((f) => readFileSync(join(d, f), 'utf8')).join('\0');
  await facts(d, COMPUTED);
  expect(list(d).map((f) => readFileSync(join(d, f), 'utf8')).join('\0')).toBe(was);
});

describe('обращения к модели', () => {
  const x = (files: Record<string, string>, left: string[] = []) => { const dir = repo(files); return { git, repo: { dir, ref: 'HEAD' }, dir, files: list(dir), left, net: null, now: Date.now() }; };
  const sure = async (files: Record<string, string>, left: string[] = []): Promise<string[]> => (await modelUse(x(files, left))).places.filter((p) => p.sure).map((p) => `${p.file}${p.line ? `:${p.line}` : ''}`);
  const BARE = { 'package.json': '{"name":"x","dependencies":{"left":"1.0.0"}}', 'src/a.ts': 'export const a = 1;\n', 'CLAUDE.md': '# Правила для Claude\n', '.claude/settings.json': '{}', 'README.md': 'Сделано с Claude Code\n' };
  it('библиотека, адрес, запуск программы и файл модели — точное место', async () => {
    expect(await sure({ ...BARE, 'package.json': '{"dependencies":{"@anthropic-ai/sdk":"1"}}' })).toEqual(['package.json']);
    expect(await sure({ ...BARE, 'package.json': '{"dependencies":{"ai":"5"}}' })).toEqual(['package.json']);
    expect(await sure({ ...BARE, 'src/b.ts': "\nawait fetch('https://api.openai.com/v1/responses');\n" })).toEqual(['src/b.ts:2']);
    expect(await sure({ ...BARE, 'src/c.ts': "spawn('claude', ['-p']);\n" })).toEqual(['src/c.ts:1']);
    expect(await sure({ 'Package.swift': '.package(url: "https://github.com/argmaxinc/WhisperKit", from: "0.9.0"),\n', 'Sources/App/a.swift': 'import FoundationModels\n' })).toEqual(['Package.swift:1', 'Sources/App/a.swift:1']);
    expect(await sure({ 'requirements.txt': 'anthropic==0.40\n', 'app/main.py': 'from anthropic import Anthropic\n' })).toEqual(['app/main.py:1', 'requirements.txt:1']);
    expect(await sure(BARE, ['models/small.gguf'])).toEqual(['models/small.gguf']);
  });
  it('расчёт «модели нет» знает все проверки «ИИ»: забытую пришлось бы спрашивать у исполнителя', () => {
    expect([...MODEL_CHECKS]).toEqual(kitOf('app').of('ai').map((c) => c.id));
  });
  it('модели нет — «не подходит» по всем проверкам; настройки агента и описания не в счёт', async () => {
    const r = await compute(MODEL_CHECKS, x(BARE));
    expect([...r.values()].map((f) => f?.verdict)).toEqual(MODEL_CHECKS.map(() => 'na'));
    expect(r.get('М1')!.why).toContain('не обращается к модели');
  });
  it('любое сомнение — вопрос исполнителю', async () => {
    const doubt: [string, Record<string, string>, string[]][] = [
      ['слово', { 'src/b.ts': "const systemPrompt = 'x';\n" }, []], ['только для разработки', { 'package.json': '{"devDependencies":{"openai":"1"}}' }, []],
      ['тест', { 'tests/a.test.ts': "fetch('https://api.openai.com/v1/responses');\n" }, []], ['комментарий', { 'src/b.ts': '// ответ LLM\n' }, []],
      ['незнакомый язык', { 'src/b.lua': 'local a = 1\n' }, []], ['код не показан', {}, ['src/huge.ts']], ['скрипт', { 'scripts/ask.sh': 'claude -p hi\n' }, []],
      ['сгенерированное', { 'src/api.gen.ts': "// DO NOT EDIT\nexport const u = 'https://api.anthropic.com/v1/messages';\n" }, []],
    ];
    for (const [name, more, left] of doubt) expect([name, (await compute(['М3'], x({ ...BARE, ...more }, left))).get('М3')]).toEqual([name, null]);
  });
  it('своя обёртка над моделью и незнакомый поставщик: «модели нет» не говорим', async () => {
    for (const line of ['struct ClaudeService { let url = "https://my.app/ask" }', "new OpenAIClient('/api/ask')", 'AnthropicClient(url: base)', "fetch(`${base}/api/paas/v4/chat/completions`)", "send({ model: 'glm-4.6' })", "messages: [{ role: 'user', content }]"]) {
      expect([line, (await compute(['М3'], x({ ...BARE, 'src/b.ts': `${line}\n` }))).get('М3')]).toEqual([line, null]);
    }
  });
  it('похожее слово в файле сборки и свой адрес сообщений — сомнение, а не модель', async () => {
    const files = { ...BARE, 'pom.xml': '<artifactId>shade</artifactId>\n<transformers>\n', 'App.xcodeproj/project.pbxproj': 'A1 /* whisper.caf in Resources */ = {isa = PBXBuildFile; };\n', 'pyproject.toml': 'description = "openai style notes"\n', 'src/chat.ts': "app.get('/v1/messages', list);\n" };
    expect(await sure(files)).toEqual([]);
    expect((await compute(['М3'], x(files))).get('М3')).toBeNull();
    expect(await sure({ ...BARE, 'pom.xml': '<artifactId>openai-java</artifactId>\n', 'App.xcodeproj/project.pbxproj': 'repositoryURL = "https://github.com/argmaxinc/WhisperKit";\n' })).toEqual(['App.xcodeproj/project.pbxproj:1', 'pom.xml:1']);
  });
  it('сбой поиска — тоже вопрос исполнителю, а не «неизвестно»', async () => {
    const broken = { ...x(BARE), files: null as unknown as string[] };
    expect((await compute(['М1'], broken)).get('М1')).toBeNull();
  });
  it('свежесть замера считается от файлов с запросами, а не от любой правки', async () => {
    const use = await modelUse(x({ ...BARE, 'package.json': '{"dependencies":{"openai":"1"}}', 'src/ask.ts': "import OpenAI from 'openai';\nconst c = new OpenAI();\n", 'src/prompts/system.ts': 'export const s = 1;\n', 'src/field.ts': "const prompt = 'Имя';\n" }));
    expect(modelFiles(use).sort()).toEqual(['src/ask.ts', 'src/prompts/system.ts']);
    expect(modelsText(use)).toContain('src/ask.ts:1');
  });
});

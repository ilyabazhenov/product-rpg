import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compute, COMPUTED, type Fact, type Net } from '../src/facts/index.ts';
import { lockedVersions } from '../src/facts/deps.ts';
import { hideSecrets } from '../src/facts/secrets.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { commit, repo } from './helpers.ts';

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
    const r = await facts(repo(NPM), ['Б2', 'Т2', 'Т3']);
    for (const id of ['Б2', 'Т2', 'Т3']) expect([id, r.get(id)?.verdict]).toEqual([id, 'unknown']);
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

describe('правила агента', () => {
  it('длина считается вместе с подключёнными файлами', async () => {
    const lines = (n: number): string => Array.from({ length: n }, (_, i) => `- правило ${i}`).join('\n');
    expect((await one({ 'CLAUDE.md': `${lines(100)}\n@docs/more.md\n`, 'docs/more.md': lines(80) }, 'Г3'))?.verdict).toBe('yes');
    expect((await one({ 'CLAUDE.md': `${lines(100)}\n@docs/more.md\n`, 'docs/more.md': lines(120) }, 'Г3'))?.verdict).toBe('no');
    expect((await one({ 'a.ts': '' }, 'Г3'))?.verdict).toBe('no');
  });
  it('устаревшие пути и команды', async () => {
    const files = { 'package.json': '{"scripts":{"check":"tsc"}}', 'src/a.ts': '' };
    expect((await one({ ...files, 'CLAUDE.md': 'Запусти `npm run check`, смотри `src/a.ts`\n' }, 'Г2'))?.verdict).toBe('yes');
    const f = await one({ ...files, 'CLAUDE.md': 'Запусти `npm run lint`, смотри `src/old.ts`\n' }, 'Г2');
    expect(f?.verdict).toBe('almost');
    expect(f?.why).toContain('src/old.ts');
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

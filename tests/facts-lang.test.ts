import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { NO_MODEL } from '../src/core/checks.ts';
import { isMarked } from '../src/core/marks.ts';
import { OUR_MARKS } from '../src/core/quest.ts';
import { MASK } from '../src/core/refute.ts';
import type { Fact, Net } from '../src/facts/index.ts';
import { en } from '../src/facts/words/en.ts';
import { ru } from '../src/facts/words/ru.ts';
import type { Lang } from '../src/lang/index.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { asar, commit, put, repo, tmp } from './helpers.ts';

const RUSSIAN = /[а-яё«»№]/i;
const git = createGit(createPrograms());
const list = (d: string, at = d): string[] => readdirSync(at).flatMap((n) => { const p = join(at, n); return n === '.git' ? [] : statSync(p).isDirectory() ? list(d, p) : [relative(d, p)]; });
// Собираем из частей, чтобы в нашем репозитории не было похожей на ключ строки.
const KEY = ['sk', 'ant', 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi5C'].join('-');

/** Язык держится на константах модулей, поэтому каждый раз загружаем их заново. */
async function speak<T>(lang: Lang, run: () => Promise<T>): Promise<T> {
  vi.resetModules();
  (await import('../src/lang/index.ts')).setLang(lang);
  try { return await run(); } finally { vi.resetModules(); }
}
const both = async <T>(run: (lang: Lang) => Promise<T>): Promise<[T, T]> => [await speak('ru', () => run('ru')), await speak('en', () => run('en'))];

describe('словарь расчётов', () => {
  const shape = (v: unknown): unknown => (typeof v === 'function' ? v.length : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v);
  it('ключи и число аргументов на двух языках одинаковые', () => expect(shape(en)).toEqual(shape(ru)));
  it('в английском нет русских букв и кавычек', () => expect(readFileSync('src/facts/words/en.ts', 'utf8').split('\n').filter((l) => RUSSIAN.test(l))).toEqual([]));
  it('«модели нет» сказано теми же словами, что в самих проверках', () => {
    expect(ru.models.none).toBe(NO_MODEL);
    expect((JSON.parse(readFileSync('checks/en/app.json', 'utf8')) as { own: Record<string, { na?: string }> }).own['М1']!.na).toBe(en.models.none);
  });
});

interface Case { id: string; files: Record<string, string>; verdict: Fact['verdict']; net?: Net; /** Готовая сборка рядом с проектом. */ build?: Record<string, string | Buffer>; /** Второй коммит поверх первого. */ next?: Record<string, string> }
const osv = (hits: Record<string, string[]>, recs: Record<string, unknown> = {}): Net => ({
  json: async (url, body) => {
    if (url.endsWith('django.json')) return [{ cycle: '5.2', eol: '2090-12-20' }, { cycle: '4.2', eol: '2020-01-01' }];
    if (url.endsWith('querybatch')) return { results: (body as { queries: { package: { name: string } }[] }).queries.map((q) => ({ vulns: (hits[q.package.name] ?? []).map((id) => ({ id })) })) };
    return recs[decodeURIComponent(url.split('/').at(-1)!)] ?? null;
  },
  github: async () => { throw new Error('gh'); },
});
const NPM = { 'package.json': '{"dependencies":{"left":"^1.0.0"}}', 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/left': { version: '1.0.0' } } }), 'src/a.ts': 'export const a = 1;\n' };
const HIGH = { 'GHSA-1': { database_specific: { severity: 'HIGH' }, summary: 'Hole' } };
const django = (v: string): Record<string, string> => ({ 'requirements.txt': `# via x\ndjango==${v}\n`, 'a.py': 'x\n' });
const APP = 'release/mac-arm64/Demo.app/Contents/Resources/app.asar';
const CASES: Record<string, Case> = {
  'ключ в истории': { id: 'Б1', files: { 'src/a.ts': `const k = '${KEY}';\n` }, next: { 'src/a.ts': 'const k = 1;\n' }, verdict: 'no' },
  'ключ в готовой сборке': { id: 'Б1', files: { 'src/a.ts': 'const a = 1;\n' }, build: { [APP]: asar({ 'out/main.js': `const k = "${KEY}";` }) }, verdict: 'no' },
  'сборку не прочитать': { id: 'Б1', files: { 'src/a.ts': 'const a = 1;\n' }, build: { [APP]: 'not an archive, just a long enough text' }, verdict: 'unknown' },
  'секретов нет': { id: 'Б1', files: { 'src/a.ts': 'const a = 1;\n' }, verdict: 'yes' },
  'уязвимость и пробел': { id: 'Б2', files: { ...NPM, 'requirements.txt': 'flask\nurllib3\n' }, net: osv({ left: ['GHSA-1'] }, HIGH), verdict: 'no' },
  'вредоносный пакет': { id: 'Б2', files: NPM, net: osv({ left: ['MAL-1'] }, { 'MAL-1': { summary: 'Bad' } }), verdict: 'no' },
  'только пробелы': { id: 'Б2', files: { ...NPM, 'requirements.txt': 'flask\n', 'go.mod': 'module a.b/c\ngo 1.16\nrequire golang.org/x/net v0.1.0\n', 'ios/Podfile.lock': 'PODS:\n', Dockerfile: 'FROM node:24\n' }, net: osv({}), verdict: 'unknown' },
  'язык без файла зависимостей': { id: 'Б2', files: { 'main.c': 'int main() { return 0; }\n' }, net: osv({}), verdict: 'unknown' },
  'уязвимостей нет': { id: 'Б2', files: NPM, net: osv({}), verdict: 'yes' },
  'версии не закреплены': { id: 'Т4', files: { 'package.json': NPM['package.json'] }, verdict: 'no' },
  'платформа жива': { id: 'Т1', files: django('5.2.1'), net: osv({}), verdict: 'yes' },
  'платформа снята': { id: 'Т1', files: django('4.2.1'), net: osv({}), verdict: 'no' },
  'правил нет': { id: 'Г1', files: { 'a.ts': '' }, verdict: 'no' },
  'правила длинные и устарели': { id: 'Г1', files: { 'CLAUDE.md': `${'- rule\n'.repeat(201)}Read \`src/gone.ts\`\n`, 'src/a.ts': '' }, verdict: 'no' },
  'агенту можно всё': { id: 'Г9', files: { '.claude/settings.json': '{"permissions":{"allow":["Bash"]}}' }, verdict: 'no' },
  'ключ в настройках агента': { id: 'Г9', files: { '.mcp.json': `{"key":"${KEY}"}` }, verdict: 'no' },
  'путь автора': { id: 'П5', files: { 'src/a.ts': 'const p = "/Users/vasya/projects/x";\n' }, verdict: 'no' },
  'модели нет': { id: 'М1', files: { 'src/a.ts': 'const a = 1;\n' }, verdict: 'na' },
  'оформление пёстрое': { id: 'И11', files: { 'src/a.css': Array.from({ length: 40 }, (_, i) => `.t${i} { font-size: ${10 + i}px; color: #${(i * 7919 + 4096).toString(16).padStart(6, '0')}; }`).join('\n') }, verdict: 'no' },
};

describe('расчёт на двух языках', () => {
  const run = async ({ id, files, net, build, next }: Case): Promise<[Fact, Fact]> => {
    const dir = repo(files);
    if (next) commit(dir, next);
    const project = tmp();
    if (build) put(project, build);
    return both(async () => (await (await import('../src/facts/index.ts')).compute([id], { git, repo: { dir, ref: 'HEAD' }, dir, files: list(dir), left: [], net: net ?? null, now: Date.now(), builds: [project] })).get(id)!);
  };
  /** Всё, кроме слов: по этому программа решает. `gaps` сравнивают с прежними, поэтому и они от языка не зависят. */
  const bones = (f: Fact): unknown => ({ verdict: f.verdict, gaps: f.gaps, offline: f.offline, evidence: f.evidence.map(({ kind, file, line, quote, commit: c, status }) => ({ kind, file, line, quote, commit: c, status })) });

  it.each(Object.entries(CASES))('%s: ответ, доказательства и файлы те же, слова английские', async (_, c) => {
    const [a, b] = await run(c);
    expect(a.verdict).toBe(c.verdict);
    expect(bones(b)).toEqual(bones(a));
    expect(a.why).toMatch(RUSSIAN);
    expect(JSON.stringify([b.why, b.evidence])).not.toMatch(RUSSIAN);
    expect(JSON.stringify([a, b])).not.toContain(KEY);
  });
  it('фразы, по которым программа решает, узнаются на обоих языках и склеены грамотно', async () => {
    const [evilRu, evilEn] = await run(CASES['вредоносный пакет']!);
    expect([evilRu.why, evilEn.why].map((w) => isMarked('evil', w))).toEqual([true, true]);
    expect(evilEn.why).toBe('Malicious package: left 1.0.0. Remove this version and change the keys and passwords that were on the computer where it was installed.');
    const [ruBuild, enBuild] = await run(CASES['сборку не прочитать']!);
    expect([ruBuild.why, enBuild.why].map((w) => isMarked('unread', w))).toEqual([true, true]);
    expect(enBuild.why).toContain('. But the finished build could not be read in full: release/');
  });
  it('даты и числа по-английски', async () => {
    expect((await run(CASES['платформа жива']!)).map((f) => f.why)).toEqual(['Django 5.2.1 поддерживается до 20.12.2090', 'Django 5.2.1 is supported until December 20, 2090']);
    expect((await run(CASES['уязвимость и пробел']!))[1].why).toBe('Critical or high vulnerabilities in left 1.0.0. Not checked: requirements.txt (versions are not pinned: flask, urllib3).');
    expect((await run(CASES['путь автора']!))[1].why).toBe('Won’t work on another computer: 1 path from the author’s computer, for example in src/a.ts');
  });
});

it('спрятанный секрет помечен одинаково, и метку узнают на любом языке', async () => {
  const text = `a ${KEY} b\nDB_PASSWORD="Zk8vQ2pLr9"\npostgres://me:Zk8vQ2pLr9@db.acme.io/x`; // leak-ok
  const [a, b] = await both(async () => (await import('../src/facts/secrets.ts')).hideSecrets(text));
  expect(b).toBe(a);
  expect(b.split('\n').map((l) => MASK.test(l))).toEqual([true, true, true]);
  expect(b).not.toMatch(/q7Rk2vLp|Zk8vQ2pLr9/);
});

describe('чаты на двух языках', () => {
  const said = (at: string, content: unknown, type = 'user'): string => JSON.stringify({ type, timestamp: at, message: { content } });
  const AT = '2026-12-10T12:30:00.000Z';
  const talk = said(AT, 'Checked it live: everything works');
  const asked = said(AT, [{ type: 'tool_use', id: 't1', name: 'mcp__levels__get_hero', input: {} }], 'assistant');
  const back = (text: string): string => said(AT, [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text }] }]);
  /** Выписки, которые получит исполнитель: имя чата → текст. */
  async function read(chats: Record<string, string[]>, exclude: string | readonly string[] = OUR_MARKS.quest): Promise<Record<string, string>> {
    const was = process.env.CLAUDE_CONFIG_DIR;
    const root = tmp();
    const dir = tmp();
    process.env.CLAUDE_CONFIG_DIR = root;
    try {
      put(dir, { 'a.ts': '' });
      put(root, Object.fromEntries(Object.entries(chats).map(([n, l]) => [`projects/${dir.replace(/[^A-Za-z0-9]/g, '-')}/${n}.jsonl`, `${l.join('\n')}\n`])));
      const { prepare } = await import('../src/facts/prepared.ts');
      await prepare({ git, repo: null, dir, files: ['a.ts'], left: [], net: null, now: Date.now() }, { folder: null, github: [], chats: { dirs: [dir], exclude, marks: OUR_MARKS.agent } });
      const at = join(dir, 'productrpg-facts/chats');
      return Object.fromEntries(readdirSync(at).sort().map((f) => [f, readFileSync(join(at, f), 'utf8')]));
    } finally { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; }
  }

  it('наше задание и ответ агенту на любом языке доказательством не становятся, каким бы ни был язык программы', async () => {
    const chats = {
      'task-ru0': [talk, said(AT, 'Задание ProductRPG: Demo')], 'task-en0': [talk, said(AT, 'ProductRPG task: Demo')],
      'back-ru0': [talk, asked, back('Ответ ProductRPG. Demo')], 'back-en0': [talk, asked, back('ProductRPG reply. Demo')],
      'ok-plain': [talk],
    };
    for (const got of await both(() => read(chats))) expect(Object.keys(got)).toEqual(['2026-12-10-ok-plain.md']);
    // Одна строка вместо списка тоже годится.
    expect(Object.keys(await read(chats, 'ProductRPG task'))).toEqual(['2026-12-10-ok-plain.md', '2026-12-10-task-ru0.md']);
  });
  it('выписка всегда русская, и разговор до правки не засчитывается', async () => {
    const [a, b] = await both(async (lang) => {
      const [[name, text]] = Object.entries(await read({ abcdefgh: [talk] })) as [[string, string]];
      const { judge } = await import('../src/core/evidence.ts');
      const { kitOf } = await import('../src/core/checks.ts');
      const file = `productrpg-facts/chats/${name}`;
      const answer = async (ui: string): Promise<{ verdict: string; refused: boolean; status: string }> => {
        const r = await judge({ id: 'И1', verdict: 'yes', why: 'w', exceptions: [], evidence: [{ kind: 'record', file, quote: 'Checked it live', status: 'claimed' }] }, { ...kitOf('app').get('И1')!, after: 'ui' }, { lines: async (f) => (f === file ? text.split('\n') : null), writtenAt: async () => null, commitDate: async () => null, urlAnswers: async () => false }, { ui });
        return { verdict: r.verdict, refused: r.problem !== undefined, status: r.evidence[0]!.status };
      };
      return { lang, text, before: await answer('2026-12-10T12:00:00Z'), sameDay: await answer('2026-12-10T13:00:00Z'), nextDay: await answer('2026-12-11T09:00:00Z') };
    });
    expect(a.text).toBe('Пользователь, 12:30:\nChecked it live: everything works');
    expect({ ...b, lang: 'ru' }).toEqual(a);
    // Правка раньше разговора — сверено. Позже в тот же день — только со слов. На другой день — не принято.
    expect(b.before).toEqual({ verdict: 'yes', refused: false, status: 'verified' });
    expect(b.sameDay.status).toBe('claimed');
    expect(b.nextDay).toMatchObject({ refused: true, status: 'failed' });
  });
});

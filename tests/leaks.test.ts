import { cpSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { added, fileLeak, leaksIn, parsePrivate, textOf } from '../scripts/leaks.ts';
import { commit, g, program, put, repo, tmp } from './helpers.ts';

// Собираем из частей, чтобы проверка не останавливала коммит с этим файлом.
const KEY = ['sk', 'ant', 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi5C'].join('-');
const MAIL = ['ivan.petrov', 'gmail.com'].join('@');
const PHONE = ['+7 916', '555-12-34'].join(' ');
const CARD = ['4111', '1111', '1111', '1111'].join(' ');
const IP = [51, 15, 20, 7].join('.');
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'dozjgNryP4J3jVmN'].join('.');
const PASS = ['Zk8v', 'Q2pLr9'].join('');
const mine = parsePrivate('# список\nМой Продукт\npath:docs/inner/\n', 'masha');

describe('утечки в строке', () => {
  it('находит ключи, токены и личные данные', () => {
    for (const [line, kind] of [
      [`const k = '${KEY}';`, 'ключ OpenAI или Anthropic'], [`Authorization: ${JWT}`, 'токен JWT'], [`dbPassword: '${PASS}'`, 'пароль или ключ в значении'],
      [`пишите на ${MAIL}`, 'почта'], [`тел. ${PHONE}`, 'телефон'], [CARD, 'номер карты'], [`ssh root@${IP}`, 'адрес сервера'],
      [`Звоните ${PHONE}.`, 'телефон'], [`Сервер ${IP}.`, 'адрес сервера'], [`const password: string = '${PASS}';`, 'пароль или ключ в значении'], [`password := "${PASS}"`, 'пароль или ключ в значении'],
      [`DB_PASS = "a$(${PASS}"`.replace('$(', '$['), 'пароль или ключ в значении'], [`k: ${['xai', 'q7Rk2vLp9TzXw4Nc8BmHs3JdFg6YuEaV1oPi'].join('-')}`, 'ключ xAI'],
      [['', 'Users', 'masha', 'app'].join('/'), 'личное слово или путь'], ['это мой-продукт', 'личное слово или путь'], ['class МойПродукт', 'личное слово или путь'],
    ] as const) expect([line, leaksIn(line, mine)]).toEqual([line, [kind]]);
  });
  it('обычный код не трогает', () => {
    for (const line of [
      'const token = process.env.API_TOKEN2;', "apiKey: 'your-api-key-123'", 'git@github.com:me/app.git', 'a@users.noreply.github.com', 'url(icon@2x.png)', '127.0.0.1', '192.168.1.10',
      'Mozilla/5.0 Chrome/143.0.0.0 Safari', 'version: 4.5.6.7', "tokenKind: 'access-token-v2'", 'id 89161234567', 'const pass = check1(value2);', '/Users/anna/x', '1734771600000', 'Electron 43.10.1', '@media (max-width: 900px)', `const k = '${KEY}'; // leak-ok`,
    ]) expect([line, leaksIn(line, mine)]).toEqual([line, []]);
  });
  it('без кавычек — только в настройках и текстах', () => {
    expect(leaksIn(`Пароль: ${PASS}`, mine, 'docs/a.md')).toEqual(['пароль или ключ в значении']);
    expect(leaksIn(`const token = ${PASS};`, mine, 'src/a.ts')).toEqual([]);
  });
  it('не зависает на длинной строке без пробелов', () => {
    const t = Date.now();
    leaksIn('0123456789abcdef'.repeat(30_000), mine);
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it('читает UTF-16, а картинку считает двоичной', () => {
    const le = Buffer.from(`k = ${KEY}\n`, 'utf16le');
    for (const b of [le, Buffer.concat([Buffer.from([0xff, 0xfe]), le]), Buffer.from(le).swap16()]) expect(textOf(b)?.text).toContain(KEY);
    expect(textOf(readFileSync('build/icon.icns'))).toBeNull();
  });
  it('узнаёт опасные и внутренние файлы', () => {
    for (const f of ['.env', 'app/.env.production', 'keys.json', 'cert/app.p12', 'id_ed25519', 'prod.env', '.envrc', 'docs/inner/a.md']) expect([f, fileLeak(f, mine)]).toEqual([f, expect.any(String)]);
    for (const f of ['.env.example', 'example.env', 'src/main/keys.ts', 'docs/a.md']) expect([f, fileLeak(f, mine)]).toEqual([f, null]);
  });
  it('считает строки в разнице, даже если они похожи на её заголовки', () => {
    expect(added('--- a/x\n+++ b/x\n@@ -1,2 +5,2 @@ f\n-old\n+++ i\n+new')).toEqual([[5, '++ i'], [6, 'new']]);
  });
});

describe('хуки', () => {
  const was = { ...process.env };
  const as = (mail: string): void => { process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = mail; };
  beforeAll(() => { as('1+me@users.noreply.github.com'); });
  afterAll(() => { process.env = was; });
  /** Как после `npm run hooks`; сам скрипт — ссылкой на наш. */
  const hooked = (): string => {
    const d = repo({ 'a.ts': 'const a = 1;\n', '.gitignore': 'scripts\n' });
    mkdirSync(join(d, '.git/hooks'), { recursive: true });
    cpSync('.githooks', join(d, '.git/hooks'), { recursive: true });
    symlinkSync(resolve('scripts'), join(d, 'scripts'));
    return d;
  };
  const refused = (d: string, files: Record<string, string>, msg?: string): string => {
    const before = g(d, 'rev-parse', 'HEAD');
    let err = '';
    try { commit(d, files, msg); } catch (e) { err = String((e as { stderr: string }).stderr); }
    expect(g(d, 'rev-parse', 'HEAD')).toBe(before);
    return err;
  };
  it('чистый коммит проходит, ключ останавливает и не печатается', () => {
    const d = hooked();
    commit(d, { 'src/b.ts': 'const b = 2;\n' });
    const err = refused(d, { 'src/ключи.ts': `const a = 1;\nconst k = '${KEY}';\n` });
    expect(err).toContain('src/ключи.ts:2 — ключ OpenAI');
    expect(err).not.toContain(KEY);
  });
  it('смотрит то, что готово к коммиту, а не файл на диске', () => {
    const d = hooked();
    put(d, { 'a.ts': `const k = '${KEY}';\n` });
    g(d, 'add', '-A');
    put(d, { 'a.ts': 'const k = 1;\n' });
    expect(() => g(d, 'commit', '-m', 'x')).toThrow(/a\.ts:1/);
  });
  it('останавливает текст коммита, личную почту автора и путь в двоичном файле', () => {
    const d = hooked();
    expect(refused(d, { 'b.ts': '1\n' }, `#5 спасибо ${MAIL}`)).toContain('текст коммита:1 — почта');
    put(d, { '.git/info/private-words': 'Мой Продукт\n' });
    expect(refused(d, { 'b.png': '\0\0мой продукт\0' })).toContain('b.png — личное слово');
    g(d, 'rm', '-q', '--cached', '-f', 'b.png');
    as(MAIL);
    try { expect(refused(d, { 'b.png': '\0' })).toContain('автор коммита — личная почта'); } finally { as('1+me@users.noreply.github.com'); }
  });
  it('работает и в отдельной папке ветки, где самих хуков нет', () => {
    const d = hooked();
    const w = join(tmp(), 'w');
    g(d, 'worktree', 'add', '-q', '--orphan', '-b', 'pages', w);
    put(w, { 'index.html': `<p>${MAIL}</p>\n` });
    g(w, 'add', '-A');
    expect(() => g(w, 'commit', '-m', 'x')).toThrow(/index\.html:1 — почта/);
  });
  it('пропал скрипт — коммита нет', () => {
    const d = hooked();
    renameSync(join(d, 'scripts'), join(d, '.git/away'));
    expect(refused(d, { 'b.ts': '1\n' })).toContain('нет scripts/leaks.ts');
  });
  it('ищет ключ внутри двоичного файла и в его имени, имя не печатает', () => {
    const d = hooked();
    writeFileSync(join(d, 'b.dat'), Buffer.concat([Buffer.from([0, 1, 2, 0, 0, 0, 255]), Buffer.from(` ${KEY} `)]));
    const err = refused(d, { [`${KEY}.txt`]: '1\n' });
    expect(err).toContain('b.dat — ключ OpenAI или Anthropic внутри');
    expect(err).toContain('в имени файла');
    expect(err).not.toContain(KEY);
  });
  it('подсказки git в редакторе не считаются текстом коммита', () => {
    const d = hooked();
    put(d, { 'b.ts': '1\n', [`${MAIL}.txt`]: 'x\n' });
    g(d, 'add', 'b.ts');
    const bin = tmp();
    program(bin, 'editor', 'printf "ok\\n" | cat - "$1" > "$1.n" && mv "$1.n" "$1"');
    process.env.GIT_EDITOR = join(bin, 'editor');
    try { g(d, 'commit'); } finally { delete process.env.GIT_EDITOR; }
    expect(g(d, 'log', '-1', '--format=%B')).toBe('ok');
  });
  it('хуки одинаковы для коммита и слияния', () => {
    expect(readFileSync('.githooks/pre-merge-commit', 'utf8')).toBe(readFileSync('.githooks/pre-commit', 'utf8'));
  });
});

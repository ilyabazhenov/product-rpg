import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createReader, type Lines } from '../src/runners/apiTools.ts';
import { box, put, tmp } from './helpers.ts';

describe('чтение снимка', () => {
  it('файлы, поиск и чтение с номерами строк', async () => {
    const steps: string[] = [];
    const r = createReader(join(box(), 'hero'), new AbortController().signal, (s) => steps.push(s));
    expect((await r.run('list_files', {}, 9_000)).split('\n')).toEqual(['README.md', 'src/a.ts', '']);
    expect(await r.run('list_files', { pattern: '*.ts' }, 9_000)).toBe('src/a.ts\n');
    expect(await r.run('search', { pattern: 'two = \\d+' }, 9_000)).toBe('src/a.ts:2:const two = 22;');
    expect(await r.run('search', { pattern: 'можно', ignore_case: true, files: 'src/**' }, 9_000)).toContain('src/a.ts:1:');
    expect(await r.run('search', { pattern: 'можно', files: '*.md' }, 9_000)).toBe('Ничего не нашлось');
    expect(await r.run('search', { pattern: '(' }, 9_000)).toContain('Ошибка в выражении');
    expect(await r.run('read_file', { path: 'src/a.ts', from: 2 }, 9_000)).toBe('2\tconst two = 22;\n3\t\n');
    expect(await r.run('read_file', { path: './src/a.ts', lines: 1 }, 9_000)).toContain('дальше — from: 2');
    expect(await r.run('read_file', { path: 'src' }, 9_000)).toContain('папка');
    expect(steps).toContain('src/a.ts');
  });
  it('маски видят имена с точкой, папки и скобки', async () => {
    const d = tmp();
    put(d, { '.github/workflows/ci.yml': 'run\n', '.claude/rules.md': 'run\n', '.eslintrc': 'run\n', 'src/a.yml': 'run\n', 'src/in/b.ts': 'run\n', 'app/[id]/page.tsx': 'run\n', 'README.md': 'run\n', '.env': 'run\n' });
    const r = createReader(d, new AbortController().signal);
    const list = async (pattern: string): Promise<string> => (await r.run('list_files', { pattern }, 9_000)).trim().split('\n').join(' ');
    for (const m of ['*.yml', '**/*.yml', '**/*.{yml,yaml}', './**/*.yml', `${d}/**/*.yml`]) expect(await list(m), m).toBe('.github/workflows/ci.yml src/a.yml');
    for (const m of ['.github/**', '.github', '.github/', '{.github,.gitlab}/**', '.github/workflows', '**/.github/**', '.*/**/*.yml']) expect(await list(m), m).toBe('.github/workflows/ci.yml');
    for (const m of ['src', 'src/', './src', 'src/**']) expect(await list(m), m).toBe('src/a.yml src/in/b.ts');
    expect(await list('src/*')).toBe('src/a.yml');
    for (const m of ['app/[id]/**', 'app/[id]', '[id]', 'app/[id]/*.tsx', 'app/[id]/page.tsx']) expect(await list(m), m).toBe('app/[id]/page.tsx');
    expect(await list('src/[a-c].yml')).toBe('src/a.yml');
    expect(await list('*.eslintrc')).toBe('.eslintrc');
    expect(await list('*.md')).toBe('.claude/rules.md README.md');
    for (const m of ['**', '*', '.', '**/*']) expect((await list(m)).split(' '), m).toHaveLength(7);
    expect(await list('.env')).toBe('Таких файлов нет');
    expect(await r.run('search', { pattern: 'run', files: '**/*.yml' }, 9_000)).toContain('.github/workflows/ci.yml:1:run');
  });
  it('наружу, по ссылке и к секретам не попасть', async () => {
    const root = box();
    const dir = join(root, 'hero');
    const r = createReader(dir, new AbortController().signal);
    const said = await Promise.all([
      ...['../other/secret.txt', join(root, 'other/secret.txt'), 'link.txt', '.env', './.env', `${dir}/.env`, `${dir}/../other/secret.txt`, '/etc/passwd'].map((path) => r.run('read_file', { path }, 9_000)),
      ...['ЧУЖОЙ', 'СЕКРЕТ'].map((pattern) => r.run('search', { pattern }, 9_000)), r.run('search', { pattern: 'ЧУЖОЙ', files: '../**' }, 9_000), r.run('search', { pattern: '-f/etc/passwd' }, 9_000),
      r.run('list_files', { pattern: '../**' }, 9_000), r.run('write_file', { path: 'x' }, 9_000),
    ]);
    for (const s of said) expect(s).not.toMatch(/ЧУЖОЙ-ФАЙЛ|СЕКРЕТ-ENV|root:/);
    expect(readdirSync(dir).sort()).toEqual(['.env', 'README.md', 'link.txt', 'src']);
  });
  it('соседние строки: путь один раз, разрывы видны, закрытые файлы не попадают', async () => {
    const d = tmp();
    const rows = (hit: number[]): string => Array.from({ length: 30 }, (_, i) => (hit.includes(i + 1) ? `цель ${i + 1}` : `ряд ${i + 1}`)).join('\n');
    put(d, { 'a.ts': rows([2, 4, 20]), 'b.ts': rows([1]), '.env': 'сосед\nцель СЕКРЕТ\nсосед' });
    const r = createReader(d, new AbortController().signal);
    const said = await r.run('search', { pattern: 'цель', context: 1 }, 9_000);
    expect(said.split('\n\n').sort()).toEqual(['a.ts\n1-\tряд 1\n2:\tцель 2\n3-\tряд 3\n4:\tцель 4\n5-\tряд 5\n…\n19-\tряд 19\n20:\tцель 20\n21-\tряд 21', 'b.ts\n1:\tцель 1\n2-\tряд 2']);
    expect(await r.run('search', { pattern: 'цель', files: 'b.ts', context: '1' }, 9_000)).toBe('b.ts\n1:\tцель 1\n2-\tряд 2');
    // Больше предела не показываем, а нелепое число — как без соседей.
    expect((await r.run('search', { pattern: 'цель 20', context: 500 }, 9_000)).split('\n')).toHaveLength(22);
    for (const context of [0, -3, 'много', null]) expect(await r.run('search', { pattern: 'цель 20', context }, 9_000)).toBe('a.ts:20:цель 20');
    expect(await r.run('search', { pattern: 'цель', context: 9 }, 40)).toContain('это не всё');
  });
  it('несколько мест одним вызовом: свои номера строк, ошибка одного не мешает другим', async () => {
    const steps: unknown[] = [];
    const r = createReader(join(box(), 'hero'), new AbortController().signal, (what, why) => steps.push([what, why]));
    const said = await r.run('read_file', { places: [{ path: 'src/a.ts', from: 2, lines: 1 }, { path: 'нет.ts' }, { path: '.env' }, { path: '../other/secret.txt' }, { path: 'README.md' }], why: 'сверяет' }, 9_000);
    expect(said).toMatch(/^=== src\/a\.ts\n2\tconst two = 22;\n… всего строк 3, дальше — from: 3\n\n=== нет\.ts\nФайла нет\.ts в проекте нет\n/);
    expect(said).toContain('=== .env\nЭтот файл закрыт');
    expect(said).toMatch(/=== README\.md\n1\t/);
    expect(said).not.toMatch(/ЧУЖОЙ-ФАЙЛ|СЕКРЕТ-ENV/);
    expect(steps).toEqual(['src/a.ts', 'нет.ts', '.env', '../other/secret.txt', 'README.md'].map((f) => [f, 'сверяет']));
    // Как пишут модели: одно место без списка, список строкой, одни пути.
    const one = await r.run('read_file', { path: 'src/a.ts', from: 2 }, 9_000);
    for (const places of [[{ path: 'src/a.ts', from: 2 }], { path: 'src/a.ts', from: '2' }, '[{"path":"src/a.ts","from":2}]']) expect(await r.run('read_file', { places }, 9_000)).toBe(one);
    expect(await r.run('read_file', { places: 'src/a.ts' }, 9_000)).toBe(await r.run('read_file', { path: 'src/a.ts', places: [] }, 9_000));
    // Общий путь на все куски, строки прямо в пути, пути списком в прежнем поле.
    for (const args of [{ path: 'src/a.ts', places: [{ from: 2 }] }, { places: ['src/a.ts:2-3'] }, { path: 'src/a.ts:2' }, { path: ['src/a.ts:2'] }, { places: [{ path: 'src/a.ts:2-3' }] }, { path: 'src/a.ts:1', from: 2 }]) expect(await r.run('read_file', args, 9_000)).toBe(one);
    // Не разобрали — так и говорим: «в проекте нет» модель поняла бы как отсутствие файла.
    for (const places of ['[{"path":"src/a.ts"},]', "['src/a.ts','README.md']"]) expect(await r.run('read_file', { places }, 9_000)).toContain('нужен список мест');
    expect(await r.run('read_file', { path: '[id]/page.tsx' }, 9_000)).toContain('[id]/page.tsx в проекте нет');
    for (const places of [[], '', [null], [{}]]) expect(await r.run('read_file', { places }, 9_000)).toBe('Ошибка: нужен path');
  });
  it('места делят один предел: короткое уступает длинному, лишнее названо', async () => {
    const d = tmp();
    put(d, { 'big.txt': Array.from({ length: 900 }, (_, i) => `строка ${i + 1}`).join('\n'), 'small.txt': 'мало' });
    const r = createReader(d, new AbortController().signal);
    for (const order of [['small.txt', 'big.txt'], ['big.txt', 'small.txt', 'small.txt']]) {
      const both = await r.run('read_file', { places: order.map((path) => ({ path })) }, 4_000);
      expect(both).toContain('=== small.txt\n1\tмало\n');
      expect(both.length).toBeGreaterThan(3_800);
      expect(both.length).toBeLessThan(4_200);
      expect(both).toMatch(/дальше — from: \d+\n/);
    }
    const many = await r.run('read_file', { places: Array.from({ length: 12 }, () => ({ path: 'small.txt' })) }, 9_000);
    expect(many.match(/^===/gm)).toHaveLength(10);
    expect(many).toMatch(/не больше 10 мест, прочитай отдельно: small\.txt, small\.txt$/);
  });
  it('считает прочитанное: знаки, повторы и поиски по именам', async () => {
    const d = tmp();
    put(d, { 'a.ts': Array.from({ length: 40 }, (_, i) => `ряд ${i + 1}`).join('\n') });
    const known: Lines = new Map();
    const r = createReader(d, new AbortController().signal, undefined, known);
    const first = await r.run('read_file', { path: 'a.ts', lines: 10 }, 9_000);
    const more = await r.run('read_file', { places: ['a.ts:6-15', './a.ts:30-31', 'нет.ts'] }, 9_000);
    expect(r.looks()).toMatchObject({ reads: 2, places: 4, lines: 22, again: 5, text: first.length + more.length, searches: 0 });
    // Дальше исправление: счёт новый, а прочитанное модель помнит.
    const next = createReader(d, new AbortController().signal, undefined, known);
    await next.run('read_file', { path: 'a.ts', lines: 3 }, 9_000);
    let found = 0;
    for (const pattern of ['deleteMeeting', '\\bsave_all\\b|stop\\(', '(openStore|openArchive)', 'timeout', 'удал', 'saveAll|удал', 'catch.*\\(', '(', '\\.deleteMeeting', 'func deleteMeeting', 'deleteMeeting\\s*\\(', '(?:saveAll|x_y)', 'Keychain']) found += (await next.run('search', { pattern }, 9_000)).length;
    expect(next.looks()).toMatchObject({ reads: 1, lines: 3, again: 3, searches: 13, named: 7, found });
  });
  it('длинное обрезает и говорит, как читать дальше', async () => {
    const d = tmp();
    put(d, { 'big.txt': Array.from({ length: 5_000 }, (_, i) => `строка ${i + 1}`).join('\n') });
    const r = createReader(d, new AbortController().signal);
    expect(await r.run('read_file', { path: 'big.txt', lines: 9_999 }, 1_000)).toMatch(/всего строк 5000, дальше — from: \d+$/);
    expect(await r.run('search', { pattern: 'строка' }, 90_000)).toContain('это не всё');
  });
});

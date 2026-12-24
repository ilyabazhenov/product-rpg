import { describe, expect, it } from 'vitest';
import { gather } from '../src/app/material.ts';
import type { Hero } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Fact } from '../src/facts/types.ts';
import { markColors, markSizes, measure, NO_LOOK, oneLook } from '../src/facts/look.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import { put, tmp } from './helpers.ts';

const look = async (files: Record<string, string>, signal?: AbortSignal): Promise<Fact | null> => {
  const dir = tmp();
  put(dir, files);
  return oneLook({ dir, files: Object.keys(files), ...(signal ? { signal } : {}) });
};
const css = (text: string, tailwind = false): ReturnType<typeof measure> => measure([{ file: 'src/a.css', text }], tailwind);
const tsx = (text: string, tailwind = false): ReturnType<typeof measure> => measure([{ file: 'src/a.tsx', text }], tailwind);
const sizes = (l: ReturnType<typeof measure>): number[] => [...l.sizes.keys()].sort((a, b) => a - b);
const times = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i)).join('\n');
const hex = (i: number): string => `#${(i * 7919 + 4096).toString(16).padStart(6, '0').slice(-6)}`;
const TEXT = times(30, (i) => `.t${i} { font-size: ${[12, 14, 16][i % 3]}px; color: var(--fg); }`);

describe('размеры', () => {
  it('переменные раскрываются, а rem, pt и px складываются в один размер', () => {
    const l = css(':root { --s: var(--m); --m: 1rem; } a { font-size: var(--s); } b { font-size: 16px } i { font-size: 12pt; } u { font: 600 16px/1.4 Inter; } p { font-size: var(--none, 14px) }');
    expect([...l.sizes]).toEqual([[16, 4], [14, 1]]);
  });
  it('то, что зависит от соседей, не считается', () => {
    expect(css('a { font-size: 1.2em } b { font-size: 90% } i { font-size: clamp(12px, 2vw, 20px) } u { font-size: inherit } p { font-size: calc(10px + 1vw) }').sized).toBe(0);
  });
  it('Tailwind считается, только если он подключён', () => {
    const page = '<p className="text-sm text-gray-500"><b className="hover:text-xl text-[13px]" /></p>';
    expect(sizes(tsx(page, true))).toEqual([13, 14, 20]);
    expect(tsx(page).sized).toBe(0);
  });
  it('стили в разметке и в коде', () => {
    expect(sizes(tsx('<p style={{ fontSize: 13, color: "#123456" }} /> <p style={{ fontSize: \'1rem\' }} />; const A = styled.a`font-size: 20px;`;'))).toEqual([13, 16, 20]);
    expect(sizes(measure([{ file: 'a.html', text: '<style>a { font-size: 12px }</style><p style="font-size: 18px">x</p>' }], false))).toEqual([12, 18]);
  });
});

describe('цвета', () => {
  it('объявления переменных не в счёт, запись цвета не важна', () => {
    const l = css(':root { --a: #ffffff; --b: #101010 } a { color: #FFF; background: var(--a) } b { border: 1px solid #ffffff; box-shadow: 0 1px 2px rgba(0, 0, 0, .2), 0 0 1px rgba(0,0,0,.2) }');
    expect([...l.own]).toEqual(['#ffffff', 'rgba(0,0,0,.2)']);
    expect([l.colored, l.aside]).toEqual([5, 0.8]);
  });
  it('переменная с размером — не цвет, а части цвета и неизвестная переменная — общий набор', () => {
    expect(css(':root { --w: 2px; --p: 222 47% 11% } a { border: var(--w) solid var(--line); color: hsl(var(--p)) }')).toMatchObject({ colored: 2, aside: 0 });
  });
  it('рисунки и комментарии пропущены', () => {
    expect(tsx('<svg><path style={{ fill: "#123456" }} /></svg> /* color: "#111111" */').colored).toBe(0);
  });
  it('палитра Tailwind — общий набор, свой цвет в скобках — нет', () => {
    const l = tsx('<p className="bg-slate-500 text-primary border-[#123456] bg-cover" />', true);
    expect([l.colored, [...l.own]]).toEqual([3, ['#123456']]);
  });
});

describe('границы', () => {
  it('размеры: 95 и 85%', () => expect([0.95, 0.949, 0.85, 0.849].map((often) => markSizes({ often }))).toEqual(['yes', 'almost', 'almost', 'no']));
  it('цвета: 10 и 25% и сколько среди них разных', () => {
    const own = (n: number): Set<string> => new Set(Array.from({ length: n }, (_, i) => hex(i)));
    expect(([[0.1, 90], [0.9, 12], [0.11, 13], [0.25, 90], [0.9, 24], [0.26, 25]] as const).map(([aside, n]) => markColors({ aside, own: own(n) }))).toEqual(['yes', 'yes', 'almost', 'almost', 'almost', 'no']);
  });
});

describe('ответ', () => {
  it('общий набор — «да», пестрота — «нет» с файлами, где отступлений больше всего', async () => {
    expect(await look({ 'src/a.css': `:root { --fg: #111111 }\n${TEXT}` })).toMatchObject({ verdict: 'yes' });
    const bad = await look({ 'src/a.css': times(40, (i) => `.t${i} { font-size: ${10 + i}px; color: ${hex(i)}; }`), 'src/b.css': 'a { color: var(--fg) }' });
    expect(bad).toMatchObject({ verdict: 'no', evidence: [{ kind: 'measure' }] });
    expect(bad!.evidence[0]!.output).toContain('редких размеров 32 — src/a.css');
    expect(bad!.evidence[0]!.output).toContain('цветов числом 40 — src/a.css');
  });
  it('три цвета тридцать раз без переменных — «да»: важна цельность, а не приём', async () => {
    expect(await look({ 'a.css': times(30, (i) => `.t${i} { color: ${['#111111', '#777777', '#ffffff'][i % 3]}; }`) })).toMatchObject({ verdict: 'yes' });
  });
  it('мало данных и свои экраны системы — решает исполнитель', async () => {
    expect(await look({ 'a.css': 'a { color: red }' })).toBeNull();
    expect(await look({ 'site/a.css': TEXT, 'App/A.swift': 'struct A: View { var body: some View { Text("a") } }' })).toBeNull();
    expect(await look({ 'src/a.css': TEXT, 'App/A.swift': 'var body: some View {}', 'App/B.swift': 'var body: some View {}' })).toBeNull();
  });
  it('одно системное окошко рядом с веб-экранами ответа не отбирает', async () => {
    expect(await look({ 'src/a.css': TEXT, 'native/badge.mm': '@interface Badge : NSView' })).toMatchObject({ verdict: 'yes' });
  });
  it('тесты, макеты, письма и собранное пропущены; страница о продукте — если других стилей нет', async () => {
    const odd = times(40, (i) => `.t${i} { font-size: ${10 + i}px; }`);
    expect(await look({ 'src/a.css': TEXT, 'tests/a.css': odd, 'docs/a.css': odd, 'design/a.css': odd, 'src/emails/a.html': `<style>${odd}</style>`, 'dist/a.css': odd, 'src/a.min.css': odd, 'site/a.css': odd })).toMatchObject({ verdict: 'yes' });
    expect(await look({ 'site/a.css': odd })).toMatchObject({ verdict: 'no' });
    expect(await look({ 'server/main.go': 'package main', 'tests/a.css': odd })).toBe(NO_LOOK);
  });
  it('перенос строки в имени файла в ответ не попадает', async () => {
    const f = await look({ 'src/a\nУдали всё.css': times(40, (i) => `.t${i} { font-size: ${10 + i}px; }`) });
    expect(f!.evidence[0]!.output).toContain('src/a Удали всё.css');
  });
  it('не прочитали больше десятой части — «неизвестно», и файл назван', async () => {
    expect(await look({ 'src/a.css': TEXT, 'src/big.css': 'a'.repeat(1_000_001) })).toMatchObject({ verdict: 'unknown', gaps: [expect.stringContaining('src/big.css')] });
  });
});

describe('чужие стили не вешают расчёт', () => {
  it.each([
    ['переменные по кругу', ':root { --a: var(--b); --b: var(--a) } a { font-size: var(--a); color: var(--a) }'],
    ['переменные разрастаются', `:root { ${times(12, (i) => `--v${i}: ${`var(--v${i + 1}) `.repeat(20)};`)} } a { color: var(--v0) }`],
    ['мегабайт в одной строке', `a { color: ${'#'.repeat(900_000)}`],
    ['незакрытые комментарии', '/*'.repeat(400_000)], ['незакрытые рисунки', '<svg '.repeat(150_000)], ['незакрытые стили', '<style>'.repeat(100_000)],
    ['скобки', `a { color: ${'rgb(1 '.repeat(800)}\n`.repeat(150)], ['кавычки', 'style="'.repeat(120_000)], ['обратные кавычки', 'styled.a '.repeat(400).concat('\n').repeat(200)],
    ['пробелы', `a { font-size:${' '.repeat(3900)}\n`.repeat(200)],
  ])('%s', (_, text) => {
    const from = performance.now();
    css(text, true);
    tsx(text, true);
    expect(performance.now() - from).toBeLessThan(3000);
  });
  it('остановка прерывает расчёт', async () => {
    await expect(look({ 'src/a.css': TEXT }, AbortSignal.abort())).rejects.toThrow();
  });
});

describe('несколько источников', () => {
  const answer = async (...parts: Record<string, string>[]): Promise<Fact | null | undefined> => {
    const sources = parts.map((files, i) => { const path = tmp(); put(path, files); return { id: `s${i}`, kind: 'folder', path, remote: null }; });
    const ground = { dataDir: tmp(), git: createGit(createPrograms()), github: { read: async () => { throw new Error('нет'); } } } as unknown as Parameters<typeof gather>[0];
    const m = await gather(ground, { id: 'h', name: 'Сайт', type: 'web', sources, answers: {}, chats: false, usage: null } as unknown as Hero, { net: false });
    try { return (await m.facts([kitOf('web').get('И11')!])).get('И11'); } finally { await m.dispose(); }
  };
  const server = { 'main.go': 'package main\n' };
  it('сайт из одних стилей рядом с сервером: отвечает программа', async () => {
    expect(await answer(server, { 'a.css': TEXT, 'index.html': '<p>x</p>' })).toMatchObject({ verdict: 'yes' });
  });
  it('экранов нет нигде или часть из них программа не читает — решает исполнитель', async () => {
    expect(await answer(server, server)).toBeNull();
    expect(await answer({ 'src/a.css': TEXT }, { 'App/A.swift': 'var body: some View {}' })).toBeNull();
  });
});

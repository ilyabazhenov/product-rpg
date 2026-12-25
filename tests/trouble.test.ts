import { chmodSync, existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { licenses, packagesOf } from '../scripts/licenses.ts';
import { journalLine } from '../src/app/journal.ts';
import { createSaving } from '../src/app/saving.ts';
import type { Hero } from '../src/contract/state.ts';
import { Journal } from '../src/platform/journal.ts';
import { explain } from '../src/platform/trouble.ts';
import { problemOf } from '../src/app/download.ts';
import { Store } from '../src/store/store.ts';
import { failure } from '../src/runners/failure.ts';
import { refusal } from '../src/runners/apiWire.ts';
import { put, tmp } from './helpers.ts';

const refused = (code: string, path?: string): Error => Object.assign(new Error(`${code}: system text, open '${path ?? ''}'`), { code, ...(path ? { path } : {}) });

describe('ошибка говорит, что делать', () => {
  it('отказ диска — своими словами, остальное — как есть', () => {
    expect(explain(refused('ENOSPC'))).toBe('На диске нет места. Освободите его и повторите');
    expect(explain(refused('EACCES', '/data/heroes/a.json.1.tmp'))).toMatch(/^Нет доступа к \/data\/heroes\. .+повторите$/);
    expect(explain(refused('EPERM'))).toContain('Конфиденциальность и безопасность');
    expect(explain(refused('EROFS', '/v/x'))).toContain('только для чтения: /v/x');
    expect([explain(new Error('Свой текст')), explain('строка'), explain(null)]).toEqual(['Свой текст', 'строка', 'null']);
  });
  it('сбой источника: диск — это диск, незнакомое — не «нет сети»', () => {
    expect([problemOf(refused('ENOSPC')), problemOf(refused('EACCES')), problemOf(new Error('сломалось')), problemOf(null)]).toEqual(['disk', 'disk', 'failed', 'failed']);
  });
  it('папку героев не прочитать — говорим почему, а первый запуск молчит', async () => {
    const fresh = new Store(tmp());
    expect([await fresh.heroes(), fresh.problems]).toEqual([[], []]);
    const d = tmp(); put(d, { 'heroes/hero-one.json': '{}' });
    chmodSync(join(d, 'heroes'), 0o000);
    try {
      const shut = new Store(d);
      expect(await shut.heroes()).toEqual([]);
      expect(shut.problems).toEqual([expect.stringMatching(/^Нет доступа к .*heroes\. .+откройте ProductRPG заново$/)]);
    } finally { chmodSync(join(d, 'heroes'), 0o700); }
  });
  it('сырой ответ программы и сервиса идёт после совета', () => {
    expect(failure('Codex', 'panic: 0x1').message).toMatch(/^Codex прервал работу\. Повторите.+Он ответил: panic: 0x1$/);
    expect(failure('Codex', '').message).not.toContain('ответил');
    const link = { name: 'Сервис', url: 'https://x.ai/v1', key: null };
    for (const status of [400, 403, 500]) expect(refusal(link, status, '{"error":"weird"}', 'm').message, String(status)).toMatch(/(Проверьте|Подождите).+Сервис ответил: weird$/);
    expect(refusal(link, 500, '', 'm').message).toMatch(/другую модель$/);
  });
});

describe('незаписанное ждёт', () => {
  const hero = (id: string): Hero => ({ id }) as Hero;
  it('пробует само, а удалённого забывает', async () => {
    let full = true;
    const wrote: string[] = [];
    const gone = new Set<string>();
    const s = createSaving({ write: async (h) => { if (full) throw refused('ENOSPC'); wrote.push(h.id); }, alive: (h) => !gone.has(h.id), changed: () => undefined }, 10);
    await s.save(hero('a')); await s.save(hero('b'));
    expect(s.why()).toContain('нет места');
    gone.add('b');
    full = false;
    for (let i = 0; i < 200 && s.why() !== null; i += 1) await new Promise((r) => setTimeout(r, 5));
    expect([s.why(), wrote]).toEqual([null, ['a']]);
    s.stop();
  });
});

describe('журнал сбоев', () => {
  it('без имени человека и ключей, закрыт от других и не растёт без конца', () => {
    const path = join(tmp(), 'in/journal.log');
    const j = new Journal(path, 300);
    j.write('работа', `сбой в ${homedir()}/Projects/x`);
    j.write('работа', '  \n');
    const text = readFileSync(path, 'utf8');
    expect(text).toMatch(/^\d{4}-\S+Z работа: сбой в ~\/Projects\/x\n$/);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    for (let i = 0; i < 20; i += 1) j.write('окно', 'x'.repeat(50));
    expect(statSync(path).size).toBeLessThan(500);
    expect(existsSync(`${path}.old`)).toBe(true);
    const key = ['sk', 'ant', 'api03', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'].join('-');
    expect(journalLine(['ключ', key, new Error(`плохо: ${key}`), { a: 1 }])).not.toContain(key);
  });
  it('писать некуда — не бросает', () => {
    const d = tmp(); put(d, { file: '' });
    expect(() => new Journal(join(d, 'file/journal.log')).write('работа', 'сбой')).not.toThrow();
  });
});

it('герой вида, который больше не проверяем: сказано почему, файл цел, остальные на месте', async () => {
  const d = tmp();
  const hero = (id: string, type: string, name: string): string => JSON.stringify({ version: 1, id, name, type, beast: 'owl', hue: 'violet', sources: [], createdAt: '2026-12-01T10:00:00.000Z', answers: {} });
  const talk = hero('hero-talk', 'deck', 'Доклад');
  put(d, { 'heroes/hero-talk.json': talk, 'heroes/hero-talk.json.bak': talk, 'heroes/hero-book.json': hero('hero-book', 'doc', 'Книга'), 'heroes/hero-one.json': hero('hero-one', 'app', 'Первый') });
  const s = new Store(d);
  expect((await s.heroes()).map((h) => h.name)).toEqual(['Первый']);
  expect([...s.problems].sort()).toEqual([['Доклад', 'talk'], ['Книга', 'book']].map(([name, id]) => `«${name}»: презентации и исследования ProductRPG больше не проверяет. Файл героя можно удалить: ${join(d, `heroes/hero-${id}.json`)}`));
  expect(readFileSync(join(d, 'heroes/hero-talk.json'), 'utf8')).toBe(talk);
});

describe('лицензии библиотек', () => {
  const lib = (license: unknown, more: Record<string, string> = {}): string => { const d = tmp(); put(d, { 'node_modules/@a/b/package.json': JSON.stringify({ name: '@a/b', version: '1.0.0', license, author: 'Ann <ann@example.com>' }), ...more }); return d; };
  const files = ['node_modules/@a/b/index.js', '\0/x/node_modules/a/node_modules/c/i.js', 'src/main/index.ts', 'node_modules/@a/b/other.js'];
  it('узнаёт библиотеку по файлу, и вложенную тоже', () => expect(packagesOf(files)).toEqual(['node_modules/@a/b', '/x/node_modules/a/node_modules/c']));
  it('прикладывает текст, а с незнакомой или без текста сборка останавливается', () => {
    const one = [files[0]!];
    expect(licenses(one, lib('ISC', { 'node_modules/@a/b/LICENSE.md': 'ТЕКСТ' }))).toMatch(/@a\/b 1\.0\.0 — ISC[^]+ТЕКСТ/);
    expect(licenses(one, lib('MIT'))).toMatch(/Copyright \(c\) Ann\n/);
    expect(() => licenses(one, lib('GPL-3.0', { 'node_modules/@a/b/LICENSE': 'x' }))).toThrow('надо прочитать');
    expect(() => licenses(one, lib(undefined))).toThrow('надо прочитать');
    expect(() => licenses(one, lib('ISC'))).toThrow('нет текста');
    expect(() => licenses([], lib('MIT'))).toThrow('пустым');
  });
});

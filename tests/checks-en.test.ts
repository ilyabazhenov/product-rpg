import { describe, expect, it } from 'vitest';
import app from '../checks/app.json' with { type: 'json' };
import bot from '../checks/bot.json' with { type: 'json' };
import enApp from '../checks/en/app.json' with { type: 'json' };
import enBot from '../checks/en/bot.json' with { type: 'json' };
import enExt from '../checks/en/ext.json' with { type: 'json' };
import enLib from '../checks/en/lib.json' with { type: 'json' };
import enWeb from '../checks/en/web.json' with { type: 'json' };
import ext from '../checks/ext.json' with { type: 'json' };
import lib from '../checks/lib.json' with { type: 'json' };
import web from '../checks/web.json' with { type: 'json' };
import { NO_MODEL } from '../src/core/checks.ts';

type Words = Partial<Record<string, string>>;
type Side = Record<'own' | 'fit', Record<string, Words>>;
/** Что видит человек. Остальное, например `hunt`, уходит только модели и остаётся русским. */
const SHOWN = ['title', 'proof', 'na', 'todo'];
const words = (v: object): Words => Object.fromEntries(Object.entries(v).filter(([k]) => SHOWN.includes(k)));
/** Правка без слов, например одной ступени, перевода не требует. */
const side = (own: readonly { id: string }[], fit: object): Side => ({
  own: Object.fromEntries(own.map((c) => [c.id, words(c)])),
  fit: Object.fromEntries(Object.entries(fit).map(([id, f]) => [id, words(f as object)] as const).filter(([, f]) => Object.keys(f).length > 0)),
});
const TYPES: [string, Side, Side][] = [
  ['app', side(app.checks, {}), enApp],
  ['web', side(web.own, web.fit), enWeb],
  ['ext', side(ext.own, ext.fit), enExt],
  ['bot', side(bot.own, bot.fit), enBot],
  ['lib', side(lib.own, lib.fit), enLib],
];
/** Пары «русский текст — перевод» с адресом вида `web fit И4 proof`. */
const PAIRS = TYPES.flatMap(([type, ru, en]) => (['own', 'fit'] as const).flatMap((part) => Object.entries(ru[part]).flatMap(([id, c]) => Object.entries(c).map(([k, text]) => ({ at: `${type} ${part} ${id} ${k}`, ru: text!, en: en[part][id]?.[k] ?? '' })))));
const numbers = (s: string): string[] => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(',', '.')).sort();
const count = (s: string, what: string): number => s.toLowerCase().split(what).length - 1;

describe('проверки на английском', () => {
  it.each(TYPES)('%s: переведены ровно те номера, правки и поля, что есть в русском', (_, ru, en) => {
    const shape = (s: Side): unknown => [s.own, s.fit].map((part) => Object.fromEntries(Object.entries(part).map(([id, c]) => [id, Object.keys(c).sort()])));
    expect(shape(en)).toEqual(shape(ru));
  });
  it('пустых переводов и кириллицы нет, кроме номеров проверок', () => {
    expect(PAIRS.filter((p) => !p.en.trim() || /[а-яё]/i.test(p.en.replace(/[А-ЯЁ]\d+/g, ''))).map((p) => p.at)).toEqual([]);
  });
  it('числа те же: ни одно не потеряно и не добавлено', () => {
    for (const p of PAIRS) expect([p.at, numbers(p.en)]).toEqual([p.at, numbers(p.ru)]);
  });
  it('ответы, которые называет условие, те же', () => {
    const verdicts = [['«да»', '“yes”'], ['«почти»', '“almost”'], ['«нет»', '“no”'], ['«неизвестно»', '“unknown”'], ['«не подходит»', '“n/a”']] as const;
    for (const p of PAIRS) expect([p.at, verdicts.map(([, en]) => count(p.en, en))]).toEqual([p.at, verdicts.map(([ru]) => count(p.ru, ru))]);
  });
  it('«модели нет» у проверок «ИИ» начинается одной фразой, своё условие идёт после точки', () => {
    const start = 'The product does not call a model';
    for (const p of PAIRS.filter((x) => x.at.endsWith(' na'))) {
      expect([p.at, p.en.startsWith(start)]).toEqual([p.at, p.ru.startsWith(NO_MODEL)]);
      if (p.ru.startsWith(NO_MODEL)) expect([p.at, p.en.slice(start.length, start.length + 2)]).toEqual([p.at, p.ru.slice(NO_MODEL.length, NO_MODEL.length + 2)]);
    }
  });
});

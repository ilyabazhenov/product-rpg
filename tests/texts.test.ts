import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NOTES } from '../src/core/cause.ts';
import { START } from '../src/core/path.ts';
import { en as sourcesEn } from '../src/sources/words/en.ts';
import { ru as sourcesRu } from '../src/sources/words/ru.ts';
import { noteText } from '../src/ui/texts.ts';
import { en } from '../src/ui/texts/en.ts';
import { ru } from '../src/ui/texts/ru.ts';

/** Русские слова, которым в английском словаре место: имя языка пишут на нём самом. */
const RUSSIAN = ['Русский'];
type Leaf = string | readonly unknown[] | ((...a: never[]) => unknown);
/** Все слова словаря по одному: путь ключей и само слово. Формы числа и списки — целиком. */
const leaves = (o: object, at = ''): [string, Leaf][] => Object.entries(o).flatMap(([k, v]: [string, unknown]) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? leaves(v, `${at}${k}.`) : [[`${at}${k}`, v as Leaf]]));
const kind = (v: Leaf): string => (Array.isArray(v) ? 'список' : typeof v === 'function' ? `функция, параметров ${v.length}` : typeof v);
/** Текст слова; у функции — её код, поэтому видны все ветки. */
const textOf = (v: Leaf): string => RUSSIAN.reduce((s, w) => s.replaceAll(w, ''), Array.isArray(v) ? v.join(' ') : String(v));

describe('словарь окна', () => {
  const [russian, english] = [leaves(ru), leaves(en)];
  it('ключи, вид значений и число параметров в двух языках одни', () => {
    expect(english.map(([k, v]) => `${k}: ${kind(v)}`).sort()).toEqual(russian.map(([k, v]) => `${k}: ${kind(v)}`).sort());
  });
  it('в английском нет русских букв и кавычек-ёлочек', () => {
    expect(english.filter(([, v]) => /[а-яё«»]/i.test(textOf(v))).map(([k]) => k)).toEqual([]);
  });
  it('в английском апостроф и кавычки типографские', () => {
    expect(english.filter(([, v]) => typeof v !== 'function' && /['"]/.test(textOf(v))).map(([k]) => k)).toEqual([]);
  });
  it('пустых слов нет', () => {
    expect([...russian, ...english].filter(([, v]) => typeof v !== 'function' && (v.length === 0 || (Array.isArray(v) && v.some((x) => !x)))).map(([k]) => k)).toEqual([]);
  });
  it('у числа в русском три формы, в английском две', () => {
    const forms = (list: [string, Leaf][]): number[] => [...new Set(list.filter(([k, v]) => Array.isArray(v) && k !== 'commandWords').map(([, v]) => (v as readonly unknown[]).length))];
    expect([forms(russian), forms(english)]).toEqual([[3], [2]]);
  });
  it('причина у источника начинается так же, как его беда: дважды о ней не говорим', () => {
    for (const [t, s] of [[ru, sourcesRu], [en, sourcesEn]] as const) {
      expect(s.github.offline.startsWith(t.problems.offline)).toBe(true);
      expect(s.github.noAccess('a/b').startsWith(t.problems.noAccess)).toBe(true);
    }
  });
});

describe('пометки истории', () => {
  it('у каждого кода есть слово, а по-русски оно совпадает с кодом', () => {
    for (const code of [...Object.values(NOTES), START, 'Перепроверка', 'Атаку оспорили', 'Ваш ответ']) {
      expect(ru.notes).toHaveProperty([code], code);
      expect(en.notes).toHaveProperty([code]);
    }
  });
  it('смену ступени называем по ступени, незнакомую пометку показываем как есть', () => {
    expect([noteText('Теперь для своих', 'circle'), noteText('Что-то прежнее'), noteText('constructor')]).toEqual(['Теперь для своих', 'Что-то прежнее', 'constructor']);
  });
});

/** Язык берут при загрузке модулей, поэтому окно на английском собираем заново. */
describe('окно на английском', () => {
  let f: typeof import('../src/ui/format.ts');
  let t: typeof import('../src/ui/texts.ts');
  let ago: typeof import('../src/ui/changed.ts')['ago'];
  beforeAll(async () => {
    vi.resetModules();
    (await import('../src/lang/index.ts')).setLang('en');
    [f, t] = [await import('../src/ui/format.ts'), await import('../src/ui/texts.ts')];
    ({ ago } = await import('../src/ui/changed.ts'));
  });
  afterAll(() => vi.resetModules());
  const now = new Date(2026, 11, 20, 20, 8);
  const at = (y: number, m: number, d: number, h = 0, min = 0): string => new Date(y, m, d, h, min).toISOString();

  it('дни и время', () => {
    expect([at(2026, 11, 20), at(2026, 11, 19), at(2026, 10, 16), at(2025, 2, 3)].map((x) => f.day(x, now.getTime()))).toEqual(['today', 'yesterday', 'November 16', 'March 3, 2025']);
    expect([f.time(now.toISOString()), f.time(at(2026, 0, 1, 0, 5)), f.moment(now.toISOString()), f.calendar('2026-12-20')]).toEqual(['20:08', '00:05', 'December 20, 20:08', 'December 20']);
    expect([ago(at(2026, 11, 19), now.getTime()), ago(at(2026, 11, 17), now.getTime()), ago(at(2026, 10, 20), now.getTime())]).toEqual(['yesterday', '3 days ago', '4 weeks ago']);
  });
  it('длительность, размеры и токены', () => {
    expect([45_000, 320_000, 3_900_000].map(f.duration)).toEqual(['45 s', '5 min 20 s', '1 h 5 min']);
    expect([f.about(60_000), f.about(720_000)]).toEqual(['about 1 minute', 'about 12 minutes']);
    expect([f.size(12), f.size(2048), f.size(1.5 * 1024 * 1024)]).toEqual(['12 KB', '2 MB', '1.5 GB']);
    expect([f.tokensText(1_300_000), f.tokensText(820_000, false), f.tokensText(1)]).toEqual(['1.3M tokens', '820K', '1 token']);
  });
  it('в подсказке видна команда, а имя программы командой не считается', () => {
    const commands = (s: string): string[] => f.commandParts(s).filter((_, i) => i % 2 === 1);
    expect(commands('Open the terminal, run claude and sign in with /login')).toEqual(['claude', '/login']);
    expect(commands('Install Claude Code and sign in with claude in the terminal')).toEqual(['claude']);
    expect(commands('The claude program was found but does not start')).toEqual([]);
    expect(commands(t.T.agents.moved)).toEqual(['claude mcp remove --scope user productrpg']);
  });
  it('пометки истории переведены, имя характеристики посреди фразы строчное, кроме AI', () => {
    expect([t.noteText(NOTES.assess), t.noteText('Теперь для своих', 'circle')]).toEqual(['Assessment', 'Now for my circle']);
    expect([t.T.stat.check('Security'), t.T.stat.check('AI')]).toEqual(['Check: security', 'Check: AI']);
    expect([t.T.stat.broken('The app starts'), t.T.stat.broken('AI obeys only the user')]).toEqual(['Not met: the app starts.', 'Not met: AI obeys only the user.']);
  });
});

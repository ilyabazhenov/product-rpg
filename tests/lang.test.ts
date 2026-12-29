import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Answer } from '../src/core/types.ts';
import { choiceOf, decimal, form, isForeign, lang, langOf, setLang, tagged } from '../src/lang/index.ts';
import { Language, type LanguageDeps } from '../src/main/language.ts';
import { indexIn, isOwnPage, resolvePath } from '../src/main/scheme.ts';
import { Store } from '../src/store/store.ts';
import { tmp } from './helpers.ts';

afterEach(() => setLang('ru'));

describe('какой язык выбран', () => {
  it('новый человек получает язык Mac, прежний остаётся на русском, явный выбор сильнее', () => {
    expect(choiceOf(null)).toBe('system');
    expect(choiceOf({ welcomed: false })).toBe('system');
    expect(choiceOf({ welcomed: true })).toBe('ru');
    expect(choiceOf({ welcomed: true, language: 'system' })).toBe('system');
    expect(choiceOf({ welcomed: true, language: 'en' })).toBe('en');
    // Незнакомый код языка — не выбор.
    expect(choiceOf({ welcomed: true, language: 'xx' })).toBe('system');
    expect(langOf('system', 'ru-RU')).toBe('ru');
    expect(langOf('system', 'run')).toBe('en');
    expect(langOf('system', 'de-DE')).toBe('en');
    expect(langOf('system', undefined)).toBe('en');
    expect(langOf('ru', 'en-US')).toBe('ru');
  });
  it('настройки из файла решают то же самое; испорченный файл языка не ломает', async () => {
    const read = async (text: string | null): Promise<string> => { const dir = tmp(); if (text !== null) writeFileSync(join(dir, 'settings.json'), text); return (await new Store(dir).settings()).language; };
    expect(await read(null)).toBe('system');
    expect(await read('{"version":1,"welcomed":true}')).toBe('ru');
    expect(await read('{"version":1,"welcomed":true,"language":"en"}')).toBe('en');
    expect(await read('{"version":1,"language":["en"]}')).toBe('system');
    expect(await read('{не json')).toBe('system');
  });
  it('язык стоит в адресе окна, а страница остаётся своей', () => {
    expect(indexIn('en')).toBe('app://productrpg/index.html?lang=en');
    expect(isOwnPage(indexIn('en'))).toBe(true);
    expect(resolvePath('/ui', indexIn('en'))).toBe('/ui/index.html');
  });
});

describe('формы слов', () => {
  it('у русского три формы, у английского две', () => {
    const f = ['место', 'места', 'мест'] as const;
    expect([1, 2, 5, 11, 21, 22].map((n) => form(n, f))).toEqual(['место', 'места', 'мест', 'мест', 'место', 'места']);
    expect(decimal('1.3')).toBe('1,3');
    setLang('en');
    expect([0, 1, 2, 11, 21].map((n) => form(n, ['place', 'places']))).toEqual(['places', 'place', 'places', 'places', 'places']);
    expect(decimal('1.3')).toBe('1.3');
  });
  it('у русского ответа пометки нет: прежние файлы читаются как есть', () => {
    expect(tagged()).toEqual({});
    expect(isForeign({})).toBe(false);
    expect(isForeign({ lang: 'en' })).toBe(true);
    setLang('en');
    expect(tagged()).toEqual({ lang: 'en' });
    expect(isForeign({})).toBe(true);
    expect(isForeign({ lang: 'en' })).toBe(false);
  });
});

describe('смена языка', () => {
  const make = (more: Partial<LanguageDeps> = {}): { l: Language; log: string[] } => {
    const log: string[] = [];
    return { log, l: new Language({ first: () => 'ru-RU', updating: () => false, quitting: () => false, save: async (c, over) => { log.push(`save ${c} ${over}`); return { over, why: null }; }, saved: async () => ({ welcomed: true, language: 'ru' }), close: async () => { log.push('close'); }, reopen: (changed) => { log.push(`reopen ${lang()} ${changed}`); }, ...more }) };
  };
  it('записали, закрыли, подняли на новом языке', async () => {
    const { l, log } = make();
    await l.change('en');
    expect(log).toEqual(['save en true', 'close', 'reopen en true']);
    expect(l.changing).toBe(false);
  });
  it('язык на деле тот же — только запись, окно не дёргаем', async () => {
    const { l, log } = make();
    await l.change('ru');
    await l.change('system');
    expect(log).toEqual(['save ru false', 'save system false']);
  });
  it('сценарии заняты — всё остаётся как было', async () => {
    const { l, log } = make({ save: async () => ({ over: false, why: 'Идёт проверка' }) });
    await expect(l.change('en')).rejects.toThrow('Идёт проверка');
    expect(log).toEqual([]);
    expect(lang()).toBe('ru');
    expect(l.changing).toBe(false);
  });
  it('не записалось после остановки — поднимаем на прежнем языке и говорим почему', async () => {
    const { l, log } = make({ save: async () => ({ over: true, why: 'На диске нет места' }) });
    await expect(l.change('en')).rejects.toThrow('На диске нет места');
    expect(log).toEqual(['close', 'reopen ru false']);
  });
  it('сценарии не ответили или закрылись — поднимаем заново на том языке, что в файле', async () => {
    const hung = make({ waitMs: 20, save: () => new Promise(() => undefined) });
    await expect(hung.l.change('en')).rejects.toThrow('не отвечала');
    expect(hung.log).toEqual(['close', 'reopen ru false']);
    expect(hung.l.changing).toBe(false);
    const died = make({ save: async () => { throw new Error('Программа закрылась'); }, saved: async () => ({ welcomed: true, language: 'en' }) });
    await died.l.change('en');
    expect(died.log).toEqual(['close', 'reopen en true']);
    // Язык на деле тот же: отказ виден, а сценарии ради одной настройки не прерываем.
    const same = make({ waitMs: 20, first: () => 'en-US', save: () => new Promise(() => undefined) });
    await expect(same.l.change('system')).rejects.toThrow('took too long');
    expect(same.log).toEqual([]);
  });
  it('программу закрывают, пока читаем файл, — заново не поднимаем', async () => {
    let quit = false;
    const { l, log } = make({ quitting: () => quit, save: async () => ({ over: true, why: 'На диске нет места' }), saved: async () => { quit = true; return {}; } });
    await l.change('en');
    expect(log).toEqual(['close']);
  });
  it('при обновлении, выходе, второй смене и незнакомом коде — отказ', async () => {
    await expect(make({ updating: () => true }).l.change('en')).rejects.toThrow('обновление');
    await expect(make({ quitting: () => true }).l.change('en')).rejects.toThrow('закрывается');
    await expect(make().l.change('de')).rejects.toThrow('Такого языка нет');
    let free = (): void => undefined;
    const { l } = make({ save: (_c, over) => new Promise((ok) => { free = () => ok({ over, why: null }); }) });
    const first = l.change('en');
    expect(l.changing).toBe(true);
    await expect(l.change('en')).rejects.toThrow('уже меняется');
    free();
    await first;
  });
  it('программу закрыли посреди смены — заново не поднимаем', async () => {
    let quit = false;
    const { l, log } = make({ quitting: () => quit, close: async () => { quit = true; } });
    await l.change('en');
    expect(log).toEqual(['save en true']);
  });
});

describe('сценарии при смене языка', () => {
  const engineOf = async (dir: string, said: 'ru' | 'en' = 'ru') => {
    vi.resetModules();
    const { setLang: set } = await import('../src/lang/index.ts');
    set(said);
    const world = await import('./appWorld.ts');
    const { createEngine } = await import('../src/app/engine.ts');
    return { world, e: await createEngine({ dataDir: dir, programs: world.programs, onState: () => undefined }) };
  };
  it('во время работы язык не меняется, а свободные пишут его и заканчивают', async () => {
    const dir = tmp(); mkdirSync(join(dir, 'heroes'), { recursive: true });
    const { e } = await engineOf(dir);
    expect(await e.language('en', false)).toEqual({ over: false, why: null });
    expect((await e.api.state()).settings.language).toBe('en');
    expect(await e.language('ru', true)).toEqual({ over: true, why: null });
    expect(await e.close()).toBeNull();
    expect((await new Store(dir).settings()).language).toBe('ru');
  });
});

describe('ответы на прежнем языке', () => {
  const old = (more: Partial<Answer> = {}): Answer => ({ id: 'Б1', verdict: 'yes', why: 'Ключей нет', evidence: [{ kind: 'searched', where: ['git'], status: 'claimed' }], judge: { by: 'program' }, at: '2026-12-01T10:00:00.000Z', base: { s1: 'aaaa' }, checkVersion: 1, ...more } as Answer);
  const english = async () => { vi.resetModules(); const l = await import('../src/lang/index.ts'); l.setLang('en'); return import('../src/app/reword.ts'); };
  const now: Answer = { ...old(), why: 'No keys', at: '2026-12-20T10:00:00.000Z', lang: 'en', base: { s1: 'bbbb' } } as Answer;
  it('ответ тот же — меняются только слова: дата и коммит прежние', async () => {
    const { reword } = await english();
    const h = { answers: { Б1: old() } } as never as Parameters<typeof reword>[0];
    expect(reword(h, now)).toBe(true);
    expect(h.answers['Б1']).toMatchObject({ why: 'No keys', lang: 'en', at: '2026-12-01T10:00:00.000Z', base: { s1: 'aaaa' }, verdict: 'yes' });
    expect(reword(h, now)).toBe(false);
  });
  it('ответ другой или по другим условиям — прежний не трогаем', async () => {
    const { reword } = await english();
    for (const x of [{ ...now, verdict: 'no' as const }, { ...now, checkVersion: 2 }]) {
      const h = { answers: { Б1: old() } } as never as Parameters<typeof reword>[0];
      expect(reword(h, x)).toBe(false);
      expect(h.answers['Б1']).toEqual(old());
    }
  });
  it('слово человека остаётся сверху, меняется ответ программы под ним', async () => {
    const { reword } = await english();
    const said = { ...old(), verdict: 'no', why: 'Я нашёл ключ', judge: { by: 'user' }, before: old() } as Answer;
    const h = { answers: { Б1: said } } as never as Parameters<typeof reword>[0];
    expect(reword(h, now)).toBe(true);
    expect(h.answers['Б1']).toMatchObject({ why: 'Я нашёл ключ', verdict: 'no', before: { why: 'No keys', at: '2026-12-01T10:00:00.000Z' } });
  });
  it('готовую фразу программы переводим сразу, слова модели — нет', async () => {
    const { respoken } = await english();
    const { mark, isMark } = await import('../src/core/marks.ts');
    const a = old({ verdict: 'unknown', why: 'Условия этой проверки изменились: нужна новая оценка' });
    respoken(a);
    expect(a).toMatchObject({ why: mark('outdated'), lang: 'en', at: '2026-12-01T10:00:00.000Z' });
    expect(isMark('outdated', 'Условия этой проверки изменились: нужна новая оценка')).toBe(true);
    const b = old({ judge: { by: 'model', runner: 'claude', model: 'm', effort: 'low' } as Answer['judge'] });
    respoken(b);
    expect(b.why).toBe('Ключей нет');
  });
  it('перечень программы узнаём по двоеточию: модель тоже может начать с этих слов', async () => {
    const { isFlawList } = await import('../src/core/refute.ts');
    for (const why of ['Нашлось исключение: черновик пропадает.', 'Нашлись исключения: а; б.', 'Exception found: a draft is lost.', 'Exceptions found: a; b.']) expect(isFlawList(why)).toBe(true);
    for (const why of ['Нашлись исключения в двух окнах: черновик пропадает', 'Exceptions found in two dialogs, and 3 more.']) expect(isFlawList(why)).toBe(false);
  });
  it('ответы по форме владельца: другие слова, дата прежняя', async () => {
    const usage = { own: false, free: false, weeks: null, active: 7, paid: 1, started: null, returned: null, at: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), from: 'счётчик' };
    const h = { type: 'app', stage: 'all', off: [], usage, unreleased: false, answers: {}, changes: [], path: [], scenes: [], runs: [], tasks: [], sources: [], summaries: {} } as never;
    vi.resetModules();
    const { recount } = await import('../src/app/usage.ts');
    recount(h as Parameters<typeof recount>[0]);
    const was = structuredClone((h as { answers: Record<string, Answer> }).answers);
    expect(Object.keys(was).length).toBeGreaterThan(0);
    await english();
    const en = await import('../src/app/usage.ts');
    expect(en.recount(h as Parameters<typeof recount>[0], Date.now() + 1000)).toBe(true);
    const got = (h as { answers: Record<string, Answer> }).answers;
    for (const [id, a] of Object.entries(was)) { expect(got[id]).toMatchObject({ verdict: a.verdict, at: a.at, lang: 'en' }); expect(got[id]!.why).not.toMatch(/[а-яё]/i); }
    expect(en.recount(h as Parameters<typeof recount>[0], Date.now() + 2000)).toBe(false);
  });
});

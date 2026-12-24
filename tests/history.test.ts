import { describe, expect, it } from 'vitest';
import type { HeroView, RunRecord } from '../src/contract/state.ts';
import { recent, type PathItem, type Step } from '../src/core/path.ts';
import type { Cause, Change, ChangeItem } from '../src/core/cause.ts';
import type { Verdict } from '../src/core/types.ts';
import { happenings } from '../src/ui/history.ts';

const NOW = new Date(2026, 11, 22, 21).getTime();
const at = (h: number, m = 0, d = 22): string => new Date(2026, 11, d, h, m).toISOString();
const item = (cause: Cause, check = 'Б3', from: Verdict = 'yes', to: Verdict = 'no'): ChangeItem => ({ check, from, to, cause });
const row = (when: string, stat: Change['stat'], from: number | null, to: number | null, more: Partial<Change> = {}): Change => ({ at: when, stat, from, to, note: 'Оценка', items: [(to ?? 0) > (from ?? 0) ? item('again', 'Б3', 'no', 'yes') : item('again')], ...more });
const step = (when: string, from: number | null, to: number | null, more: Partial<Step> = {}): Step => ({ at: when, from, to, note: 'Оценка', title: '', of: 100, items: [], ...more });
const run = (id: string, when: string, minutes: number, reason: RunRecord['reason'] = 'assess'): RunRecord => ({ id, reason, at: when, ms: minutes * 60_000 }) as RunRecord;
const list = (b: Partial<Pick<HeroView, 'changes' | 'path' | 'runs'>>) => happenings({ changes: [], path: [], runs: [], ...b }, NOW);
/** Коротко: название, уровень и что под какой причиной. */
const brief = (b: Parameters<typeof list>[0]) => list(b).map((e) => [e.name, e.level, ...e.groups.map((g) => `${g.title}: ${g.rows.map((r) => `${r.stat} ${r.from}→${r.to}`).join(', ')}`)]);
const own: PathItem = { ...item('code', 'И1', 'no', 'yes'), own: true };
const AGAIN = 'Модель ответила иначе';

describe('история по событиям', () => {
  it('записи одного запуска — одно событие, соседний запуск — своё, новые сверху', () => {
    const changes = [
      row(at(19, 17), 'use', 0, 1, { run: 'a', code: 'same' }), row(at(19, 29), 'sp', 6, 5, { run: 'a', code: 'same' }), row(at(19, 31), 'sec', 3, 5, { run: 'a', items: [item('rules')] }),
      row(at(19, 33), 'prt', 5, 6, { run: 'b', code: 'touched', items: [item('code', 'Б3', 'no', 'yes')] }),
    ];
    const path = [step(at(19, 31), 40, 39, { run: 'a' }), step(at(19, 33), 39, 39, { run: 'b', items: [own] })];
    expect(brief({ changes, path })).toEqual([
      ['Оценка', 'уровень прежний, 39', 'Изменились файлы: prt 5→6'],
      ['Оценка', '40 → 39', `${AGAIN}, файлы не менялись: use 0→1, sp 6→5`, 'Условия проверки изменились: sec 3→5'],
    ]);
    expect(list({ changes, path }).map((e) => [e.when, e.own])).toEqual([['Сегодня, 19:33', true], ['Сегодня, 19:17', false]]);
  });

  it('работу приняли, а ответ прежний — событие есть; со сдвигом оно одно', () => {
    const runs = [{ ...run('a', at(9), 5, 'recheck'), accepted: 'Защитить удаление', agent: 'Codex' }, { ...run('b', at(10), 5, 'recheck'), accepted: 'Другое' }, run('c', at(11), 5, 'recheck')];
    const all = list({ runs, changes: [row(at(10, 4), 'arm', 4, 5, { run: 'b', note: 'Перепроверка' })], path: [step(at(10, 4), 40, 41, { run: 'b' })] });
    expect(all.map((e) => [e.name, e.level, e.own, e.small, e.agent])).toEqual([['Задание «Другое»', '40 → 41', true, false, undefined], ['Задание «Защитить удаление»', 'работа принята, уровень прежний', true, false, 'Codex']]);
  });

  it('о файлах — только рядом с мнением модели: группа из-за них не дробится', () => {
    const rules = { run: 'a', items: [item('rules', 'Б3', 'no', 'yes')] };
    expect(brief({ changes: [row(at(9), 'sp', 4, 6, { ...rules, code: 'same' }), row(at(9, 1), 'sec', 3, 5, rules), row(at(9, 2), 'ui', 3, 4, { run: 'a', code: 'apart' })] })).toEqual([['Оценка', '', 'Условия проверки изменились: sp 4→6, sec 3→5', `${AGAIN}, файлы менялись в других местах: ui 3→4`]]);
  });

  it('старые записи без запуска: узнаём его по времени и названию', () => {
    const runs = [run('a', at(10), 20), run('b', at(11), 5, 'recheck')];
    const changes = [row(at(10, 5), 'use', 0, 1), row(at(10, 12), 'ui', 1, 0, { note: 'Ваш ответ', items: [item('said')] }), row(at(10, 19), 'sp', 6, 5), row(at(11, 2), 'sec', 3, 5, { note: 'Задание' }), row(at(12), 'arm', 3, 5)];
    expect(brief({ changes, runs }).map((e) => [e[0], e.slice(2).join()])).toEqual([
      ['Оценка', `${AGAIN}: arm 3→5`], ['Задание', `${AGAIN}: sec 3→5`], ['Ваш ответ', 'Так решили вы: ui 1→0'], ['Оценка', `${AGAIN}: use 0→1, sp 6→5`],
    ]);
  });

  it('новые условия и пересчёт сразу после них — одно событие, позже — своё', () => {
    const rules = { note: 'Новые условия', items: [item('rules', 'Б3', 'yes', 'unknown')] };
    const again = { note: 'Пересчёт', items: [item('rules', 'Б3', 'unknown', 'yes')] };
    const changes = [row(at(8, 34), 'sp', 6, 4, rules), row(at(8, 34), 'arm', 3, 1, rules), row(at(8, 35), 'sec', 5, 3, again), row(at(8, 36), 'use', 1, 0, { note: 'С ваших слов', items: [item('form')] }), row(at(8, 50), 'sec', 3, 5, again)];
    // Пересчёт в конце сдвинул только уровень героя: шаг позже записей.
    const path = [step(at(8, 37), 37, 26, { note: 'Новые условия' }), step(at(8, 50), 26, 28, { note: 'Пересчёт' })];
    expect(brief({ changes, path })).toEqual([
      ['Пересчёт', '26 → 28', 'Условия проверки изменились: sec 3→5'],
      ['Новые условия', '37 → 26', 'Условия проверки изменились, нужна новая оценка: sp 6→4, arm 3→1', 'Условия проверки изменились: sec 5→3', 'Изменились ваши данные о пользователях: use 1→0'],
    ]);
    // Провал пересчитали весь: запись зовётся пересчётом, а путь помнит условия.
    expect(brief({ changes: [row(at(8, 35), 'sec', 5, 3, again)], path: [step(at(8, 35), 37, 36, { note: 'Новые условия' })] })[0]![0]).toBe('Новые условия');
  });

  it('форма, которую человек сохранил сразу после новых условий, — своё событие', () => {
    const changes = [row(at(8, 34), 'sp', 6, 4, { note: 'Новые условия', items: [item('rules')] }), row(at(8, 36), 'use', 0, 2, { note: 'С ваших слов', items: [item('form', 'Ц1', 'no', 'yes')] })];
    const path = [step(at(8, 34), 40, 30, { note: 'Новые условия' }), step(at(8, 36), 30, 34, { note: 'С ваших слов' })];
    expect(brief({ changes, path }).map((e) => e.slice(0, 2))).toEqual([['С ваших слов', '30 → 34'], ['Новые условия', '40 → 30']]);
  });

  it('оценку прервали в прежней версии: шаг находит записи по времени', () => {
    const changes = [row(at(9), 'ui', 3, 4), row(at(9, 5), 'sp', 1, 3)];
    expect(list({ changes, path: [step(at(9, 5), 30, 33, { run: 'потерян' })] }).map((e) => [e.level, e.small])).toEqual([['30 → 33', false], ['', false]]);
  });

  it('первая оценка — одна строка, впервые потом — своя группа', () => {
    const none = { items: undefined } as unknown as Partial<Change>;
    const changes = [row(at(7, 31, 20), 'use', null, 1, { run: 'a', ...none }), row(at(7, 40, 20), 'ui', null, 3, { run: 'a', ...none }), row(at(9), 'ai', null, 3, { run: 'b', ...none }), row(at(9, 5), 'ui', 3, 4, { run: 'b' }), row(at(10), 'arm', null, 2, { run: 'c', ...none })];
    const path = [step(at(7, 40, 20), null, 36, { run: 'a' }), step(at(9, 5), 36, 37, { run: 'b' })];
    expect(brief({ changes, path })).toEqual([
      ['Оценка', '', 'Оценили впервые: arm null→2'],
      ['Оценка', '36 → 37', `${AGAIN}: ui 3→4`, 'Оценили впервые: ai null→3'],
      ['Первая оценка, 2 характеристики', 'начали с 36'],
    ]);
    expect(list({ changes, path }).at(-1)!.when).toBe('20 декабря, 07:31');
  });

  it('дважды за событие — от начала к концу, вернулась — не показываем', () => {
    const twice = [row(at(9), 'ui', 3, 5, { run: 'a', code: 'same', items: [item('again', 'И1', 'no', 'yes')] }), row(at(9, 1), 'ui', 5, 2, { run: 'a', items: [item('form', 'И2')] })];
    expect(list({ changes: twice })[0]!.groups[0]!.rows).toMatchObject([{ from: 3, to: 2, items: [{ check: 'И1' }, { check: 'И2' }] }]);
    expect(list({ changes: twice })[0]!.groups[0]!.rows[0]!.code).toBeUndefined();
    const { items: _, ...old } = twice[0]!;
    expect(brief({ changes: [old, twice[1]!] })[0]![2]).toBe('Причину тогда не записывали: ui 3→2');
    const back = [twice[0]!, row(at(9, 1), 'ui', 5, 3, { run: 'a' })];
    expect(list({ changes: back })).toEqual([]);
    expect(brief({ changes: back, path: [step(at(9), 30, 31, { run: 'a' })] })).toEqual([['Оценка', '30 → 31']]);
  });

  it('работу сдал агент — видно у этого события и только у него', () => {
    const run = (id: string, more: object = {}) => ({ id, reason: 'recheck', at: at(9), ms: 1, by: null, stats: ['ui'], input: 0, output: 0, usd: null, ...more }) as HeroView['runs'][number];
    const changes = [row(at(9), 'ui', 3, 4, { run: 'a', note: 'Перепроверка' }), row(at(10), 'ui', 4, 5, { run: 'b', note: 'Перепроверка' })];
    expect(list({ changes, runs: [run('a', { agent: 'Codex' }), run('b')] }).map((e) => e.agent)).toEqual([undefined, 'Codex']);
  });

  it('ваш ответ посреди оценки: сдвиг оценки — от первого шага до последнего', () => {
    const changes = [row(at(9), 'ui', 3, 4, { run: 'a' }), row(at(9, 5), 'sec', 5, 2, { note: 'Ваш ответ', items: [item('said')] }), row(at(9, 9), 'sp', 1, 3, { run: 'a' })];
    const path = [step(at(9), 30, 32, { run: 'a', items: [own] }), step(at(9, 5), 32, 28, { note: 'Ваш ответ', title: 'Закрытое задание' }), step(at(9, 9), 28, 31, { run: 'a' })];
    expect(list({ changes, path }).map((e) => [e.name, e.level, e.own])).toEqual([['Ваш ответ', '32 → 28', false], ['Оценка', '30 → 31', true]]);
  });

  it('уровень сдвинулся без целой характеристики; начало пути — не событие', () => {
    const path = [step(at(7), null, 24, { note: 'Новые условия' }), step(at(8), null, 24, { note: 'Начало' }), step(at(9), 24, 25, { run: 'a' }), step(at(10), 25, 25, { note: 'Задание', title: 'Починить кнопку', run: 'q', items: [own] }), step(at(11), 25, 25, { items: [item('again')] })];
    expect(brief({ path })).toEqual([['Задание «Починить кнопку»', 'уровень прежний, 25'], ['Оценка', '24 → 25']]);
    // «Начало» записано в тот же миг, что и первый шаг.
    expect(brief({ changes: [row(at(9), 'ui', 3, 4, { note: 'Ваш ответ' })], path: [step(at(9), null, 24, { note: 'Начало' }), step(at(9), 24, 26, { note: 'Ваш ответ' })] })[0]!.slice(0, 2)).toEqual(['Ваш ответ', '24 → 26']);
  });

  it('старше трёх месяцев уровня героя нет, характеристики остаются', () => {
    const old = new Date(2026, 6, 1, 9).toISOString();
    const older = new Date(2026, 5, 1, 9).toISOString();
    const path = recent([step(older, 20, 22), step(old, 22, 25), step(at(9), 25, 26)], NOW);
    expect(brief({ changes: [row(older, 'ui', 1, 2), row(old, 'ui', 2, 3), row(at(9), 'ui', 3, 4)], path }).map((e) => e[1])).toEqual(['25 → 26', '22 → 25', '']);
  });

  it('смена ступени, «не подходит», испорченная дата', () => {
    expect(brief({ changes: [row(at(9), 'sp', 2, 3, { note: 'Теперь для своих', stage: 'circle', items: [] })] })).toEqual([['Теперь для своих', '', 'Сменился набор проверок: sp 2→3']]);
    expect(brief({ changes: [row(at(9), 'ai', 7, null, { items: [item('data', 'М1', 'yes', 'na')] })] })[0]![2]).toBe('Появились новые данные: ai 7→null');
    const odd = list({ changes: [row('x', 'ui', 3, 6), row(at(9), 'ui', 6, 5), row('x', 'sp', 1, 2, { note: 'Пересчёт' })] });
    expect(odd.map((e) => [e.name, e.when])).toEqual([['Пересчёт', ''], ['Оценка', 'Сегодня, 09:00'], ['Оценка', '']]);
    expect(new Set(odd.map((e) => e.key)).size).toBe(3);
  });

  it('что сдвинуло уровень: части видны, когда их несколько; одну причину называет сама характеристика', () => {
    const model: PathItem = { ...item('again', 'А1', 'yes', 'no'), w: 3 };
    const path = (to: number, ...items: PathItem[]): Step[] => [step(at(19, 17), 47, to, { run: 'a', of: 50, scale: 2, items })];
    const changes = [row(at(19, 17), 'arc', 7, 5, { run: 'a', code: 'same' })];
    expect(list({ changes, path: path(43, own, model) })[0]!.parts).toBe('Правка кода +2, другой ответ модели на тот же код −6');
    expect(list({ changes, path: path(41, model) })[0]!.parts).toBe('');
    // Ни одна характеристика не сдвинулась: причину больше негде увидеть.
    expect(list({ path: path(49, own) })[0]).toMatchObject({ small: true, parts: 'Правка кода +2' });
  });
});

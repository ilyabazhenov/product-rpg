import { describe, expect, it } from 'vitest';
import type { HeroView, RunRecord } from '../src/contract/state.ts';
import { recent, type PathItem, type Step } from '../src/core/path.ts';
import type { Cause, Change, ChangeItem } from '../src/core/cause.ts';
import type { Verdict } from '../src/core/types.ts';
import { costText, happenings, liveOf, weekText } from '../src/ui/history.ts';

const NOW = new Date(2026, 11, 22, 21).getTime();
const at = (h: number, m = 0, d = 22): string => new Date(2026, 11, d, h, m).toISOString();
const item = (cause: Cause, check = 'Б3', from: Verdict = 'yes', to: Verdict = 'no'): ChangeItem => ({ check, from, to, cause });
const row = (when: string, stat: Change['stat'], from: number | null, to: number | null, more: Partial<Change> = {}): Change => ({ at: when, stat, from, to, note: 'Оценка', items: [(to ?? 0) > (from ?? 0) ? item('again', 'Б3', 'no', 'yes') : item('again')], ...more });
const step = (when: string, from: number | null, to: number | null, more: Partial<Step> = {}): Step => ({ at: when, from, to, note: 'Оценка', title: '', of: 100, items: [], ...more });
const run = (id: string, when: string, minutes: number, reason: RunRecord['reason'] = 'assess'): RunRecord => ({ id, reason, at: when, ms: minutes * 60_000, by: null, stats: ['ui'], input: 0, output: 0, usd: null });
const list = (b: Partial<HeroView>) => happenings({ type: 'app', stage: 'all', off: [], changes: [], path: [], runs: [], trials: [], tasks: [], ...b }, NOW);
/** Коротко: название, уровень и что под какой причиной. */
const brief = (b: Parameters<typeof list>[0]) => list(b).map((e) => [e.name, e.result, ...e.groups.map((g) => `${g.title}: ${g.rows.map((r) => `${r.stat} ${r.from}→${r.to}`).join(', ')}`)]);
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
      ['Оценка', 'Прежний, 39', 'Изменились файлы: prt 5→6'],
      ['Оценка', '40 → 39', `${AGAIN}, файлы не менялись: use 0→1, sp 6→5`, 'Условия проверки изменились: sec 3→5'],
    ]);
    expect(list({ changes, path }).map((e) => e.date)).toEqual(['2026-12-22', '2026-12-22']);
    expect(list({ changes, path }).map((e) => [e.day, e.time, e.who])).toEqual([['Сегодня', '19:33', null], ['Сегодня', '19:17', null]]);
  });

  it('работу приняли, а ответ прежний — событие есть; со сдвигом оно одно', () => {
    const runs = [{ ...run('a', at(9), 5, 'recheck'), accepted: 'Защитить удаление', agent: 'Codex' }, { ...run('b', at(10), 5, 'recheck'), accepted: 'Другое' }, run('c', at(11), 5, 'recheck')];
    const all = list({ runs, changes: [row(at(10, 4), 'arm', 4, 5, { run: 'b', note: 'Перепроверка' })], path: [step(at(10, 4), 40, 41, { run: 'b' })] });
    expect(all.map((e) => [e.name, e.result, e.line, e.who])).toEqual([
      ['Задание', '', 'Итог тогда не записывали', 'you'], ['Задание «Другое»', 'Принято', 'Надёжность 4 → 5. Уровень 40 → 41', 'you'], ['Задание «Защитить удаление»', 'Принято', '', { agent: 'Codex' }],
    ]);
  });

  it('о файлах — только рядом с мнением модели: группа из-за них не дробится', () => {
    const rules = { run: 'a', items: [item('rules', 'Б3', 'no', 'yes')] };
    expect(brief({ changes: [row(at(9), 'sp', 4, 6, { ...rules, code: 'same' }), row(at(9, 1), 'sec', 3, 5, rules), row(at(9, 2), 'ui', 3, 4, { run: 'a', code: 'apart' })] })).toEqual([['Оценка', '', 'Условия проверки изменились: sp 4→6, sec 3→5', `${AGAIN}, файлы менялись в других местах: ui 3→4`]]);
  });

  it('старые записи без запуска: узнаём его по времени и названию', () => {
    const runs = [run('a', at(10), 20), run('b', at(11), 5, 'recheck')];
    const changes = [row(at(10, 5), 'use', 0, 1), row(at(10, 12), 'ui', 1, 0, { note: 'Ваш ответ', items: [item('said')] }), row(at(10, 19), 'sp', 6, 5), row(at(11, 2), 'sec', 3, 5, { note: 'Задание' }), row(at(12), 'arm', 3, 5)];
    expect(brief({ changes, runs }).map((e) => [e[0], e.slice(2).join()])).toEqual([
      ['Оценка', `${AGAIN}: arm 3→5`], ['Задание', `${AGAIN}: sec 3→5`], ['Ваш ответ', 'Так решили вы: ui 1→0'], ['Оценка: интерфейс', `${AGAIN}: use 0→1, sp 6→5`],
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
    expect(list({ changes, path: [step(at(9, 5), 30, 33, { run: 'потерян' })] }).map((e) => [e.result, e.line])).toEqual([['30 → 33', 'Скорость 1 → 3'], ['', 'Интерфейс 3 → 4']]);
  });

  it('первая оценка — одна строка, впервые потом — своя группа', () => {
    const none = { items: undefined } as unknown as Partial<Change>;
    const changes = [row(at(7, 31, 20), 'use', null, 1, { run: 'a', ...none }), row(at(7, 40, 20), 'ui', null, 3, { run: 'a', ...none }), row(at(9), 'ai', null, 3, { run: 'b', ...none }), row(at(9, 5), 'ui', 3, 4, { run: 'b' }), row(at(10), 'arm', null, 2, { run: 'c', ...none })];
    const path = [step(at(7, 40, 20), null, 36, { run: 'a' }), step(at(9, 5), 36, 37, { run: 'b' })];
    expect(brief({ changes, path })).toEqual([
      ['Оценка', '', 'Оценили впервые: arm null→2'],
      ['Оценка', '36 → 37', `${AGAIN}: ui 3→4`, 'Оценили впервые: ai null→3'],
      ['Первая оценка', 'Начали с 36'],
    ]);
    expect(list({ changes, path }).at(-1)).toMatchObject({ day: '20 декабря', time: '07:31', line: '2 характеристики' });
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
    expect(list({ changes, runs: [run('a', { agent: 'Codex' }), run('b')] }).map((e) => e.who)).toEqual(['you', { agent: 'Codex' }]);
  });

  it('ваш ответ посреди оценки: сдвиг оценки — от первого шага до последнего', () => {
    const changes = [row(at(9), 'ui', 3, 4, { run: 'a' }), row(at(9, 5), 'sec', 5, 2, { note: 'Ваш ответ', items: [item('said')] }), row(at(9, 9), 'sp', 1, 3, { run: 'a' })];
    const path = [step(at(9), 30, 32, { run: 'a', items: [own] }), step(at(9, 5), 32, 28, { note: 'Ваш ответ', title: 'Закрытое задание' }), step(at(9, 9), 28, 31, { run: 'a' })];
    expect(list({ changes, path }).map((e) => [e.name, e.result, e.tone, e.who])).toEqual([['Ваш ответ', '32 → 28', 'down', 'you'], ['Оценка', '30 → 31', 'up', null]]);
  });

  it('уровень сдвинулся без целой характеристики; начало пути — не событие', () => {
    const path = [step(at(7), null, 24, { note: 'Новые условия' }), step(at(8), null, 24, { note: 'Начало' }), step(at(9), 24, 25, { run: 'a' }), step(at(10), 25, 25, { note: 'Задание', title: 'Починить кнопку', run: 'q', items: [own] }), step(at(11), 25, 25, { items: [item('again')] })];
    expect(brief({ path })).toEqual([['Задание «Починить кнопку»', 'Прежний, 25'], ['Оценка', '24 → 25']]);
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
    expect(odd.map((e) => [e.name, e.day, e.time])).toEqual([['Пересчёт', '', ''], ['Оценка', 'Сегодня', '09:00'], ['Оценка', '', '']]);
    expect(new Set(odd.map((e) => e.key)).size).toBe(3);
  });

  it('что сдвинуло уровень: части видны, когда их несколько; одну причину называет сама характеристика', () => {
    const model: PathItem = { ...item('again', 'А1', 'yes', 'no'), w: 3 };
    const path = (to: number, ...items: PathItem[]): Step[] => [step(at(19, 17), 47, to, { run: 'a', of: 50, scale: 2, items })];
    const changes = [row(at(19, 17), 'arc', 7, 5, { run: 'a', code: 'same' })];
    expect(list({ changes, path: path(43, own, model) })[0]!.parts).toBe('Правка кода +2, другой ответ модели на тот же код −6');
    expect(list({ changes, path: path(41, model) })[0]!.parts).toBe('');
    // Ни одна характеристика не сдвинулась: причину больше негде увидеть.
    expect(list({ path: path(49, own) })[0]).toMatchObject({ line: 'Ни одна характеристика не сдвинулась на целый уровень', parts: 'Правка кода +2' });
  });

  describe('итог запуска', () => {
    const one = (more: Partial<RunRecord>, b: Partial<HeroView> = {}) => { const e = list({ runs: [{ ...run('a', at(9), 5), ...more }], ...b })[0]!; return [e.name, e.result, e.line, e.tone]; };
    const all: RunRecord['stats'] = ['ui', 'sp', 'sec', 'arm', 'rel', 'arc', 'stk', 'agt', 'prt', 'ai'];
    const flat = { level: { from: 39, to: 39 }, end: { how: 'done' as const } };

    it('оценка: что просили, сколько прочли, уровень прежний или сдвинулся', () => {
      expect(one({ stats: all, asked: 11, ...flat })).toEqual(['Оценка: весь продукт', 'Прежний, 39', '10 из 11 характеристик', 'flat']);
      expect(one({ stats: all, level: { from: 31, to: 38 }, end: { how: 'done' } }, { changes: [row(at(9), 'ui', 3, 4, { run: 'a' }), row(at(9), 'sp', 1, 3, { run: 'a' }), row(at(9), 'sec', 5, 2, { run: 'a' })] })).toEqual(['Оценка: весь продукт', '31 → 38', '10 характеристик. Выросли 2, снизилась 1', 'up']);
      expect(one({ stats: ['ai'], asked: 1, ...flat })[0]).toBe('Оценка: ИИ');
      expect(one({ stats: ['ui', 'sec', 'sp'], asked: 3, ...flat })[0]).toBe('Оценка: 3 характеристики');
      expect(one({ missing: true, ...flat })[0]).toBe('Оценка: недостающие ответы');
      expect(one({ changes: true, reread: { files: 0, again: 0, kept: 40 }, ...flat })).toEqual(['Оценка: только изменения', 'Прежний, 39', 'Файлы не менялись, модель не понадобилась', 'flat']);
      expect(one({ changes: true, reread: { files: 6, again: 9, kept: 31 }, ...flat })[2]).toBe('Изменилось 6 файлов. Спросили заново 9 ответов, 31 остался прежним');
      expect(one({ changes: true, reread: { files: 1, again: 0, kept: 40 }, ...flat })[2]).toBe('Изменился 1 файл. Спрашивать модель заново не пришлось');
      expect(one({ changes: true, reread: { files: 0, again: 0, kept: 40 }, ...flat, input: 900 })[2]).toBe('Файлы не менялись');
    });
    it('уровня не стало — это не «оценили впервые»', () => {
      const changes = [row(at(9), 'ui', 3, null), row(at(9), 'sp', 3, null), row(at(9), 'sec', 4, 6), row(at(9), 'arm', null, 2)].map((c) => ({ ...c, note: 'Новые условия' }));
      expect(list({ changes })[0]!.line).toBe('Выросла 1, впервые оценили 1, без уровня остались 2');
    });
    it('задание: приняли, не приняли, остановили, сорвалось', () => {
      const task = { reason: 'recheck' as const, quest: { id: 'q', title: 'Починить' } };
      expect(one({ ...task, ...flat, end: { how: 'accepted' } })).toEqual(['Задание «Починить»', 'Принято', 'Уровень прежний, 39', 'ok']);
      expect(one({ ...task, ...flat, end: { how: 'refused', why: 'Совета всё ещё нет.' } })).toEqual(['Задание «Починить»', 'Не принято', 'Совета всё ещё нет', 'bad']);
      expect(one({ ...task, ...flat, end: { how: 'stopped', why: 'Вы остановили проверку' } })).toEqual(['Задание «Починить»', 'Остановлено', 'Вы остановили проверку', 'flat']);
      expect(one({ ...task, ...flat, end: { how: 'failed', why: 'Кончился лимит' } })).toEqual(['Задание «Починить»', 'Не вышло', 'Кончился лимит', 'bad']);
    });
    it('оценка прервалась на половине: итог сорван, а сдвиг назван', () => {
      expect(one({ stats: ['ui'], asked: 11, level: { from: 40, to: 43 }, end: { how: 'failed', why: 'Кончился лимит' } })).toEqual(['Оценка: весь продукт', 'Не вышло', 'Кончился лимит. Уровень 40 → 43', 'bad']);
    });
    it('программа упала посреди оценки: уровня в записи нет, сдвиг берём из пути', () => {
      const cut = { stats: [], asked: 11, end: { how: 'stopped' as const, why: 'Проверка прервалась' } };
      expect(one(cut, { path: [step(at(9, 2), 40, 43, { run: 'a' })] }).slice(1, 3)).toEqual(['Остановлено', 'Проверка прервалась. Уровень 40 → 43']);
      expect(one(cut)[2]).toBe('Проверка прервалась');
    });
    it('идущая оценка уже сдвинула уровень — отдельного события о ней нет', () => {
      const book = { type: 'app' as const, stage: 'all' as const, off: [], trials: [], tasks: [], runs: [run('a', at(8), 5)], changes: [row(at(9), 'ui', 3, 4, { run: 'b' })], path: [step(at(9), 40, 43, { run: 'b' })] };
      expect(happenings(book, NOW).map((e) => e.key)).toEqual(['b', 'a']);
      expect(happenings(book, NOW, 'b').map((e) => e.key)).toEqual(['a']);
    });
    it('испытание: счёт из записи, а у старых — из самого боя', () => {
      const trial = { reason: 'trial' as const, stats: ['tst'] as RunRecord['stats'] };
      expect(one({ ...trial, score: { hit: 9, of: 12 }, level: { from: 37, to: 39 }, end: { how: 'done' } })).toEqual(['Испытание', '9 из 12', 'Тесты не заметили 3 ошибки. Уровень 37 → 39', 'flat']);
      const fight = { id: 'a', attacks: [{ outcome: 'blocked' }, { outcome: 'missed' }, { outcome: 'disputed' }] } as unknown as HeroView['trials'][number];
      expect(one(trial, { trials: [fight] })[1]).toBe('1 из 2');
      expect(one(trial, { trials: [{ ...fight, attacks: [], refused: 'Тесты падают' }] }).slice(1)).toEqual(['Не вышло', 'Тесты падают', 'bad']);
    });
    it('старая запись: шаг с работой ещё не значит «приняли», засчитанное задание — значит', () => {
      const old = { reason: 'recheck' as const };
      const path = [step(at(9, 1), 40, 41, { run: 'a', note: 'Задание', title: 'Починить', items: [own] })];
      expect(one(old, { path })).toEqual(['Задание «Починить»', '40 → 41', 'Ни одна характеристика не сдвинулась на целый уровень', 'up']);
      expect(one(old, { tasks: [{ id: 'q', state: 'done', run: 'a', plan: { title: 'Починить' } }] as unknown as HeroView['tasks'] })).toEqual(['Задание «Починить»', 'Принято', '', 'ok']);
    });
    it('сорванный запуск до первой оценки имени у неё не отнимает', () => {
      const bad: RunRecord = { ...run('x', at(8), 1), stats: [], asked: 11, level: { from: null, to: null }, end: { how: 'failed', why: 'Лимит' } };
      const good: RunRecord = { ...run('a', at(9), 9), stats: all, asked: 10, level: { from: null, to: 31 }, end: { how: 'done' } };
      const none = { items: undefined } as unknown as Partial<Change>;
      expect(list({ runs: [bad, good], changes: [row(at(9, 1), 'ui', null, 3, { run: 'a', ...none })] }).map((e) => [e.name, e.result, e.line])).toEqual([['Первая оценка', 'Начали с 31', '10 характеристик'], ['Оценка: весь продукт', 'Не вышло', 'Лимит']]);
    });
    it('время — начало запуска, а не первой записи; новые условия начала программа', () => {
      const e = list({ runs: [{ ...run('a', at(9), 5), ...flat }], changes: [row(at(9, 4), 'ui', 3, 4, { run: 'a' }), row(at(10), 'sec', 5, 4, { note: 'Новые условия', items: [item('rules')] })] });
      expect(e.map((x) => [x.time, x.took, x.who, x.kind])).toEqual([['10:00', '', 'program', 'rules'], ['09:00', '5 мин', 'you', 'assess']]);
    });
    it('расход словами; модель не спрашивали — молчим', () => {
      const by = { runner: 'claude', model: 'opus', effort: 'medium' } as const;
      const paid = { ...run('a', at(9), 5), by, input: 1_300_000, output: 10, cached: 820_000, usd: 4.83 };
      expect(costText(paid, [])).toBe('Отвечала модель opus, среднее усилие. Прочитано 1,3 млн токенов, из них 820 тыс. из кэша. $4,83 по подсчёту Claude Code');
      expect(costText({ ...paid, by: { runner: 'api-1', model: 'm', effort: 'default' }, input: 940, cached: null, usd: 0.001 }, [])).toBe('Отвечала модель m. Прочитано 940 токенов. Меньше $0,01 по подсчёту сервиса');
      expect(costText({ ...paid, input: 999_700, cached: 0, usd: null }, [])).toBe('Отвечала модель opus, среднее усилие. Прочитано 1 млн токенов');
      expect(costText(run('a', at(9), 5), [])).toBe('');
    });
    it('сводка за неделю и идущая работа', () => {
      expect(weekText([run('a', at(9), 5), { ...run('b', at(10), 5), agent: 'Codex' }, run('c', at(9, 0, 10), 5)], NOW)).toBe('за 7 дней: 2 запуска, агенты начали 1');
      expect(weekText([run('c', at(9, 0, 10), 5)], NOW)).toBe('');
      const job = { id: 'j', kind: 'recheck', quest: 'q', agent: 'Codex', stats: [] } as unknown as Parameters<typeof liveOf>[0];
      const hero = { type: 'app', stage: 'all', off: [], left: null, tasks: [{ id: 'q', plan: { title: 'Починить' } }] } as unknown as HeroView;
      expect(liveOf(job, hero)).toEqual({ kind: 'task', name: 'Задание «Починить»', who: { agent: 'Codex' } });
      expect(liveOf({ ...job, kind: 'download' }, hero)).toBeNull();
    });
  });
});

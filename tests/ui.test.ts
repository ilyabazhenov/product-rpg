import { describe, expect, it } from 'vitest';
import { isOwnPage, resolvePath } from '../src/main/scheme.ts';
import { day, duration, fullModel, plural } from '../src/ui/format.ts';
import { knight } from '../src/ui/figure/knight.ts';
import { outfit } from '../src/ui/figure/outfits.ts';
import type { HeroView, Job, Quest } from '../src/contract/state.ts';
import type { QuestPlan } from '../src/core/quest.ts';
import { BEASTS, STATS, type Stat } from '../src/core/types.ts';
import { linesOf, weakFirst } from '../src/ui/lines.ts';

describe('адреса окна', () => {
  it('свои файлы открываются, наружу не выйти', () => {
    expect(resolvePath('/app/ui', 'app://productrpg/index.html')).toBe('/app/ui/index.html');
    expect(resolvePath('/app/ui', 'app://productrpg/assets/a.js')).toBe('/app/ui/assets/a.js');
    // Разбор адреса сам убирает «..»: путь остаётся внутри папки окна.
    expect(resolvePath('/app/ui', 'app://productrpg/%2e%2e/secret.js')).toBe('/app/ui/secret.js');
    for (const u of ['app://productrpg/..%2fsecret.js', 'app://other/index.html', 'file:///etc/passwd', 'app://productrpg/a.sh', 'app://productrpg/%00.js', 'app://productrpg//a.js']) expect([u, resolvePath('/app/ui', u)]).toEqual([u, null]);
  });
  it('запросы принимаем только от своей страницы', () => {
    expect(isOwnPage('app://productrpg/index.html')).toBe(true);
    for (const u of ['https://productrpg/index.html', 'app://productrpg.evil/index.html', 'app://productrpg/other.html', '']) expect(isOwnPage(u)).toBe(false);
  });
});

describe('слова и числа', () => {
  it('склонения', () => expect([1, 2, 5, 11, 21, 112].map((n) => plural(n, 'файл', 'файла', 'файлов'))).toEqual(['1 файл', '2 файла', '5 файлов', '11 файлов', '21 файл', '112 файлов']));
  it('даты', () => {
    const now = new Date(2026, 11, 20, 0, 30).getTime();
    expect(day(new Date(2026, 11, 20, 0, 5).toISOString(), now)).toBe('сегодня');
    expect(day(new Date(2026, 11, 19, 23, 50).toISOString(), now)).toBe('вчера');
    expect(day(new Date(2025, 2, 3).toISOString(), now)).toBe('3 марта 2025');
  });
  it('время и модели', () => {
    expect([duration(5_000), duration(125_000), duration(3_700_000)]).toEqual(['5 с', '2 мин 5 с', '1 ч 1 мин']);
    expect(['claude-opus-5-5', 'claude-haiku-4-5-20251001', 'gpt-5.5', 'свой'].map(fullModel)).toEqual(['Opus 5.5', 'Haiku 4.5', 'gpt-5.5', 'свой']);
  });
});

describe('рисунки', () => {
  it('у каждого зверя на месте все вещи, трещины и вид без оценки', () => {
    const levels = Object.fromEntries(STATS.map((s) => [s, 8]));
    for (const beast of BEASTS) {
      const svg = knight({ beast, hue: 'blue', levels, wounds: ['sec', 'arm'], mode: 'ok', id: 'x' });
      for (const s of STATS) expect([beast, s, svg.includes(`data-part="${s}"`)]).toEqual([beast, s, true]);
      expect(svg).toContain('data-crack');
      expect(knight({ beast, hue: 'blue', levels: {}, wounds: [], mode: 'fog', id: 'x' })).not.toContain('data-crack');
      expect(outfit('bot', beast, 'blue', 'x')).not.toMatch(/undefined|NaN/);
      expect(svg).not.toMatch(/undefined|NaN/);
    }
  });
});

describe('Оружейная', () => {
  const task = (key: string, wound = false): QuestPlan => ({ key, title: `Задание ${key}`, why: 'Почему', checks: [key], gains: [], wound }) as unknown as QuestPlan;
  const view = (more: Partial<HeroView>, levels: Partial<Record<Stat, [number | null, string[]?]>> = {}): HeroView => ({
    id: 'h', name: 'Демо', quest: null, left: null, works: [], quests: [], ...more,
    level: { level: 5, unknown: 0, wounds: [], stats: Object.fromEntries(STATS.map((s) => [s, { stat: s, level: levels[s]?.[0] === undefined ? 8 : levels[s][0], unknown: 0, wounds: levels[s]?.[1] ?? [] }])) },
  }) as unknown as HeroView;
  const taken = (key: string, more: Partial<Quest> = {}): Quest => ({ id: 'q', plan: task(key), state: 'taken', ...more }) as unknown as Quest;
  const job = (kind: Job['kind']): Job => ({ id: 'j', heroId: 'h', kind, stats: [], note: null }) as unknown as Job;

  it('раненые характеристики выше слабых, неизвестные в конце', () => {
    const order = weakFirst(view({}, { arm: [7, ['Н10']], sec: [4, ['Б2']], rel: [1], tst: [null] }));
    expect(order.slice(0, 3)).toEqual(['sec', 'arm', 'rel']);
    expect(order.at(-1)).toBe('tst');
    expect([...order].sort()).toEqual([...STATS].sort());
  });
  it('задание в работе стоит первым и не повторяется', () => {
    const lines = linesOf(view({ quests: [task('a', true), task('b'), task('c')], quest: taken('b') }), []);
    expect(lines.map((l) => [l.title, l.take])).toEqual([['Задание b', undefined], ['Задание a', 'a'], ['Задание c', 'c']]);
    expect(new Set(lines.map((l) => l.key)).size).toBe(3);
  });
  it('идущая проверка выше всего, перепроверку задания дважды не показываем', () => {
    const h = view({ quests: [task('a')], quest: taken('b') });
    expect(linesOf(h, [job('assess')]).map((l) => l.to.at)).toEqual(['run', 'quest', 'quest']);
    expect(linesOf(h, [job('recheck')]).map((l) => l.take)).toEqual([undefined, 'a']);
    expect(linesOf(h, [{ ...job('assess'), heroId: 'другой' }])[0]!.title).toBe('Задание b');
  });
  it('сделанное задание местом не занимает', () => expect(linesOf(view({ quests: [task('a')], quest: taken('b', { state: 'done' }) }), []).map((l) => l.take)).toEqual(['a']));
});

import { describe, expect, it } from 'vitest';
import { isOwnPage, resolvePath } from '../src/main/scheme.ts';
import { aboutNote, barEnds, dataNote, day, duration, fullModel, levelText, plural, runnersNote, usual, usualText } from '../src/ui/format.ts';
import { knight } from '../src/ui/figure/knight.ts';
import { outfit } from '../src/ui/figure/outfits.ts';
import type { AppState, GithubView, HeroView, Job, Quest, RunnerView, RunRecord, UpdateView } from '../src/contract/state.ts';
import type { QuestPlan } from '../src/core/quest.ts';
import type { Cause, Change, ChangeItem } from '../src/core/cause.ts';
import { checksOf } from '../src/core/checks.ts';
import { statLevel } from '../src/core/levels.ts';
import { BEASTS, STATS, type Answers, type Stat, type Verdict } from '../src/core/types.ts';
import { linesOf, weakFirst } from '../src/ui/lines.ts';
import { whyLine, whyTitle, whyUnder } from '../src/ui/why.ts';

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

describe('полоса характеристики', () => {
  const ends = (stat: Stat, v: Verdict[]): number[] => { const a = Object.fromEntries(checksOf(stat).map((c, i) => [c.id, { id: c.id, verdict: v[i], judge: { by: 'program' } }])) as unknown as Answers; return barEnds(stat, statLevel(stat, a), a); };
  it('непроверенное занимает свою долю из десяти делений, а не деление на проверку', () => {
    expect(ends('stk', ['yes', 'yes', 'yes', 'unknown', 'unknown'])).toEqual([6, 6, 10]);
    expect(ends('stk', ['yes', 'yes', 'yes', 'no', 'unknown'])).toEqual([6, 6, 8]);
    expect(ends('stk', ['na', 'na', 'na', 'na', 'na'])).toEqual([0, 0, 0]);
    expect(barEnds('stk', statLevel('stk', {}), {})).toEqual([0, 0, 10]);
  });
  it('при любых ответах ранение и непроверенное видны, а «нет» не прячется', () => {
    for (const stat of STATS) for (let n = 0; n < 5 ** checksOf(stat).length; n += checksOf(stat).length > 6 ? 97 : 7) {
      const v = checksOf(stat).map((_, i) => (['yes', 'almost', 'no', 'unknown', 'na'] as const)[Math.floor(n / 5 ** i) % 5]!);
      const [on, wound, unknown] = ends(stat, v) as [number, number, number];
      const seen = [wound > on, unknown > wound, unknown <= 10, unknown < 10];
      const no = checksOf(stat).map((c, i) => (v[i] === 'no' ? c.wound : null));
      const all = v.every((x) => x === 'na');
      expect([stat, v, ...seen.slice(0, 3), all || seen[3] || !no.includes(false)]).toEqual([stat, v, no.includes(true), v.includes('unknown'), true, true]);
    }
  });
});

describe('состояние раздела настроек', () => {
  it('исполнители', () => {
    const of = (states: RunnerView['state'][], runnersAt: string | null = 'x') => runnersNote({ runners: states.map((state) => ({ state }) as RunnerView), runnersAt });
    expect(of([], null)).toEqual({ text: 'Ищем программы' });
    expect(of([])).toEqual({ text: 'Никто не подключён', tone: 'bad' });
    expect([of(['ready', 'login']), of(['ready', 'limit', 'ready'], null)]).toEqual([{ text: 'Готов 1 из 2' }, { text: 'Готовы 2 из 3' }]);
    expect(of(['limit', 'login'])).toEqual({ text: 'Лимит исчерпан' });
    for (const s of ['missing', 'login', 'old', 'offline'] as const) expect(of([s])).toEqual({ text: 'Никто не готов', tone: 'bad' });
  });
  it('данные и сеть: беда с GitHub важнее выключенной сверки', () => {
    const of = (state: GithubView['state'], net: boolean) => dataNote({ github: { state, login: null, note: null }, settings: { net } as AppState['settings'] }).text;
    for (const net of [true, false]) expect([of('login', net), of('missing', net), of('offline', net)]).toEqual(['Нет входа в GitHub', 'gh не установлен', 'GitHub не отвечает']);
    expect([of('ready', true), of('unknown', true), of('ready', false), of('unknown', false)]).toEqual(['GitHub подключён', 'Узнаём про GitHub', 'Без сверки с интернетом', 'Без сверки с интернетом']);
  });
  it('о программе: без связи при проверке не пугаем', () => {
    const of = (phase: UpdateView['phase'], at?: 'check' | 'load' | 'install') => aboutNote({ version: '0.1.0', phase, next: '0.2.0', percent: 0, checkedAt: null, failed: at ? { at, why: 'offline' } : null });
    expect(aboutNote(null)).toBeNull();
    for (const p of ['source', 'place', 'idle', 'checking', 'current'] as const) expect(of(p)).toEqual({ text: 'Версия 0.1.0' });
    for (const p of ['found', 'loading', 'verifying'] as const) expect(of(p)).toEqual({ text: 'Вышла 0.2.0' });
    expect([of('ready'), of('installing')]).toEqual([{ text: 'Готова 0.2.0', tone: 'ok' }, { text: 'Обновляем до 0.2.0' }]);
    expect([of('failed', 'check'), of('failed', 'load'), of('failed', 'install')]).toEqual([{ text: 'Версия 0.1.0' }, { text: 'Не обновилась', tone: 'bad' }, { text: 'Не обновилась', tone: 'bad' }]);
  });
});

describe('обычное время оценки', () => {
  const by = { runner: 'claude' as const, model: 'opus', effort: 'high' };
  const MIN = 60_000;
  const run = (min: number, more: Partial<RunRecord> = {}): RunRecord => ({ id: 'r', reason: 'assess', at: '2026-12-20T10:00:00.000Z', ms: min * MIN, by, stats: STATS.slice(0, 4), asked: 4, input: 0, output: 0, usd: null, ...more });
  const of = (...runs: RunRecord[]): HeroView[] => runs.map((r) => ({ runs: [r] }) as unknown as HeroView);
  it('считает только такие же и законченные', () => {
    expect(usual([], by, 4)).toBeNull();
    expect(usual(of(run(4.1), run(10.02)), by, 4)).toEqual({ from: 4, to: 10, runs: 2 });
    const others = [run(1, { by: { ...by, model: 'sonnet' } }), run(1, { by: { ...by, effort: 'low' } }), run(1, { by: { ...by, runner: 'codex' } }), run(1, { by: null }), run(1, { reason: 'recheck' }),
      run(1, { stats: STATS.slice(0, 5), asked: 5 }), run(1, { asked: 9 })];
    expect(usual(of(...others), by, 4)).toBeNull();
    // Старая запись не помнит, сколько просили: верим только полной.
    const { asked: _, ...old } = run(7);
    expect(usual(of(old), by, 4)).toBeNull();
    // Полной тогда была оценка девяти: новые характеристики этого не меняют.
    expect(usual(of({ ...old, stats: STATS.filter((s) => s !== 'tst').slice(0, 9) }), by, 9)).toEqual({ from: 7, to: 7, runs: 1 });
  });
  it('помнит пять последних', () => {
    const day = (d: number, min: number): RunRecord => run(min, { at: `2026-12-${d}T10:00:00.000Z` });
    expect(usual(of(day(10, 60), day(15, 5), day(14, 4), day(13, 3), day(12, 6), day(11, 7)), by, 4)).toEqual({ from: 3, to: 7, runs: 5 });
  });
  it('говорит словами', () => {
    expect(usualText({ from: 4, to: 10, runs: 2 }, 10 * MIN)).toBe('обычно 4–10 минут');
    expect(usualText({ from: 4, to: 10, runs: 2 }, 10 * MIN + 1)).toBe('дольше обычного: чаще 4–10 минут');
    expect(usualText({ from: 4, to: 4, runs: 3 })).toBe('обычно около 4 минут');
    expect(usualText({ from: 10, to: 10, runs: 1 }, 60 * MIN)).toBe('прошлая такая оценка: 10 минут');
    expect(usual(of(run(0.1)), by, 4)).toEqual({ from: 1, to: 1, runs: 1 });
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
    level: { level: 5, unknown: 0, wounds: [], stats: Object.fromEntries(STATS.map((s) => [s, { stat: s, na: false, level: levels[s]?.[0] === undefined ? 8 : levels[s][0], unknown: 0, wounds: levels[s]?.[1] ?? [] }])) },
  }) as unknown as HeroView;
  const taken = (key: string, more: Partial<Quest> = {}): Quest => ({ id: 'q', plan: task(key), state: 'open', ...more }) as unknown as Quest;
  const job = (kind: Job['kind']): Job => ({ id: 'j', heroId: 'h', kind, stats: [], note: null }) as unknown as Job;

  it('раненые характеристики выше слабых, неизвестные в конце', () => {
    const order = weakFirst(view({}, { arm: [7, ['Н10']], sec: [4, ['Б2']], rel: [1], tst: [null] }));
    expect(order.slice(0, 3)).toEqual(['sec', 'arm', 'rel']);
    expect(order.at(-1)).toBe('tst');
    expect([...order].sort()).toEqual([...STATS].sort());
  });
  it('неподходящая характеристика — последняя, и знак у неё свой', () => {
    const h = view({}, { rel: [1], tst: [null], ai: [null] });
    h.level.stats.ai.na = true;
    expect(weakFirst(h).slice(-2)).toEqual(['tst', 'ai']);
    expect([h.level.stats.rel, h.level.stats.tst, h.level.stats.ai].map(levelText)).toEqual(['1', '?', '–']);
  });
  it('задание в работе стоит первым и не повторяется', () => {
    const lines = linesOf(view({ quests: [task('a', true), task('b'), task('c')], quest: taken('b') }), []);
    expect(lines.map((l) => [l.title, l.take])).toEqual([['Задание b', undefined], ['Задание a', 'a'], ['Задание c', 'c']]);
    expect(new Set(lines.map((l) => l.key)).size).toBe(3);
  });
  it('идущая проверка выше всего, перепроверку задания дважды не показываем', () => {
    const h = view({ quests: [task('a')], quest: taken('b') });
    expect(linesOf(h, [job('assess')]).map((l) => l.to.at)).toEqual(['run', 'quest', 'hero']);
    expect(linesOf(h, [job('recheck')]).map((l) => l.title).slice(1)).toEqual(['Задание a']);
    expect(linesOf(h, [{ ...job('assess'), heroId: 'другой' }])[0]!.title).toBe('Задание b');
  });
  it('начатое задание не подменить с главного экрана: остальные ведут к списку', () => {
    const rest = (quest: Quest, jobs: Job[] = []) => linesOf(view({ quests: [task('a')], quest }), jobs).at(-1)!;
    const list = { at: 'hero', id: 'h', tab: 'quests' };
    for (const l of [rest(taken('b', { state: 'sent' })), rest(taken('b', { state: 'failed' })), rest(taken('b', { edited: true })), rest(taken('b'), [job('recheck')]), rest(taken('b'), [job('assess')])]) expect([l.take, l.to]).toEqual([undefined, list]);
    expect(rest(taken('b')).take).toBe('a');
  });
  it('сделанное задание местом не занимает', () => expect(linesOf(view({ quests: [task('a')], quest: taken('b', { state: 'done' }) }), []).map((l) => l.take)).toEqual(['a']));
});

describe('почему изменился уровень', () => {
  const item = (cause: Cause, from: Verdict = 'yes', to: Verdict = 'no'): ChangeItem => ({ check: 'Б3', from, to, cause });
  const change = (more: Partial<Change>): Change => ({ at: new Date().toISOString(), stat: 'sec', from: 6, to: 3, note: 'Оценка', ...more });
  it('заголовок, дата и код', () => {
    const c = change({ code: 'same', items: [item('search'), item('search'), item('strict', 'almost'), item('split', 'almost', 'unknown')] });
    expect(whyTitle(c)).toBe('Было 6, стало 3: проверка стала строже');
    expect(whyUnder(c)).toBe('Сегодня. Код с прошлой проверки не менялся');
    expect(whyLine(c)).toBe('Проверка стала строже: 3 ответа из 4. Код с прошлой проверки не менялся');
    expect(whyUnder(change({ items: [item('unsure')] }))).toBe('Сегодня');
  });
  it('две причины, одна на всех, ожидание и старая запись', () => {
    expect(whyLine(change({ items: [item('code'), item('again')] }))).toBe('Изменился код и модель ответила иначе: 2 ответа');
    expect(whyLine(change({ code: 'touched', items: [item('code')] }))).toBe('Изменился код: 1 ответ');
    expect(whyLine(change({ code: 'touched', items: [item('missed')] }))).toBe('Нашлось то, что раньше пропустили: 1 ответ. Связанный код менялся');
    expect(whyLine(change({ items: [item('trial')] }))).toBe('Показало испытание: 1 ответ');
    expect(whyTitle(change({ items: [item('rules', 'yes', 'unknown')] }))).toBe('Было 6, стало 3: условия проверки изменились, нужна новая оценка');
    expect(whyLine(change({}))).toBe('Причину тогда не записывали');
  });
  it('перестало подходить и стало подходить', () => {
    expect(whyTitle(change({ to: null, items: [item('data', 'yes', 'na')] }))).toBe('Было 6, теперь не подходит: появились новые данные');
    expect(whyTitle(change({ from: null, to: 5, items: [item('code', 'na', 'yes')] }))).toBe('Раньше не подходило, стало 5: изменился код');
  });
});

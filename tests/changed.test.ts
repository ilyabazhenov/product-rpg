import { describe, expect, it } from 'vitest';
import type { HeroView, Job, RunRecord } from '../src/contract/state.ts';
import { ago, changedHeroes } from '../src/ui/changed.ts';

const at = (d: number, h = 12): string => new Date(2026, 11, d, h).toISOString();
const NOW = new Date(2026, 11, 22, 15).getTime();
const run = (iso: string, more: Partial<RunRecord> = {}): RunRecord => ({ id: 'r', reason: 'assess', at: iso, ms: 1, by: null, stats: ['sec'], input: 0, output: 0, usd: null, ...more });
const view = (id: string, assessedAt: string | null, commits: (string | null)[], more: Partial<HeroView> = {}): HeroView =>
  ({ id, type: 'app', stage: 'all', off: [], answers: {}, assessedAt, left: null, runs: [], sourceViews: commits.map((lastCommitAt) => ({ lastCommitAt })), ...more }) as unknown as HeroView;
const ids = (heroes: HeroView[], jobs: Job[] = []): string[] => changedHeroes({ heroes, jobs }).map((x) => x.hero.id);

describe('изменившиеся герои', () => {
  it('спросили только недостающее — остальное посчитано по старому коду', () => {
    const runs = [run(at(10)), run(at(20), { missing: true })];
    expect(ids([view('a', at(10), [at(15)], { runs })])).toEqual(['a']);
  });
  it('берём тех, у кого коммит новее оценки, и свежие правки ставим первыми', () => {
    expect(ids([view('old', at(20), [at(19)]), view('b', at(10), [at(18)]), view('a', at(19), [at(3), at(21), null])])).toEqual(['a', 'b']);
  });
  it('коммит во время оценки она не видела, поэтому герой в списке', () => {
    const h = view('a', at(20, 14), [at(20, 13)], { runs: [run(at(20, 12))] });
    expect(changedHeroes({ heroes: [h], jobs: [] })).toEqual([{ hero: h, editedAt: at(20, 13), studiedAt: at(20, 12) }]);
  });
  it('перепроверили одну характеристику — остальные посчитаны по старому коду', () => {
    const runs = [run(at(10), { stats: ['sec', 'ui'] }), run(at(20))];
    expect(changedHeroes({ heroes: [view('a', at(20), [at(18)], { runs })], jobs: [] })[0]?.studiedAt).toBe(at(10));
    expect(ids([view('a', at(21), [at(18)], { runs: [...runs, run(at(21), { stats: ['ui'] })] })])).toEqual([]);
  });
  it('задание, испытание и сорвавшаяся оценка код целиком не читали', () => {
    expect(ids([view('a', at(10), [at(18)], { runs: [run(at(9)), run(at(19), { reason: 'recheck' }), run(at(20), { reason: 'trial' }), run(at(21), { stats: [] })] })])).toEqual(['a']);
  });
  it('не изученных, занятых, прерванных, без проверок и без коммитов не берём', () => {
    const left = { stats: ['sec' as const], by: { runner: 'claude' as const, model: 'opus', effort: 'low' }, why: '', until: null };
    expect(ids([view('new', null, [at(20)]), view('busy', at(1), [at(20)]), view('left', at(1), [at(20)], { left }), view('bare', at(1), [null]), view('none', at(1), [])], [{ heroId: 'busy' } as Job])).toEqual([]);
  });
});

describe('сколько прошло', () => {
  it('считаем по дням календаря', () => {
    expect([at(22, 1), at(21, 23), at(20, 23), at(17), at(8), at(1)].map((x) => ago(x, NOW))).toEqual(['сегодня', 'вчера', '2 дня назад', '5 дней назад', '2 недели назад', '3 недели назад']);
    expect(ago(new Date(2026, 8, 20).toISOString(), NOW)).toBe('3 месяца назад');
  });
  it('дата из будущего остаётся датой', () => { expect(ago(at(25), NOW)).toBe('25 декабря'); });
});

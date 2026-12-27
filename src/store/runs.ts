import { RUN_ENDS, type RunEnd, type RunRecord } from '../contract/state.ts';
import { PAYS, type Pays, type Tokens } from '../core/spend.ts';
import { STATS, type Stat } from '../core/types.ts';

const REASONS: readonly unknown[] = ['assess', 'recheck', 'trial', 'rank'];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v !== '' && v.length <= max;
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
/** Негодное число — «не сказано», а не ноль: иначе оно стало бы известной суммой. */
const known = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const isLevel = (v: unknown): v is number | null => v === null || (typeof v === 'number' && v >= 0 && v <= 100);

/** То, что добавила история. Негодное поле выпадает одно: сама запись держит расход и суточный предел. */
function told(r: Record<string, unknown>): Pick<RunRecord, 'end' | 'quest' | 'level' | 'score' | 'reread'> {
  const { end, quest, level, score, reread } = r;
  return {
    ...(isObj(end) && (RUN_ENDS as readonly unknown[]).includes(end.how) ? { end: { how: end.how as RunEnd['how'], ...(typeof end.why === 'string' && end.why ? { why: end.why.slice(0, 400) } : {}) } } : {}),
    ...(isObj(quest) && isText(quest.id, 60) && typeof quest.title === 'string' ? { quest: { id: quest.id, title: quest.title.slice(0, 200) } } : {}),
    ...(isObj(level) && isLevel(level.from) && isLevel(level.to) ? { level: { from: level.from, to: level.to } } : {}),
    ...(isObj(score) && count(score.of) > 0 && count(score.hit) <= count(score.of) ? { score: { hit: count(score.hit), of: count(score.of) } } : {}),
    ...(isObj(reread) ? { reread: { files: count(reread.files), again: count(reread.again), kept: count(reread.kept) } } : {}),
  };
}

/** Чем платили и чего о расходе не сказали. Негодное поле выпадает одно. */
function paid(r: Record<string, unknown>): Pick<RunRecord, 'turns' | 'cached' | 'unpriced' | 'uncounted' | 'pays' | 'model'> {
  const { turns, cached, unpriced: u, uncounted, pays, model } = r;
  const left: Tokens | null = isObj(u) && known(u.input) !== null && known(u.output) !== null ? { input: count(u.input), output: count(u.output), cached: known(u.cached) } : null;
  return {
    ...(typeof turns === 'number' || turns === null ? { turns: known(turns) } : {}), ...(typeof cached === 'number' || cached === null ? { cached: known(cached) } : {}),
    ...(left ? { unpriced: left } : {}), ...(count(uncounted) > 0 ? { uncounted: count(uncounted) } : {}),
    ...((PAYS as readonly unknown[]).includes(pays) ? { pays: pays as Pays } : {}), ...(isText(model, 200) ? { model } : {}),
  };
}

/** Запуски из файла героя. Негодная запись выпадает одна. Запуск агента остаётся и без имени: по нему считается суточный предел. */
export function savedRuns(v: unknown): RunRecord[] {
  return (Array.isArray(v) ? (v as unknown[]) : []).flatMap((r): RunRecord[] => {
    if (!isObj(r) || !isText(r.id, 60) || !REASONS.includes(r.reason) || typeof r.at !== 'string' || Number.isNaN(Date.parse(r.at))) return [];
    const { end: _e, quest: _q, level: _l, score: _s, reread: _r, agent, accepted, by, stats, asked, turns: _t, cached: _c, unpriced: _u, uncounted: _n, pays: _p, model: _m, ...rest } = r;
    const named = isObj(by) && isText(by.runner, 80) && isText(by.model, 200) && isText(by.effort, 40);
    return [{
      ...(rest as unknown as RunRecord), ms: count(r.ms), input: count(r.input), output: count(r.output), usd: known(r.usd),
      by: named ? (by as unknown as RunRecord['by']) : null, stats: Array.isArray(stats) ? stats.filter((s): s is Stat => (STATS as readonly unknown[]).includes(s)) : [],
      ...(typeof asked === 'number' ? { asked: count(asked) } : {}), ...paid(r),
      ...(agent === undefined ? {} : { agent: isText(agent, 200) ? agent : '?' }), ...(isText(accepted, 1_000) ? { accepted } : {}), ...told(r),
    }];
  });
}

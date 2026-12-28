import type { Hero, RunEnd, RunRecord } from '../contract/state.ts';
import { kitFor } from '../core/checks.ts';
import { heroLevel } from '../core/levels.ts';
import { AGENT_DAY } from '../core/quest.ts';
import { safeText, type Running } from './context.ts';
import { W } from './words/index.ts';

/** Проверок от агентов храним не меньше самого большого суточного предела: он считает их по этой истории. */
const BY_AGENTS = Math.max(...AGENT_DAY.map((n) => n ?? 0));
/** Последние запуски. Проверки заданий, от агентов и от человека, считаем отдельно, чтобы они не вытеснили оценки. */
export function recentRuns(runs: Hero['runs']): Hero['runs'] {
  const keep = new Set([...runs.filter((r) => r.agent).slice(-BY_AGENTS), ...runs.filter((r) => !r.agent && r.reason === 'recheck').slice(-60), ...runs.filter((r) => !r.agent && r.reason !== 'recheck').slice(-60)]);
  return runs.filter((r) => keep.has(r));
}

/** Причина приходит от модели и из ошибок, название — из задания: оба увидит окно. */
const WHY_MAX = 400;
const TITLE_MAX = 200;
const levelOf = (h: Hero): number | null => heroLevel(kitFor(h), h.answers).level;

/** Работу прервал не человек: с этим же запись остаётся и после падения программы. */
const CUT: RunEnd = { how: 'stopped', why: W.runs.cut };
/** Чем кончилась прерванная работа. null — её не прерывали. */
export const cutOf = (r: Running): RunEnd | null => (!r.stop.signal.aborted ? null : r.view.stopping ? { how: 'stopped', why: W.runs.stopped } : CUT);

/** Записать запуск до его начала: программу могут закрыть, а история и суточный предел агентов о нём уже знают. Сохраняет вызвавший. */
export function begin(h: Hero, r: Running, reason: RunRecord['reason'], more: Pick<Partial<RunRecord>, 'by' | 'agent' | 'quest' | 'asked' | 'missing' | 'changes' | 'pays'> = {}): RunRecord {
  const level = levelOf(h);
  const { quest } = more;
  const run: RunRecord = {
    id: r.view.id, reason, at: new Date().toISOString(), ms: 0, by: r.view.by, stats: [], input: 0, output: 0, usd: null, ...more,
    ...(quest ? { quest: { id: quest.id, title: safeText(quest.title, TITLE_MAX) } } : {}), level: { from: level, to: level }, end: CUT,
  };
  // Уровень «после» узнаем в конце. Упала программа — сдвиг возьмут из пути, а не из этой записи.
  const { level: _, ...open } = run;
  h.runs = [...h.runs, open];
  return run;
}

/** Заменить начатую запись настоящей: чем кончилось, что прочитано и сколько потрачено. */
export function finish(h: Hero, run: RunRecord, end: RunEnd, more: Partial<RunRecord>): void {
  const why = safeText(end.why, WHY_MAX);
  h.runs = [...h.runs.filter((x) => x.id !== run.id), { ...run, ms: Date.now() - Date.parse(run.at), ...more, level: { from: run.level!.from, to: levelOf(h) }, end: { how: end.how, ...(why ? { why } : {}) } }];
}

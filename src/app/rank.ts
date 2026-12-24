import type { Hero, Unranked } from '../contract/state.ts';
import { regraded, unranked } from '../core/accepted.ts';
import { NOTES } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { kitFor } from '../core/checks.ts';
import { stillThere } from '../core/refute.ts';
import { again, graded } from '../core/rank.ts';
import type { Check, Flaw } from '../core/types.ts';
import { AT_ONCE, RunnerError, type Runner } from '../runners/types.ts';
import { apply } from './apply.ts';
import { isFinal, meter, type AskContext } from './assess.ts';
import { allow, message, runnerOf, startJob, type Ctx, type Running } from './context.ts';
import { refreshCopies } from './download.ts';
import { gather, type Material } from './material.ts';
import { gated } from './parts.ts';
import { askRanks, inPortions, PORTION, settleRanks, type Suspect } from './recheck.ts';
import { recentRuns } from './study.ts';
import { lastJudge } from './tasks.ts';

/** Чем кончился прошлый раз. Живёт в памяти: после перезапуска о том же можно спросить снова. */
export interface Ranking { /** Находки, чьих строк в коде уже нет: спрашивать не о чем. */ gone: ReadonlySet<string>; note: string | null }

const keyOf = (check: string, f: Flaw): string => JSON.stringify([check, f.file, f.line, f.quote, f.what]);
const waiting = (c: Ctx, h: Hero): Suspect[] => { const gone = c.ranks.get(h.id)?.gone; return unranked(kitFor(h), h.answers).filter((x) => !gone?.has(keyOf(x.check.id, x.flaw))); };
/** Больше не спросим, что бы ни случилось: запрос на порцию и ещё один на неё же — подтвердить или повторить ответ не по форме. */
const asksFor = (flaws: number): number => Math.ceil(flaws / PORTION) * 2;

/** Находки, о важности которых ещё не спрашивали. null — таких нет. */
export function unrankedOf(c: Ctx, h: Hero): Unranked | null {
  const all = unranked(kitFor(h), h.answers).length;
  if (all === 0) return null;
  const flaws = waiting(c, h).length;
  return { flaws, asks: asksFor(flaws), gone: all - flaws, note: c.ranks.get(h.id)?.note ?? null };
}

/** Спросить о важности старых находок. Продукт заново не оцениваем: судья, дата и код ответов остаются прежними. */
export function startRank(c: Ctx, h: Hero): void {
  if (c.queue.some((w) => w.h === h)) throw new Error('Сначала проверим работу, которую сдал агент: от неё список находок изменится');
  const list = waiting(c, h);
  if (list.length === 0) throw new Error('Важность всех находок уже известна');
  if (h.sources.length === 0) throw new Error('У героя нет ни одного источника');
  const by = lastJudge(h) ?? c.settings.last;
  if (!by) throw new Error('Не выбрано, кто проверяет героя: нажмите «Проверить заново»');
  // Согласие берём прежнее: без него код никто не читает.
  allow(c, h, by, false);
  startJob(c, 'rank', h.id, by, [], (r) => run(c, h, list, by, r));
  c.ranks.delete(h.id);
}

/** Тот же исполнитель, но не больше обещанного. После лимита и отказа во входе остальных не спрашиваем: ответ был бы тем же. */
function limited(r: Runner, max: number, failed: (e: unknown) => void): Runner {
  let left = max;
  let over: RunnerError | null = null;
  return {
    ...r,
    async ask(a) {
      if (over) throw over;
      if (left === 0) throw new RunnerError('failed', 'Обещанные запросы закончились');
      left -= 1;
      try { return await r.ask(a); } catch (e) {
        if (isFinal(e)) over = e;
        if (!(e instanceof RunnerError && e.kind === 'format')) failed(e);
        throw e;
      }
    },
  };
}

/** Одна порция: первый запрос узнаёт важность, второй подтверждает понижение и новое «критично». Не подтвердить некому — находка ждёт следующего раза. */
async function askPortion(x: AskContext, list: readonly Suspect[]): Promise<Map<Flaw, Flaw>> {
  const out = new Map<Flaw, Flaw>();
  const doubt: { was: Flaw; next: Suspect }[] = [];
  for (const r of await askRanks(x, list, false) ?? []) {
    const { check, flaw: was } = list[r.n - 1]!;
    if (!r.grade?.story) continue;
    const { recheck: old, ...bare } = was;
    const next = again(was, graded({ ...bare, grade: r.grade, ...(r.grade.cost === 'loss' ? { loss: true } : {}) }), false);
    if (next.floor || (next.harm && !was.harm)) doubt.push({ was, next: { check, flaw: next } });
    else out.set(was, old?.harm === next.harm ? { ...next, recheck: old } : next);
  }
  const sure = doubt.length > 0 ? await settleRanks(x, doubt.map((d) => d.next), false) : null;
  if (sure) for (const { was, next } of doubt) out.set(was, sure.get(next.flaw) ?? next.flaw);
  return out;
}

/** Записать узнанное. Пока спрашивали, человек мог принять находку или ответить сам: берём ответы, какие есть сейчас. */
function write(h: Hero, checks: ReadonlyMap<string, Check>, known: ReadonlyMap<string, Flaw>, run: string): void {
  const answers = [...checks].flatMap(([id, check]) => {
    const a = ofProgram(h.answers[id]);
    const next = a && regraded(a, (f) => known.get(keyOf(id, f)), check);
    return next && next !== a ? [next] : [];
  });
  if (answers.length > 0) apply(h, answers, { note: NOTES.rank, title: '', scene: false, said: 'rank', run });
}

async function run(c: Ctx, h: Hero, list: readonly Suspect[], by: NonNullable<Running['view']['by']>, r: Running): Promise<void> {
  const started = Date.now();
  const spent = meter();
  const known = new Map<string, Flaw>();
  const gone = new Set<string>();
  let note: string | null = null;
  let m: Material | null = null;
  try {
    r.view.note = 'Готовлю снимок проекта';
    c.changed();
    await refreshCopies(c, h, r);
    // Расчёт и сеть не нужны: спрашиваем только о местах.
    m = await gather(c, h, { net: false, bare: true, signal: r.stop.signal });
    const here: { key: string; line: number | undefined; now: Suspect }[] = [];
    for (const { check, flaw } of list) {
      const lines = await m.reader.lines(flaw.file);
      const line = lines && stillThere(lines, flaw);
      if (line) here.push({ key: keyOf(check.id, flaw), line: flaw.line, now: { check, flaw: { ...flaw, line } } });
      else gone.add(keyOf(check.id, flaw));
    }
    r.view.note = null;
    r.view.done = 0;
    c.changed();
    const width = runnerOf(c, by.runner).atOnce ?? AT_ONCE;
    const runner = gated(limited(spent.of(runnerOf(c, by.runner)), asksFor(list.length), (e) => { note ??= message(e); }), width);
    const x: AskContext = { runner, by, material: m, signal: r.stop.signal };
    let ready = 0;
    await inPortions(r.stop.signal, here, async (part, signal) => {
      const got = await askPortion({ ...x, signal }, part.map((p) => p.now));
      // Строка в ответе остаётся той, что была: он дан по прежнему коду.
      for (const p of part) { const f = got.get(p.now.flaw); if (f) { const { line: _, ...rest } = f; known.set(p.key, { ...rest, ...(p.line === undefined ? {} : { line: p.line }) }); } }
      ready += part.length;
      r.view.done = ready / here.length;
      c.changed();
    });
    if (known.size < here.length) note ??= 'Модель ответила не обо всех находках';
  } catch (e) {
    note = message(e);
  } finally {
    await m?.dispose();
    // Остановили или сорвалось — узнанное остаётся.
    write(h, new Map(list.map((x) => [x.check.id, x.check])), known, r.view.id);
    c.ranks.set(h.id, { gone, note: r.stop.signal.aborted ? null : note });
    if (spent.any()) h.runs.push({ id: r.view.id, reason: 'rank', at: new Date(started).toISOString(), ms: Date.now() - started, by, stats: [], ...spent.total(), ...spent.kinds() });
    h.runs = recentRuns(h.runs);
    await c.save(h);
  }
}

import { STOPPED } from '../contract/api.ts';
import type { Check, Stat, Verdict } from '../core/types.ts';
import { AT_ONCE, RunnerError, type Runner } from '../runners/types.ts';
import { askChecks, type AskContext, type StatResult } from './assess.ts';

/** Проверка, где потом ищут исключения, — о многих местах сразу: ответить на неё дольше, чем на обычную. */
const heft = (k: Check): number => (k.hunt === undefined ? 1 : 2);
/** Больше в одном разговоре — и вся оценка ждёт его одного. */
const HEFT = 6;

/**
 * Разделить проверки характеристики на разговоры. Соседние держим вместе: они читают одни и те же файлы.
 * «Релиз» не делим: части разошлись бы в том, выходила ли версия.
 */
export function partsOf(checks: readonly Check[]): Check[][] {
  const all = checks.reduce((n, k) => n + heft(k), 0);
  const talks = checks.some((k) => k.stat === 'rel') ? 1 : Math.max(1, Math.ceil(all / HEFT));
  const parts: Check[][] = Array.from({ length: talks }, () => []);
  let sum = 0;
  for (const k of checks) {
    parts[Math.floor(((sum + heft(k) / 2) * parts.length) / all)]!.push(k);
    sum += heft(k);
  }
  return parts.filter((p) => p.length > 0);
}

/** Тот же исполнитель, но разговоров сразу не больше `width`: остальные ждут очереди, и время ожидания в срок вопроса не входит. */
export function gated(r: Runner, width: number): Runner {
  let free = width;
  const queue: (() => void)[] = [];
  return {
    ...r,
    async ask(a) {
      if (free > 0) free -= 1; else await new Promise<void>((go) => { queue.push(go); });
      try {
        if (a.signal?.aborted) throw new RunnerError('stopped', STOPPED);
        return await r.ask(a);
      } finally {
        const next = queue.shift();
        if (next) next(); else free += 1;
      }
    },
  };
}

/** Работы вместе. Без любой из них итога нет: не вышла одна — остальные останавливаем, чтобы не платить зря, и ждём, пока они уберутся. */
export async function together<T>(outer: AbortSignal, jobs: readonly ((signal: AbortSignal) => Promise<T>)[]): Promise<T[]> {
  const broken = new AbortController();
  const signal = AbortSignal.any([outer, broken.signal]);
  let failed: { why: unknown } | null = null;
  const got = await Promise.all(jobs.map((job) => job(signal).then((value) => ({ value }), (why: unknown) => { failed ??= { why }; broken.abort(); return null; })));
  if (failed) throw (failed as { why: unknown }).why;
  return got.flatMap((g) => (g ? [g.value] : []));
}

/** Одно «нет» важнее любого числа «почти» и «неизвестно». */
const BAD: Partial<Record<Verdict, number>> = { no: 1_000, almost: 1, unknown: 1 };
const badness = (r: StatResult): number => r.answers.reduce((n, a) => n + (BAD[a.verdict] ?? 0), 0);

/**
 * Ответы на проверки характеристики. Кто держит много разговоров сразу, отвечает частями; кто мало, частями только потратил бы больше: очередь от этого не короче.
 * Исключения потом ищут одним разговором на всю характеристику: на частях он не короче, а стоит вдвое дороже.
 */
export async function askParts(x: AskContext, stat: { id: Stat; name: string }, checks: readonly Check[]): Promise<StatResult> {
  const parts = (x.runner.atOnce ?? AT_ONCE) > AT_ONCE ? partsOf(checks) : [];
  if (parts.length < 2) return askChecks(x, stat, checks);
  // Разовый сбой части дешевле повторить, чем выбросить готовые соседние.
  const one = async (part: Check[], signal: AbortSignal): Promise<StatResult> => {
    try { return await askChecks({ ...x, signal }, stat, part); } catch (e) {
      if (signal.aborted || !(e instanceof RunnerError && e.kind === 'failed')) throw e;
      return askChecks({ ...x, signal }, stat, part);
    }
  };
  const done = await together(x.signal, parts.map((p) => (signal) => one(p, signal)));
  return {
    answers: done.flatMap((g) => g.answers),
    named: new Map(done.flatMap((g) => [...g.named])),
    // Фраза о характеристике одна, а важнее всего то, чего нет: берём её у худшей части.
    summary: [...done].sort((a, b) => badness(b) - badness(a)).find((g) => g.summary)?.summary ?? '',
    unreleased: done.find((g) => g.unreleased !== null)?.unreleased ?? null,
  };
}

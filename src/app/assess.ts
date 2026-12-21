import { randomBytes } from 'node:crypto';
import type { Effort } from '../contract/state.ts';
import { checkById } from '../core/checks.ts';
import { filesOf, needsSecondOpinion, ofProgram, settle } from '../core/change.ts';
import { judge, type Judged, type RawAnswer } from '../core/evidence.ts';
import { ANSWER_SCHEMA, FormError, readAnswers } from '../core/form.ts';
import type { Answer, Answers, Check, Judge, Stat } from '../core/types.ts';
import type { Fact } from '../facts/index.ts';
import { RunnerError, type Runner } from '../runners/types.ts';
import type { Material } from './material.ts';
import { assessPrompt, retryPrompt, SYSTEM } from './prompts.ts';

export const runId = (): string => randomBytes(6).toString('hex');

/** Сколько ждём одну характеристику: самая долгая в пробах шла 14 минут. */
const ASK_MS = 25 * 60_000;

export interface Spent { input: number; output: number; usd: number | null }
export const addSpent = (a: Spent, b: Spent): Spent => ({ input: a.input + b.input, output: a.output + b.output, usd: a.usd === null && b.usd === null ? null : (a.usd ?? 0) + (b.usd ?? 0) });

export interface AskContext {
  runner: Runner;
  by: Effort;
  material: Material;
  signal: AbortSignal;
  onStep?: (what: string) => void;
}

export interface StatResult { answers: Answer[]; summary: string; unreleased: boolean | null; spent: Spent }

const LIMITED = new Set(['limit', 'login', 'missing', 'old', 'setup', 'stopped']);
/** Дальше спрашивать бессмысленно: остальные характеристики ждут. */
export const isFinal = (e: unknown): e is RunnerError => e instanceof RunnerError && LIMITED.has(e.kind);

/** Один вопрос исполнителю с разбором и сверкой. Что не доказано, переспрашиваем один раз. */
export async function askChecks(c: AskContext, stat: Stat | null, checks: readonly Check[]): Promise<StatResult> {
  const { runner, by, material, signal } = c;
  const got = new Map<string, { raw: RawAnswer; judged: Judged }>();
  let spent: Spent = { input: 0, output: 0, usd: null };
  let model = by.model;
  let summary = '';
  let unreleased: boolean | null = null;
  let left = [...checks];
  let problems = new Map<string, string>();
  for (let attempt = 0; attempt < 2 && left.length > 0; attempt += 1) {
    const run = runId();
    const first = assessPrompt(material.prompt(run), stat, left);
    const prompt = attempt === 0 ? first : retryPrompt(first, left.map((x) => ({ id: x.id, problem: problems.get(x.id) ?? 'Ответа не было' })));
    let reply;
    try {
      reply = await runner.ask({ dir: material.dir, system: SYSTEM, prompt, schema: ANSWER_SCHEMA, model: by.model, effort: by.effort, timeoutMs: ASK_MS, signal, ...(c.onStep ? { onStep: c.onStep } : {}) });
    } catch (e) {
      // Ответ не по форме стоит одного повтора; остальное решает тот, кто спросил.
      if (e instanceof RunnerError && e.kind === 'format' && attempt === 0) { problems = new Map(left.map((x) => [x.id, 'Ответ был не по форме'])); continue; }
      // Сбой на повторе: принятое на первом круге оставляем, только если без ответа не осталось ни одной проверки.
      if (attempt > 0 && !isFinal(e) && left.every((x) => got.has(x.id))) break;
      throw e;
    }
    spent = addSpent(spent, reply.usage);
    model = reply.model;
    let form;
    try { form = readAnswers(reply.json, run, left); } catch (e) {
      if (!(e instanceof FormError)) throw e;
      problems = new Map(left.map((x) => [x.id, e.message]));
      continue;
    }
    if (form.summary) summary ||= form.summary;
    if (form.unreleased !== null) unreleased = form.unreleased;
    problems = new Map();
    for (const raw of form.answers) {
      const check = left.find((x) => x.id === raw.id)!;
      const judged = await judge(raw, check, material.reader, material.fresh);
      if (judged.problem) problems.set(raw.id, judged.problem);
      got.set(raw.id, { raw, judged });
    }
    left = left.filter((x) => problems.has(x.id) || !got.has(x.id));
  }
  if (got.size === 0 && checks.length > 0) throw new RunnerError('format', 'Исполнитель дважды ответил не по форме');
  const at = new Date().toISOString();
  const who: Judge = { by: 'model', runner: by.runner, model, effort: by.effort };
  const answers = checks.map((check): Answer => {
    const g = got.get(check.id);
    const base = { id: check.id, judge: who, at, checkVersion: check.version };
    if (!g) return { ...base, verdict: 'unknown', why: 'Исполнитель не дал ответа по форме', evidence: [] };
    const tail = g.raw.verdict === 'almost' && g.raw.exceptions.length ? ` Кроме: ${g.raw.exceptions.join('; ')}.` : '';
    if (g.judged.problem) return { ...base, verdict: 'unknown', why: `Доказательство не подтвердилось: ${g.judged.problem.toLowerCase()}. Исполнитель утверждал: ${g.raw.why}`, evidence: g.judged.evidence };
    return { ...base, verdict: g.judged.verdict, why: g.raw.why + tail + (g.judged.note ? ` ${g.judged.note}` : ''), evidence: g.judged.evidence };
  });
  return { answers, summary, unreleased, spent };
}

export function factAnswer(id: string, f: Fact): Answer {
  return { id, verdict: f.verdict, why: f.why, evidence: f.evidence, ...(f.gaps ? { gaps: f.gaps } : {}), judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: checkById(id)!.version };
}

/**
 * Новые ответы поверх прежних. Изменился ответ, а связанные файлы нет — просим второе мнение.
 * Оспоренный ответ сравниваем не с мнением пользователя, а с прежним ответом программы.
 */
export async function merge(before: Answers, next: readonly Answer[], changed: readonly string[] | null, second: (ids: string[]) => Promise<Answer[]>): Promise<Answer[]> {
  const doubt = next.filter((a) => a.judge.by === 'model' && needsSecondOpinion(ofProgram(before[a.id]), a.verdict, filesOf(a), changed));
  const opinions = new Map<string, Answer>();
  if (doubt.length > 0) for (const a of await second(doubt.map((d) => d.id))) opinions.set(a.id, a);
  return next.map((a) => (doubt.includes(a) ? settle(ofProgram(before[a.id])!, a, opinions.get(a.id)?.verdict ?? null) : a));
}

/** Выполнить по очереди, не больше `width` сразу. Окончательная ошибка останавливает очередь. */
export async function pool<T>(items: readonly T[], width: number, job: (item: T) => Promise<void>): Promise<{ left: T[]; error: RunnerError | null }> {
  const queue = [...items];
  const left: T[] = [];
  let error: RunnerError | null = null;
  const worker = async (): Promise<void> => {
    while (queue.length > 0 && !error) {
      const item = queue.shift()!;
      try { await job(item); } catch (e) {
        left.push(item);
        if (isFinal(e)) error ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  const order = new Map(items.map((x, i) => [x, i]));
  return { left: [...left, ...queue].sort((a, b) => order.get(a)! - order.get(b)!), error };
}

import { byRank } from '../core/cause.ts';
import { randomBytes } from 'node:crypto';
import type { Effort, KindSpent, RunRecord, StepMode } from '../contract/state.ts';
import { filesOf, needsSecondOpinion, ofProgram, settle } from '../core/change.ts';
import { isBlind } from '../core/held.ts';
import { judge, NO_FORM, UNPROVEN, withExceptions, type Judged, type RawAnswer } from '../core/evidence.ts';
import { ANSWER_SCHEMA, FormError, readAnswers } from '../core/form.ts';
import type { Answer, Answers, AskKind, Check, Flaw, Judge, Stat } from '../core/types.ts';
import type { Fact } from '../facts/index.ts';
import { tagged } from '../lang/index.ts';
import { addLooks, addUsage, NO_USAGE, RunnerError, type Ask, type Looks, type Opening, type Runner, type Usage } from '../runners/types.ts';
import type { Material } from './material.ts';
import { assessPrompt, retryPrompt, SYSTEM } from './prompts.ts';
import { W as CORE } from '../core/words/index.ts';
import { W } from './words/index.ts';

export const runId = (): string => randomBytes(6).toString('hex');

/** Сколько ждём одну характеристику: самая долгая в пробах шла 14 минут. */
export const ASK_MS = 25 * 60_000;

export interface Meter { /** Тот же исполнитель, но его расход считается. */ of(r: Runner): Runner; /** `model` — точное имя модели из ответа. */ total(): Usage & Pick<RunRecord, 'model'>; /** Он же по видам разговоров; ничего не потрачено — пусто. */ kinds(): Pick<RunRecord, 'kinds'>; }
/** Расход работы целиком: и того, что пропало из-за остановки или сбоя. */
export function meter(): Meter {
  let sum: Usage = NO_USAGE;
  let model: string | undefined;
  const kinds: Partial<Record<AskKind, KindSpent>> = {};
  const add = (kind: AskKind, u: Usage, ms: number, o?: Opening, l?: Looks): void => {
    sum = addUsage(sum, u);
    const was = kinds[kind];
    const { input, output, turns, cached } = addUsage({ ...NO_USAGE, ...was }, u);
    const head = was?.first;
    const seen = was?.looks;
    kinds[kind] = {
      asks: (was?.asks ?? 0) + 1, ms: (was?.ms ?? 0) + ms, longest: Math.max(was?.longest ?? 0, ms), input, output, turns, cached,
      ...(o || head ? {
        first: { asks: (head?.asks ?? 0) + (o ? 1 : 0), input: (head?.input ?? 0) + (o?.input ?? 0), cached: addUsage({ ...NO_USAGE, cached: head?.cached ?? null }, { ...NO_USAGE, cached: o?.cached ?? null }).cached },
        listed: (was?.listed ?? 0) + (o?.listed ? 1 : 0),
      } : {}),
      ...(l || seen ? { looks: addLooks(seen ?? {}, l ?? {}) } : {}),
    };
  };
  return {
    of: (r) => ({
      ...r,
      async ask(a) {
        const started = Date.now();
        try {
          const reply = await r.ask(a);
          model = reply.model || model;
          add(a.kind ?? 'answer', reply.usage, reply.ms, reply.opening, reply.looks);
          if (reply.fix) add('fix', reply.fix.usage, reply.fix.ms, undefined, reply.fix.looks);
          return reply;
        } catch (e) {
          if (e instanceof RunnerError) model = e.model ?? model;
          if (e instanceof RunnerError && e.usage) add(a.kind ?? 'answer', e.usage, Date.now() - started - (e.fix?.ms ?? 0), e.opening, e.looks);
          if (e instanceof RunnerError && e.fix) add('fix', e.fix.usage, e.fix.ms, undefined, e.fix.looks);
          throw e;
        }
      },
    }),
    total: () => ({ ...sum, ...(model ? { model: model.slice(0, 200) } : {}) }),
    kinds: () => (Object.keys(kinds).length > 0 ? { kinds } : {}),
  };
}

export interface AskContext {
  runner: Runner;
  by: Effort;
  material: Material;
  signal: AbortSignal;
  onStep?: Ask['onStep'];
  /** Начался другой проход. Обращением к проекту не считается. */
  onMode?: (mode: StepMode) => void;
  /** Места, которые принял человек и которые ещё на месте: по ним не судим. */
  agreed?: (check: string) => readonly Flaw[];
}

export interface StatResult { answers: Answer[]; /** Исключения, названные в принятых ответах. */ named: Map<string, string[]>; summary: string; unreleased: boolean | null }

const LIMITED = new Set(['limit', 'login', 'missing', 'old', 'setup', 'stopped']);
/** Дальше спрашивать бессмысленно: остальные характеристики ждут. */
export const isFinal = (e: unknown): e is RunnerError => e instanceof RunnerError && LIMITED.has(e.kind);

/** Один вопрос исполнителю с разбором и сверкой. Что не доказано, переспрашиваем один раз. */
export async function askChecks(c: AskContext, stat: { id: Stat; name: string } | null, checks: readonly Check[], kind: 'answer' | 'second' = 'answer'): Promise<StatResult> {
  const { runner, by, material, signal } = c;
  const got = new Map<string, { raw: RawAnswer; judged: Judged }>();
  let model = by.model;
  let summary = '';
  let unreleased: boolean | null = null;
  let left = [...checks];
  let problems = new Map<string, string>();
  for (let attempt = 0; attempt < 2 && left.length > 0; attempt += 1) {
    const run = runId();
    const first = assessPrompt(material.prompt(run), stat, left, c.agreed);
    const prompt = attempt === 0 ? first : retryPrompt(first, left.map((x) => ({ id: x.id, problem: problems.get(x.id) ?? 'Ответа не было' })));
    let reply;
    try {
      reply = await runner.ask({ kind: attempt === 0 ? kind : 'retry', dir: material.dir, system: SYSTEM, prompt, schema: ANSWER_SCHEMA, model: by.model, effort: by.effort, timeoutMs: ASK_MS, signal, ...(c.onStep ? { onStep: c.onStep } : {}) });
    } catch (e) {
      // Ответ не по форме стоит одного повтора; остальное решает тот, кто спросил.
      if (e instanceof RunnerError && e.kind === 'format' && attempt === 0) { problems = new Map(left.map((x) => [x.id, 'Ответ был не по форме'])); continue; }
      // Сбой на повторе: принятое на первом круге оставляем, только если без ответа не осталось ни одной проверки.
      if (attempt > 0 && !isFinal(e) && left.every((x) => got.has(x.id))) break;
      throw e;
    }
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
      const judged = await judge(raw, check, material.reader, material.fresh, material.chats, kind === 'answer');
      if (judged.problem) problems.set(raw.id, judged.problem);
      got.set(raw.id, { raw, judged });
    }
    left = left.filter((x) => problems.has(x.id) || !got.has(x.id));
  }
  if (got.size === 0 && checks.length > 0) throw new RunnerError('format', W.assess.twice);
  const at = new Date().toISOString();
  const who: Judge = { by: 'model', runner: by.runner, model, effort: by.effort, ...(model === by.model ? {} : { asked: by.model }) };
  const answers = checks.map((check): Answer => {
    const g = got.get(check.id);
    const base = { id: check.id, judge: who, at, checkVersion: check.version, ...tagged() };
    if (!g) return { ...base, verdict: 'unknown', why: NO_FORM, evidence: [] };
    const why = g.raw.verdict === 'almost' && g.raw.exceptions.length ? withExceptions(g.raw.why, g.raw.exceptions) : g.raw.why;
    if (g.judged.problem) return { ...base, verdict: 'unknown', why: CORE.judge.claimed(UNPROVEN, g.judged.said ?? g.judged.problem, g.raw.why), evidence: g.judged.evidence };
    return { ...base, verdict: g.judged.verdict, why: why + (g.judged.note ? ` ${g.judged.note}` : ''), evidence: g.judged.evidence };
  });
  return { answers, named: new Map([...got].map(([id, g]) => [id, g.raw.exceptions])), summary, unreleased };
}

export function factAnswer({ id, version }: Check, f: Fact): Answer {
  return { id, verdict: f.verdict, why: f.why, evidence: f.evidence, ...(f.gaps ? { gaps: f.gaps } : {}), judge: { by: 'program' }, at: new Date().toISOString(), checkVersion: version, ...tagged() };
}

/**
 * Новые ответы поверх прежних. Изменился ответ, а связанные файлы нет — просим второе мнение.
 * Найденное исключение спору не подлежит: второе мнение исключений не ищет и вернуло бы прежнее «да». С непросмотренными местами так же.
 * Сдвиг из-за подтверждённой важности — тоже: место то же, а решение уже проверено.
 * Оспоренный ответ сравниваем не с мнением пользователя, а с прежним ответом программы.
 */
export async function merge(before: Answers, next: readonly Answer[], changed: (id: string) => readonly string[] | null, second: (ids: string[]) => Promise<Answer[]>): Promise<Answer[]> {
  // Без чатов второе мнение «да» не вернёт. Но известную ошибку «неизвестно» само не снимает.
  const open = (id: string): boolean => ['no', 'almost'].includes(ofProgram(before[id])?.verdict ?? 'unknown');
  const doubt = next.filter((a) => a.judge.by === 'model' && a.probe?.outcome !== 'found' && !a.probe?.map?.left && !(isBlind(a) && !open(a.id)) && !byRank(ofProgram(before[a.id]), a) && needsSecondOpinion(ofProgram(before[a.id]), a.verdict, filesOf(a), changed(a.id)));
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

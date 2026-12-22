import { FormError, readProbes, REFUTE_SCHEMA } from '../core/form.ts';
import { combine, huntable, weigh, type Weighed } from '../core/refute.ts';
import type { Answer, Check, Flaw } from '../core/types.ts';
import { RunnerError } from '../runners/types.ts';
import { ASK_MS, isFinal, runId, type AskContext } from './assess.ts';
import { refuteAgain, refuteFix, refutePrompt, refuteSystemOf } from './prompts.ts';

export interface RefuteOptions {
  /** Проверки, на которые отвечали, с условиями этого типа продукта. */
  checks: ReadonlyMap<string, Check>;
  /** Исключения, которые назвал первый ответ. */
  named: ReadonlyMap<string, readonly string[]>;
  /** Исключения, найденные в прошлый раз. */
  prior(id: string): readonly Flaw[];
  /** Проверяем сделанное задание: без поиска его не засчитать, поэтому сбой прерывает проверку. */
  must: boolean;
}

/** Новый запуск пробует опровергнуть «да» и «почти». Остальные ответы возвращаются как есть. */
export async function refute(c: AskContext, answers: readonly Answer[], o: RefuteOptions): Promise<Answer[]> {
  const { runner, by, material, signal } = c;
  const done = new Map<string, Weighed>();
  let left = answers.filter((a) => huntable(a, o.checks.get(a.id)!));
  const weighOne = (a: Answer, raw: Parameters<typeof weigh>[3], failure = ''): Promise<Weighed> => weigh(a, o.named.get(a.id)?.length ?? 0, o.prior(a.id), raw, o.checks.get(a.id)!, material.reader, failure);
  const open = (): Answer[] => left.filter((a) => done.get(a.id)?.problem);
  /** Сверить ответ на оставшиеся проверки. Второй круг дополняет первый и принятого не трогает. */
  const take = async (json: unknown, run: string): Promise<void> => {
    const got = new Map(readProbes(json, run, left.map((a) => a.id)).map((p) => [p.id, p]));
    for (const a of left) {
      const raw = got.get(a.id);
      const before = done.get(a.id);
      // Повтор без ответа первого круга не отменяет.
      if (!raw && before) { done.set(a.id, { ...before, problem: undefined }); continue; }
      const w = await weighOne(a, raw && before?.raw ? combine(before.raw, raw) : raw ?? null, 'модель не ответила на этот вопрос');
      done.set(a.id, raw ? w : { ...w, problem: 'Ответа не было' });
    }
  };
  for (let attempt = 0; attempt < 2 && left.length > 0; attempt += 1) {
    const run = runId();
    /** Сверили, пока разговор открыт: второй круг идёт в нём же, и нового разговора после него нет. */
    let inside = false;
    const review = async (json: unknown): Promise<string | null> => {
      inside = true;
      try { await take(json, run); } catch (e) {
        if (!(e instanceof FormError)) throw e;
        return refuteAgain(run, e.message);
      }
      left = open();
      return left.length > 0 ? refuteFix(run, left.map((a) => ({ id: a.id, problem: done.get(a.id)!.problem! }))) : null;
    };
    c.onMode?.('hunt');
    let failure = 'ответ был не по форме';
    try {
      const reply = await runner.ask({
        kind: attempt === 0 ? 'hunt' : 'hunt-retry',
        dir: material.dir, system: refuteSystemOf(material.prompt(run)), schema: REFUTE_SCHEMA, model: by.model, effort: by.effort, timeoutMs: ASK_MS, signal,
        prompt: refutePrompt(material.prompt(run), left.map((a) => ({ check: o.checks.get(a.id)!, answer: a, named: [...(o.named.get(a.id) ?? []), ...(done.get(a.id)?.raw?.flaws ?? []).map((f) => `${f.what} (${f.file}:${f.line})`)], prior: o.prior(a.id), problem: done.get(a.id)?.problem ?? null }))),
        ...(c.onStep ? { onStep: c.onStep } : {}), review,
      });
      // Уже сверенный и принятый целиком ответ второй раз ничего не меняет: `left` пуст.
      await take(reply.json, run);
    } catch (e) {
      if (signal.aborted) throw e;
      const form = e instanceof FormError || (e instanceof RunnerError && e.kind === 'format');
      if (!form && o.must) throw e;
      failure = form ? failure : e instanceof Error ? e.message.replace(/\.$/, '') : 'сбой';
      for (const a of left) if (!done.has(a.id)) done.set(a.id, { ...await weighOne(a, null, failure), problem: 'Ответ был не по форме' });
      if (!form || isFinal(e)) break;
    }
    if (inside) break;
    left = open();
  }
  const missed = o.must ? [...done.values()].find((w) => !w.searched) : undefined;
  if (missed) throw new RunnerError('failed', `Поискать исключения не вышло: ${missed.answer.probe?.note ?? 'модель не ответила'}. Проверьте ещё раз`);
  // «Нет» и «неизвестно» не опровергаем, но прежнюю находку помним: следующее «да» спросит о ней.
  return answers.map((a) => done.get(a.id)?.answer ?? (o.prior(a.id).length > 0 ? { ...a, known: [...o.prior(a.id)] } : a));
}

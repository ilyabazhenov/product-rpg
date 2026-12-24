import { isBlind } from '../core/held.ts';
import { covered, joined } from '../core/cover.ts';
import { FormError, MAP_SCHEMA, readProbes, REFUTE_SCHEMA } from '../core/form.ts';
import { combine, huntable, rowsOf, weigh, type RawProbe, type Weighed } from '../core/refute.ts';
import type { Answer, Check, Flaw } from '../core/types.ts';
import type { Danger } from '../facts/danger.ts';
import { tidy } from '../facts/locks/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { RunnerError } from '../runners/types.ts';
import { ASK_MS, isFinal, runId, type AskContext } from './assess.ts';
import { together } from './parts.ts';
import { refuteAgain, refuteFix, refutePrompt, refuteSystemOf, type Numbered } from './prompts.ts';

export interface RefuteOptions {
  /** Проверки, на которые отвечали, с условиями этого типа продукта. */
  checks: ReadonlyMap<string, Check>;
  /** Исключения, которые назвал первый ответ. */
  named: ReadonlyMap<string, readonly string[]>;
  /** Исключения, найденные в прошлый раз. */
  prior(id: string): readonly Flaw[];
  /** Файлы, на которых стоит прежняя находка, не менялись: решённая важность держится. */
  steady?(id: string, f: Flaw): boolean;
  /** Проверяем сделанное задание: без поиска его не засчитать, поэтому сбой прерывает проверку. */
  must: boolean;
  /** Сколько первых прежних находок названо в задании: о каждой модель должна сказать прямо. И «нет» при таких местах проверяем: по одному слову не видно, сделана ли работа. */
  goals?: ReadonlyMap<string, number>;
  /** Сюда пишем номера мест задания, которые исправлены. Проверки здесь нет — о местах не спрашивали. */
  closed?: Map<string, readonly number[]>;
  /** Опасные места, которые нашла программа: о каждом модель должна ответить. Нет — поиск идёт без списка. */
  map?: () => Promise<Danger[]>;
}

/** Проверка, для которой программа находит места сама: чужое не должно стать командой, запросом, разметкой или путём. */
export const MAPPED = 'Б4';
/** Столько мест модель просматривает за один разговор, и столько разговоров бывает. Дальше места остаются без ответа. */
export const PORTION = 40;
export const PORTIONS = 6;

type Hunt = Pick<RefuteOptions, 'checks' | 'named' | 'prior' | 'steady' | 'must' | 'goals'>;
const about = (c: AskContext, o: Hunt, id: string): Parameters<typeof weigh>[8] => ({ still: c.agreed?.(id) ?? [], hide: hideSecrets, steady: (f) => o.steady?.(id, f) ?? false });

/** Поиск исключений одним разговором, с повтором. `map` — порция мест: ответ нужен о каждом. */
async function hunt(c: AskContext, answers: readonly Answer[], o: Hunt, map: readonly Numbered[] | null = null): Promise<Map<string, Weighed>> {
  const { runner, by, material, signal } = c;
  const done = new Map<string, Weighed>();
  let left = [...answers];
  const unseen = (id: string): Numbered[] => { const seen = new Set(done.get(id)?.raw?.seen); return (map ?? []).filter((p) => !seen.has(p.n)); };
  const weighOne = (a: Answer, raw: RawProbe | null, failure = ''): Promise<Weighed> => weigh(a, o.named.get(a.id)?.length ?? 0, o.prior(a.id), raw, o.checks.get(a.id)!, material.reader, failure, o.goals?.get(a.id), about(c, o, a.id));
  const open = (): Answer[] => left.filter((a) => done.get(a.id)?.problem);
  /** Чужие номера не считаем. Просмотренное место программа вписывает сама: второй раз называть его модель не просим. */
  const marked = (raw: RawProbe): RawProbe => {
    if (!map) return raw;
    const seen = map.filter((p) => raw.seen?.includes(p.n));
    return { ...raw, seen: seen.map((p) => p.n), places: [...raw.places, ...seen.map((p) => ({ file: p.file, what: p.kind }))] };
  };
  /** Сверить ответ на оставшиеся проверки. Второй круг дополняет первый и принятого не трогает. */
  const take = async (json: unknown, run: string): Promise<void> => {
    const got = new Map(readProbes(json, run, left.map((a) => a.id)).map((p) => [p.id, marked(p)]));
    for (const a of left) {
      const raw = got.get(a.id);
      const before = done.get(a.id);
      // Повтор без ответа первого круга не отменяет.
      if (!raw && before) { done.set(a.id, { ...before, problem: undefined }); continue; }
      const w = await weighOne(a, raw && before?.raw ? combine(before.raw, raw) : raw ?? null, 'модель не ответила на этот вопрос');
      done.set(a.id, raw ? w : { ...w, problem: 'Ответа не было' });
      const missed = raw ? unseen(a.id) : [];
      if (missed.length > 0) done.set(a.id, { ...w, problem: `${w.problem ? `${w.problem}. ` : ''}Нет ответа о местах ${missed.map((p) => `№${p.n}`).join(', ')}: открой их и верни номера в seen, а нарушения — во flaws` });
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
        dir: material.dir, system: refuteSystemOf(material.prompt(run)), schema: map ? MAP_SCHEMA : REFUTE_SCHEMA, model: by.model, effort: by.effort, timeoutMs: ASK_MS, signal,
        prompt: refutePrompt(material.prompt(run), left.map((a) => ({ check: o.checks.get(a.id)!, answer: a, named: o.named.get(a.id) ?? [], heard: (done.get(a.id)?.raw?.flaws ?? []).map((f) => `${f.what} (${f.file}:${f.line})`), prior: o.prior(a.id), agreed: c.agreed?.(a.id) ?? [], goals: o.goals?.get(a.id) ?? 0, problem: done.get(a.id)?.problem ?? null })), map && unseen(left[0]!.id)),
        ...(c.onStep ? { onStep: c.onStep } : {}), review,
      });
      // Уже сверенный и принятый целиком ответ второй раз ничего не меняет: `left` пуст.
      await take(reply.json, run);
    } catch (e) {
      if (signal.aborted) throw e;
      const form = e instanceof FormError || (e instanceof RunnerError && e.kind === 'format');
      // С картой «не спросили» значит «неизвестно». Кончился лимит — не повод менять ответ: характеристика ждёт «Продолжить».
      if (!form && (o.must || (map && isFinal(e)))) throw e;
      failure = form ? failure : e instanceof Error ? e.message.replace(/\.$/, '') : 'сбой';
      for (const a of left) if (!done.has(a.id)) done.set(a.id, { ...await weighOne(a, null, failure), problem: 'Ответ был не по форме' });
      if (!form || isFinal(e)) break;
    }
    if (inside) break;
    left = open();
  }
  return done;
}

/** Всё опасное в этом месте человек уже принял. */
const covers = (f: Flaw, p: Danger): boolean => f.file === p.file && p.total === p.rows.length && p.rows.every((r) => r.line >= f.line! && r.line < f.line! + rowsOf(f.quote).length);

/** Имя файла чужое: перенос строки в нём выглядел бы отдельным абзацем в тексте для агента. */
const placeText = (p: Danger): string => tidy(`${p.file}: ${p.kind}`, 1_000);

/** Порции одного списка — один ответ. Находки сверяем вместе: предел исключений и прежние находки у проверки общие. */
async function gathered(c: AskContext, a: Answer, o: Hunt, map: readonly Numbered[], parts: readonly Weighed[]): Promise<Weighed> {
  // О прежних находках спрашивали только первую порцию: номера исправлений в остальных ничего не значат.
  const raw = joined(parts.map((w, i) => (w.raw && i > 0 ? { ...w.raw, fixed: [] } : w.raw)));
  // Непринятые находки в общий ответ не попали: почему поиск не вышел, знает сама порция.
  const note = parts.find((p) => p.answer.probe?.note)?.answer.probe?.note;
  const w = raw ? await weigh(a, o.named.get(a.id)?.length ?? 0, o.prior(a.id), raw, o.checks.get(a.id)!, c.material.reader, '', o.goals?.get(a.id), { ...about(c, o, a.id), ...(note ? { gap: note } : {}) }) : parts[0]!;
  const seen = new Set(raw?.seen);
  const answer = w.answer.probe?.outcome === 'skipped' && note ? { ...w.answer, probe: { ...w.answer.probe, note } } : w.answer;
  // Подтверждённая опасная дыра решает и без остальных порций. У задания — только на его местах: непросмотренное могла сломать правка.
  const places = o.prior(a.id).slice(0, o.goals?.get(a.id) ?? 0);
  return { ...w, searched: parts.every((p) => p.searched) || (w.raw?.flaws.some((f) => f.harm && (places.length === 0 || places.some((p) => p.file === f.file))) ?? false), answer: covered(answer, map.length, map.filter((p) => !seen.has(p.n)).map(placeText)) };
}

/** Новый запуск пробует опровергнуть «да» и «почти». Остальные ответы возвращаются как есть. */
export async function refute(c: AskContext, answers: readonly Answer[], o: RefuteOptions): Promise<Answer[]> {
  const suspects = answers.filter((a) => huntable(a, o.checks.get(a.id)!) || ((a.verdict === 'no' || isBlind(a)) && a.judge.by === 'model' && o.checks.get(a.id)!.hunt !== undefined && (o.goals?.get(a.id) ?? 0) > 0));
  const wanted = o.map && suspects.find((a) => a.id === MAPPED);
  const map = wanted ? (await o.map!()).filter((p) => !c.agreed?.(wanted.id).some((f) => covers(f, p))).map((p, i): Numbered => ({ ...p, n: i + 1 })) : [];
  const solo = map.length > 0 ? wanted : undefined;
  const portions = Array.from({ length: Math.min(PORTIONS, Math.ceil(map.length / PORTION)) }, (_, i) => map.slice(i * PORTION, (i + 1) * PORTION));
  // Названное и найденное раньше перепроверяет одна порция: остальным хватает своих мест.
  const quiet: Hunt = { ...o, named: new Map(), goals: new Map(), prior: () => [] };
  const [rest, ...parts] = await together(c.signal, [
    (signal) => hunt({ ...c, signal }, suspects.filter((a) => a !== solo), o),
    ...portions.map((p, i) => (signal: AbortSignal) => hunt({ ...c, signal }, [solo!], i === 0 ? o : quiet, p)),
  ]);
  const done = new Map(rest);
  if (solo) done.set(solo.id, await gathered(c, solo, o, map, parts.map((p) => p.get(solo.id)!)));
  const missed = o.must ? [...done.values()].find((w) => !w.searched) : undefined;
  if (missed) throw new RunnerError('failed', `Поискать исключения не вышло: ${missed.answer.probe?.note ?? 'модель не ответила'}. Проверьте ещё раз`);
  if ([...done.values()].some((w) => w.mute?.length)) throw new RunnerError('format', 'Модель не сказала, исправлены ли места из задания. Проверьте ещё раз');
  for (const [id, w] of done) if (w.closed) o.closed?.set(id, w.closed);
  // «Нет» и «неизвестно» не опровергаем, но прежнюю находку помним: следующее «да» спросит о ней.
  return answers.map((a) => done.get(a.id)?.answer ?? (o.prior(a.id).length > 0 ? { ...a, known: [...o.prior(a.id)] } : a));
}

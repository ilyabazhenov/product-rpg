import { needRules, rules, realRules, safeSettings, short } from './agents.ts';
import { copies, fixesWithTests, giants, readCode, spread } from './code.ts';
import { abandoned, behind, freshness, hasAny, pinned, readDeps, updated } from './deps.ts';
import { graph, noLoops } from './links.ts';
import { MODEL_CHECKS, modelUse, noModel } from './models.ts';
import { readPackages } from './packages.ts';
import { platformSupported } from './platforms.ts';
import { homePaths } from './portable.ts';
import { secrets } from './secrets.ts';
import type { Fact, FactInput } from './types.ts';
import { vulnerable } from './vulns.ts';

export { NO_RULES } from './agents.ts';
export { MODEL_CHECKS } from './models.ts';
export type { Fact, FactInput, Net } from './types.ts';

/** Проверки, на которые отвечает расчёт. */
/** Проверки о библиотеках: программа отвечает на них по спискам и блокировкам, исполнитель не нужен. */
export const LIBRARY_CHECKS = ['Б2', 'Т1', 'Т2', 'Т3', 'Т4', 'Т8'] as const;
export const COMPUTED = ['Б1', 'Б2', 'А3', 'А5', 'А6', 'А9', 'Т1', 'Т2', 'Т3', 'Т4', 'Т8', 'К7', 'Г1', 'Г4', 'Г5', 'Г2', 'Г3', 'Г9', 'П5', ...MODEL_CHECKS] as const;
/** Проверки исполнителя, на которые без файла правил отвечает расчёт: «нет». */
export const NEED_RULES: readonly string[] = ['Г1', 'Г4', 'Г5'];
export type Computed = (typeof COMPUTED)[number];

/** Считает только нужное: читать всю историю ради одной проверки правил незачем. */
export async function compute(ids: readonly string[], x: FactInput): Promise<Map<string, Fact | null>> {
  const want = new Set(ids);
  const once = <T>(f: () => Promise<T>): (() => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= f()); };
  const code = once(() => readCode(x));
  const deps = once(() => readDeps(x));
  const more = once(async () => readPackages(x, hasAny(await deps())));
  const fresh = once(async () => freshness(x, await deps()));
  const rule = once(() => rules(x));
  const model = once(async () => noModel(await modelUse(x)));
  const all: Record<Computed, () => Promise<Fact | null>> = {
    Б1: () => secrets(x),
    Б2: async () => vulnerable(x, await deps(), await more()),
    А3: async () => noLoops(await graph(x, await code())),
    А5: async () => giants(await code()),
    А6: async () => copies(await code()),
    А9: () => spread(x),
    Т1: async () => platformSupported(x, await deps(), await more()),
    Т2: async () => behind(await deps(), await fresh(), await more()),
    Т3: async () => abandoned(x, await deps(), await fresh(), await more()),
    Т4: async () => pinned(await deps(), await more()),
    Т8: async () => updated(x, await deps(), await more()),
    К7: () => fixesWithTests(x),
    Г1: async () => needRules(x, await rule()),
    Г4: async () => needRules(x, await rule()),
    Г5: async () => needRules(x, await rule()),
    Г2: async () => realRules(x, await rule()),
    Г3: async () => short(x, await rule()),
    Г9: () => safeSettings(x),
    П5: () => homePaths(x),
    ...(Object.fromEntries(MODEL_CHECKS.map((id) => [id, model])) as Record<(typeof MODEL_CHECKS)[number], typeof model>),
  };
  const out = new Map<string, Fact | null>();
  await Promise.all(COMPUTED.filter((id) => want.has(id)).map(async (id) => {
    // Не вышло поискать модель — это не «неизвестно»: пусть посмотрит исполнитель.
    try { out.set(id, await all[id]()); } catch (e) { out.set(id, (MODEL_CHECKS as readonly string[]).includes(id) ? null : { verdict: 'unknown', why: `Не удалось посчитать: ${e instanceof Error ? e.message : 'ошибка'}`, evidence: [] }); }
  }));
  return out;
}

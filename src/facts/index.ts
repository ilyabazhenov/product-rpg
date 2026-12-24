import { goodRules, needRules, rules, safeSettings } from './agents.ts';
import { fixesWithTests } from './code.ts';
import { behind, freshness, hasAny, pinned, readDeps } from './deps.ts';
import { oneLook } from './look.ts';
import { MODEL_CHECKS, modelUse, noModel } from './models.ts';
import { readPackages } from './packages.ts';
import { deadLinks, LEAK_CHECKS, leaks, LINK_CHECKS } from './papers.ts';
import { platformSupported } from './platforms.ts';
import { homePaths } from './portable.ts';
import { keysInBuild, withBuild } from './shipped.ts';
export { UNREAD } from './shipped.ts';
import { secrets } from './secrets.ts';
import type { Fact, FactInput } from './types.ts';
import { vulnerable } from './vulns.ts';

export { NO_RULES } from './agents.ts';
export { NO_LOOK } from './look.ts';
export { MODEL_CHECKS } from './models.ts';
export { LEAK_CHECKS, LINK_CHECKS } from './papers.ts';
export type { Fact, FactInput, Net } from './types.ts';

/** Проверки о библиотеках: программа отвечает на них по спискам и блокировкам, исполнитель не нужен. */
export const LIBRARY_CHECKS = ['Б2', 'Т1', 'Т2', 'Т4'] as const;
/** Ответы, которые программа обновит сама, когда сменятся их условия. */
export const OFFLINE = ['Б1', 'Г1', 'И11'] as const;
export const RECOUNTED = [...LIBRARY_CHECKS, ...OFFLINE, ...LINK_CHECKS] as const;
/** Проверки, на которые отвечает расчёт. */
export const COMPUTED = ['Б1', 'Б2', 'Т1', 'Т2', 'Т4', 'К7', 'Г1', 'Г4', 'Г9', 'П5', 'И11', ...MODEL_CHECKS, ...LEAK_CHECKS, ...LINK_CHECKS] as const;
/** Проверки исполнителя, на которые без файла правил отвечает расчёт: «нет». */
export const NEED_RULES: readonly string[] = ['Г4'];
/** Оформление: веб-стили считает программа, остальные экраны читает исполнитель. */
export const LOOK = 'И11';
export type Computed = (typeof COMPUTED)[number];

/** Считает только нужное: читать всю историю ради одной проверки правил незачем. */
export async function compute(ids: readonly string[], x: FactInput): Promise<Map<string, Fact | null>> {
  const want = new Set(ids);
  const once = <T>(f: () => Promise<T>): (() => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= f()); };
  const deps = once(() => readDeps(x));
  const more = once(async () => readPackages(x, hasAny(await deps())));
  const fresh = once(async () => freshness(x, await deps()));
  const rule = once(() => rules(x));
  const model = once(async () => noModel(await modelUse(x)));
  const all: Record<Computed, () => Promise<Fact | null>> = {
    Б1: async () => withBuild(await secrets(x), await keysInBuild(x)),
    Б2: async () => vulnerable(x, await deps(), await more()),
    Т1: async () => platformSupported(x, await deps(), await more()),
    Т2: async () => behind(await deps(), await fresh(), await more()),
    Т4: async () => pinned(await deps(), await more()),
    К7: () => fixesWithTests(x),
    Г1: async () => goodRules(x, await rule()),
    Г4: async () => needRules(x, await rule()),
    Г9: () => safeSettings(x),
    П5: () => homePaths(x),
    И11: () => oneLook(x),
    Б60: () => leaks(x), Б70: () => leaks(x), П61: () => deadLinks(x), П70: () => deadLinks(x),
    ...(Object.fromEntries(MODEL_CHECKS.map((id) => [id, model])) as Record<(typeof MODEL_CHECKS)[number], typeof model>),
  };
  const out = new Map<string, Fact | null>();
  await Promise.all(COMPUTED.filter((id) => want.has(id)).map(async (id) => {
    // Не вышло поискать модель — это не «неизвестно»: пусть посмотрит исполнитель.
    try { out.set(id, await all[id]()); } catch (e) { x.signal?.throwIfAborted(); out.set(id, (MODEL_CHECKS as readonly string[]).includes(id) ? null : { verdict: 'unknown', why: `Не удалось посчитать: ${e instanceof Error ? e.message : 'ошибка'}`, evidence: [] }); }
  }));
  return out;
}

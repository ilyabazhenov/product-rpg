import { rules, realRules, safeSettings, short } from './agents.ts';
import { copies, fixesWithTests, giants, readCode, spread } from './code.ts';
import { abandoned, behind, freshness, hasAny, pinned, readDeps, updated } from './deps.ts';
import { readPackages } from './packages.ts';
import { platformSupported } from './platforms.ts';
import { homePaths } from './portable.ts';
import { secrets } from './secrets.ts';
import type { Fact, FactInput } from './types.ts';
import { vulnerable } from './vulns.ts';

export type { Fact, FactInput, Net } from './types.ts';

/** Проверки, на которые отвечает расчёт. */
export const COMPUTED = ['Б1', 'Б2', 'А5', 'А6', 'А9', 'Т1', 'Т2', 'Т3', 'Т4', 'Т8', 'К7', 'Г2', 'Г3', 'Г9', 'П5'] as const;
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
  const all: Record<Computed, () => Promise<Fact | null>> = {
    Б1: () => secrets(x),
    Б2: async () => vulnerable(x, await deps(), await more()),
    А5: async () => giants(await code()),
    А6: async () => copies(await code()),
    А9: () => spread(x),
    Т1: async () => platformSupported(x, await deps(), await more()),
    Т2: async () => behind(await deps(), await fresh(), await more()),
    Т3: async () => abandoned(x, await deps(), await fresh(), await more()),
    Т4: async () => pinned(await deps(), await more()),
    Т8: async () => updated(x, await deps(), await more()),
    К7: () => fixesWithTests(x),
    Г2: async () => realRules(x, await rule()),
    Г3: async () => short(await rule()),
    Г9: () => safeSettings(x),
    П5: () => homePaths(x),
  };
  const out = new Map<string, Fact | null>();
  await Promise.all(COMPUTED.filter((id) => want.has(id)).map(async (id) => {
    try { out.set(id, await all[id]()); } catch (e) { out.set(id, { verdict: 'unknown', why: `Не удалось посчитать: ${e instanceof Error ? e.message : 'ошибка'}`, evidence: [] }); }
  }));
  return out;
}

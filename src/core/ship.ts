import type { Kit } from './checks.ts';
import { forRelease, type HeldFrom } from './held.ts';
import { gate } from './levels.ts';
import { isWound, rankOf, remembered } from './rank.ts';
import type { Answer, Check, Flaw } from './types.ts';

/** Место, которое держит выпуск. Мест у ранения не назвали — `flaw` пуст. */
export interface Spot { check: Check; flaw: Flaw | null }
/**
 * Что делать дальше. `fix` — исправить ранения и подтверждённое критичное; `recheck` — критичное есть, но отдельный запуск его ещё не подтвердил;
 * `ask` — чинить нечего, но эти обязательные проверки без ответа; `ship` — выпускать, `polish` — обязательные, которые можно улучшить потом.
 */
export type Ship = { say: 'fix'; spots: Spot[] } | { say: 'recheck'; spots: Spot[] } | { say: 'ask'; checks: Check[] } | { say: 'ship'; polish: Check[] };

/** Что у ответа держит выпуск. Под «да» человека лежат места, которые он не признал. */
function blocking(check: Check, a: Answer | undefined): { sure: Spot[]; unsure: Spot[] } {
  const none = { sure: [], unsure: [] };
  if (!a || a.verdict === 'yes' || a.verdict === 'na') return none;
  const flaws = [...(a.probe?.flaws ?? []), ...remembered(a)];
  const spots = flaws.filter((f) => rankOf(f) === 'critical').map((flaw): Spot => ({ check, flaw }));
  if (spots.length > 0) return { sure: spots.filter((s) => s.flaw!.recheck), unsure: spots.filter((s) => !s.flaw!.recheck) };
  if (!isWound(check, a)) return none;
  // Ранение без критичного: мест не назвали, сохранили не все или важность их не узнали. В последнем случае решит вопрос о важности.
  return flaws.length === 0 || a.probe?.cut !== undefined ? { sure: [{ check, flaw: null }], unsure: [] } : { sure: [], unsure: flaws.map((flaw) => ({ check, flaw })) };
}

/**
 * Пора ли выпускать: единственное место, где это решается, его слушают обе вкладки. Важное и взятые задания выпуску не мешают.
 * Решаем по ответам, а не по списку заданий: возражение агента убирает задание из списка, а находка остаётся в силе.
 * Проверки, которым нужен выпуск, совету не мешают. null — героя не изучали.
 */
export function ship(kit: Kit, h: HeldFrom): Ship | null {
  if (!kit.checks.some((c) => h.answers[c.id])) return null;
  const wait = new Set(forRelease(kit, h));
  const held = kit.checks.filter((c) => !wait.has(c.id)).map((c) => blocking(c, h.answers[c.id]));
  const [sure, unsure] = [held.flatMap((x) => x.sure), held.flatMap((x) => x.unsure)];
  if (sure.length > 0) return { say: 'fix', spots: sure };
  if (unsure.length > 0) return { say: 'recheck', spots: unsure };
  const g = gate(kit, h.answers);
  return g.unknown.length > 0 ? { say: 'ask', checks: g.unknown } : { say: 'ship', polish: [...g.no, ...g.almost].filter((c) => !wait.has(c.id)) };
}

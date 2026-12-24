import type { Kit } from './checks.ts';
import { forRelease, type HeldFrom } from './held.ts';
import { gate } from './levels.ts';
import { inWork } from './quest.ts';
import { remembered } from './rank.ts';
import type { Answer, Check } from './types.ts';

/** `ship` — дальше выгоднее выпускать, чем править; `ask` — чинить нечего, но эти обязательные проверки без ответа. */
export type Ship = { say: 'ship' } | { say: 'ask'; checks: Check[] };

/** Находки в силе. Под «да» человека лежат те, которые он не признал. */
const inPlay = (a: Answer | undefined): boolean => a !== undefined && a.verdict !== 'yes' && a.verdict !== 'na' && (a.probe?.flaws.length ?? 0) + remembered(a).length > 0;

/**
 * Пора ли выпускать. Решаем по ответам, а не по пустому списку заданий: возражение агента убирает задание из списка, а находка остаётся в силе.
 * Проверки, которым нужен выпуск, и те, где мест нет, совету не мешают. null — советовать рано.
 */
export function ship(kit: Kit, h: HeldFrom, tasks: readonly { state: string }[]): Ship | null {
  if (!kit.checks.some((c) => h.answers[c.id])) return null;
  const wait = new Set(forRelease(kit, h));
  if (kit.checks.some((c) => !wait.has(c.id) && inPlay(h.answers[c.id])) || tasks.some(inWork)) return null;
  const g = gate(kit, h.answers);
  if ([...g.no, ...g.almost].some((c) => !wait.has(c.id))) return null;
  return g.unknown.length > 0 ? { say: 'ask', checks: g.unknown } : { say: 'ship' };
}

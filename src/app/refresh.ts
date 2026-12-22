import type { Hero } from '../contract/state.ts';
import { OUTDATED, ofProgram } from '../core/change.ts';
import type { Answer } from '../core/types.ts';
import { OFFLINE, RECOUNTED, UNREAD } from '../facts/index.ts';
import { apply } from './apply.ts';
import { factAnswer } from './assess.ts';
import { busy, type Ctx } from './context.ts';
import { gather } from './material.ts';
import { headsOf } from './study.ts';
import { recount } from './usage.ts';

/** Сеть не ответила: когда спросить снова. */
const AGAIN = 10 * 60_000;

/** Условия сменились или готовую сборку прошлый раз прочитали не всю. */
const outdated = (a: Answer | undefined): boolean => { const own = ofProgram(a); return own?.judge.by === 'program' && (own.why === OUTDATED || (own.verdict === 'unknown' && own.why.includes(UNREAD))); };

export interface Refresher { run(): Promise<void>; stop(): Promise<void> }

/**
 * После смены условий пересчитывает ответы, которым не нужна модель: иначе за них пришлось бы платить новой оценкой.
 * Работает молча и только пока герой свободен; начатая пользователем работа важнее.
 */
export function createRefresher(c: Ctx): Refresher {
  const later = new Map<string, number>();
  /** На что расчёт ответить не смог: до перезапуска не спрашиваем, иначе проект читался бы каждые десять минут. */
  const mute = new Set<string>();
  /** Без сети считаем то, чему она не нужна. */
  const able = (): readonly string[] => (c.settings.net ? RECOUNTED : OFFLINE);
  const waits = (h: Hero): boolean => able().some((id) => outdated(h.answers[id]) && !mute.has(`${h.id}:${id}`));
  let going: Promise<void> | null = null;
  const stopped = new AbortController();
  const allowed = (): boolean => c.settings.welcomed && c.jobs.size === 0 && !stopped.signal.aborted;

  async function one(h: Hero): Promise<void> {
    // Т1 меняется и без новых условий: сроки поддержки идут. Историю ради остальных лишний раз не читаем.
    const net = c.settings.net;
    const ids = able().filter((id) => h.answers[id] && (id === 'Т1' || (outdated(h.answers[id]) && !mute.has(`${h.id}:${id}`))));
    const m = await gather(c, h, { net, bare: true, signal: stopped.signal });
    try {
      const facts = await m.facts(ids);
      // Пока считали, героя могли удалить или начать оценку: её ответы свежее.
      if (!allowed() || (net && !c.settings.net) || c.heroes.get(h.id) !== h || busy(c, h.id)) return;
      for (const id of ids) if (!facts.get(id) || facts.get(id)!.why.includes(UNREAD)) mute.add(`${h.id}:${id}`);
      const got = ids.flatMap((id) => { const f = facts.get(id); return f && !f.offline && (outdated(h.answers[id]) || id === 'Т1') ? [{ ...factAnswer(id, f), base: headsOf(m) }] : []; });
      if (got.length === 0) return;
      apply(h, got, { scene: false, note: 'Пересчёт', title: '', rejoin: true });
      recount(h);
      await c.save(h);
    } finally { await m.dispose(); }
  }

  return {
    run: () => (going ??= (async () => {
      for (const h of [...c.heroes.values()]) {
        if (!allowed()) return;
        if (!waits(h) || h.sources.length === 0 || (later.get(h.id) ?? 0) > Date.now()) continue;
        later.set(h.id, Date.now() + AGAIN);
        // Не вышло — ответ так и просит новой оценки, это и видно в карточке.
        await one(h).catch(() => undefined);
      }
    })().finally(() => { going = null; })),
    async stop() { stopped.abort(); await going?.catch(() => undefined); },
  };
}

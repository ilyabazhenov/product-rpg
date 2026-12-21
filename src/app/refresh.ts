import type { Hero } from '../contract/state.ts';
import { ofProgram } from '../core/change.ts';
import type { Answer } from '../core/types.ts';
import { apply } from './apply.ts';
import { factAnswer } from './assess.ts';
import { busy, type Ctx } from './context.ts';
import { gather } from './material.ts';
import { recount } from './usage.ts';

/** Причина у ответа по прежним условиям проверки. По ней же узнаём, что ответ пора пересчитать. */
export const OUTDATED = 'Условия этой проверки изменились: нужна новая оценка';
/** Проверки о библиотеках: на них отвечает расчёт, исполнитель не нужен. */
const FREE = ['Б2', 'Т1', 'Т2', 'Т3', 'Т4', 'Т8'] as const;
/** Сеть не ответила: когда спросить снова. */
const AGAIN = 10 * 60_000;

const outdated = (a: Answer | undefined): boolean => { const own = ofProgram(a); return own?.judge.by === 'program' && own.why === OUTDATED; };
const waits = (h: Hero): boolean => FREE.some((id) => outdated(h.answers[id]));

export interface Refresher { run(): Promise<void>; stop(): Promise<void> }

/**
 * После смены условий пересчитывает ответы, которым не нужна модель: иначе за них пришлось бы платить новой оценкой.
 * Работает молча и только пока герой свободен; начатая пользователем работа важнее.
 */
export function createRefresher(c: Ctx): Refresher {
  const later = new Map<string, number>();
  let going: Promise<void> | null = null;
  const stopped = new AbortController();
  const allowed = (): boolean => c.settings.net && c.settings.welcomed && c.jobs.size === 0 && !stopped.signal.aborted;

  async function one(h: Hero): Promise<void> {
    const ids = FREE.filter((id) => h.answers[id]);
    const m = await gather(c, h, { net: true, bare: true, signal: stopped.signal });
    try {
      const facts = await m.facts(ids);
      // Пока считали, героя могли удалить или начать оценку: её ответы свежее.
      if (!allowed() || c.heroes.get(h.id) !== h || busy(c, h.id)) return;
      const got = ids.flatMap((id) => { const f = facts.get(id); return f && !f.offline && (outdated(h.answers[id]) || id === 'Т1') ? [factAnswer(id, f)] : []; });
      if (got.length === 0) return;
      apply(h, got, { scene: false, note: 'Пересчёт', title: '' });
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

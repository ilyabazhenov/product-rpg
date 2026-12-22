import type { Hero } from '../contract/state.ts';
import { explain } from '../platform/trouble.ts';

/** Диск отказал: через сколько пробуем снова сами. */
const AGAIN = 30_000;

export interface Saving {
  /** Не бросает: не записалось — результат цел в памяти, а окно говорит об этом, пока не запишем. */
  save(h: Hero): Promise<void>;
  /** Записать всё, что ждёт. */
  again(): Promise<void>;
  /** Почему последнее не записано; null — всё на диске. */
  why(): string | null;
  stop(): void;
}

/** Оценка идёт до получаса, и терять её молча нельзя: незаписанных героев помним и пробуем снова. */
export function createSaving(d: { write(h: Hero): Promise<void>; /** Героя ещё не удалили. */ alive(h: Hero): boolean; changed(): void }, pause = AGAIN): Saving {
  const waiting = new Map<string, string>();
  const heroes = new Map<string, Hero>();
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  const forget = (id: string): void => { waiting.delete(id); heroes.delete(id); };
  const later = (): void => {
    if (timer || stopped || waiting.size === 0) return;
    timer = setTimeout(() => { timer = null; void again(); }, pause);
    timer.unref();
  };
  async function save(h: Hero): Promise<void> {
    if (!d.alive(h)) forget(h.id);
    else {
      try { await d.write(h); forget(h.id); } catch (e) {
        console.error('Герой не записался:', e);
        // Пока писали, героя могли удалить: тогда и ждать нечего.
        if (d.alive(h)) { waiting.set(h.id, explain(e)); heroes.set(h.id, h); }
      }
    }
    later();
    d.changed();
  }
  async function again(): Promise<void> { for (const h of [...heroes.values()]) await save(h); }
  return { save, again, why: () => [...waiting.values()].at(-1) ?? null, stop() { stopped = true; if (timer) clearTimeout(timer); timer = null; } };
}

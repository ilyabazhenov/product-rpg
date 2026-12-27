import type { Hero } from '../contract/state.ts';
import { NOTES } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { kitFor, kitOf } from '../core/checks.ts';
import { isMark, isMarked } from '../core/marks.ts';
import type { Answer } from '../core/types.ts';
import { MODEL_CHECKS, OFFLINE, RECOUNTED } from '../facts/index.ts';
import { apply } from './apply.ts';
import { factAnswer } from './assess.ts';
import { busy, type Ctx } from './context.ts';
import { gather } from './material.ts';
import { headsOf } from './changes.ts';
import { reword, speaksOther } from './reword.ts';
import { recount, trimLeft } from './usage.ts';

/** Сеть не ответила: когда спросить снова. */
const AGAIN = 10 * 60_000;
/** Столько раз подряд пробуем узнать о выпусках: дальше ждём перезапуска, иначе проект читался бы без конца. */
const TRIES = 3;

/** Условия сменились или готовую сборку прошлый раз прочитали не всю. */
const outdated = (a: Answer | undefined): boolean => { const own = ofProgram(a); return own?.judge.by === 'program' && (isMark('outdated', own.why) || (own.verdict === 'unknown' && isMarked('unread', own.why))); };

/** Модели в продукте программа не нашла, а потом в «ИИ» добавились или сменились проверки: на них ответит тот же поиск, исполнитель не нужен. */
const noModelYet = (h: Hero): string[] => {
  const none = MODEL_CHECKS.some((id) => { const own = ofProgram(h.answers[id]); return own?.judge.by === 'program' && own.verdict === 'na'; });
  return none ? kitFor(h).of('ai').map((c) => c.id).filter((id) => !h.answers[id] || outdated(h.answers[id])) : [];
};

export interface Refresher { run(): Promise<void>; stop(): Promise<void> }

/**
 * После смены условий пересчитывает ответы, которым не нужна модель: иначе за них пришлось бы платить новой оценкой.
 * Работает сам и только пока герой свободен, ход виден в окне; начатая пользователем работа важнее.
 */
export function createRefresher(c: Ctx): Refresher {
  const later = new Map<string, number>();
  /** На что расчёт ответить не смог: до перезапуска не спрашиваем, иначе проект читался бы каждые десять минут. */
  const mute = new Set<string>();
  /** Без сети считаем то, чему она не нужна. */
  const able = (): readonly string[] => (c.settings.net ? RECOUNTED : OFFLINE);
  const loud = (h: Hero) => (id: string): boolean => !mute.has(`${h.id}:${id}`);
  const waits = (h: Hero): boolean => able().some((id) => outdated(h.answers[id]) && loud(h)(id)) || noModelYet(h).some(loud(h));
  /** Сколько раз пробовали сменить слова: без сети или на долгой истории проект ради них до бесконечности не перечитываем. */
  const spelled = new Map<string, number>();
  /** Ответы на прежнем языке. Спрашиваем раз за запуск: сменился сам ответ — оставляем прежний вместе с его словами. */
  const other = (h: Hero): string[] => able().filter((id) => speaksOther(h.answers[id]) && !outdated(h.answers[id]) && !mute.has(`${h.id}:${id}:words`) && (spelled.get(`${h.id}:${id}`) ?? 0) < TRIES);
  /** Сколько раз узнать о выпусках не вышло. Сеть включили — счёт заново. */
  const tried = new Map<string, number>();
  const keyOf = (h: Hero): string => `${h.id}:${c.settings.net}`;
  /** Героя оценили раньше, чем программа стала запоминать, был ли выпуск: без этого задания о выпусках висели бы у невыпущенного. */
  const unseen = (h: Hero): boolean => h.unreleased && !h.release && (tried.get(keyOf(h)) ?? 0) < TRIES;
  let going: Promise<void> | null = null;
  let closed = false;
  const allowed = (signal: AbortSignal): boolean => c.settings.welcomed && c.jobs.size === 0 && !closed && !signal.aborted;

  async function one(h: Hero, signal: AbortSignal): Promise<void> {
    // Т1 меняется и без новых условий: сроки поддержки идут. Историю ради остальных лишний раз не читаем.
    const net = c.settings.net;
    const extra = noModelYet(h).filter(loud(h));
    const words = other(h);
    for (const id of words) spelled.set(`${h.id}:${id}`, (spelled.get(`${h.id}:${id}`) ?? 0) + 1);
    const due = !waits(h) ? [] : [...able().filter((id) => h.answers[id] && (id === 'Т1' || (outdated(h.answers[id]) && loud(h)(id)))), ...extra].flatMap((id) => kitOf(h.type).get(id) ?? []);
    const checks = [...due, ...words.filter((id) => !due.some((k) => k.id === id)).flatMap((id) => kitOf(h.type).get(id) ?? [])];
    const m = await gather(c, h, { net, bare: true, signal });
    try {
      if (unseen(h)) {
        tried.set(keyOf(h), (tried.get(keyOf(h)) ?? 0) + 1);
        const out = await m.released();
        if (!allowed(signal) || c.heroes.get(h.id) !== h || busy(c, h.id)) return;
        if (out && h.unreleased && !h.release) { h.release = out; await c.save(h); }
      }
      if (checks.length === 0) return;
      const facts = await m.facts(checks);
      // Пока считали, героя могли удалить или начать оценку: её ответы свежее.
      if (!allowed(signal) || (net && !c.settings.net) || c.heroes.get(h.id) !== h || busy(c, h.id)) return;
      const spoken = words.flatMap((id) => { const [k, f] = [kitOf(h.type).get(id), facts.get(id)]; if (!f?.offline) mute.add(`${h.id}:${id}:words`); return k && f && !f.offline && !due.includes(k) && reword(h, factAnswer(k, f)) ? [id] : []; });
      for (const { id } of due) if (!facts.get(id) || isMarked('unread', facts.get(id)!.why)) mute.add(`${h.id}:${id}`);
      const got = due.flatMap((k) => { const f = facts.get(k.id); return f && !f.offline && (outdated(h.answers[k.id]) || k.id === 'Т1' || (extra.includes(k.id) && !h.answers[k.id])) ? [{ ...factAnswer(k, f), base: headsOf(m) }] : []; });
      if (got.length === 0) { if (spoken.length > 0) await c.save(h); return; }
      apply(h, got, { scene: false, note: NOTES.again, title: '', rejoin: true });
      recount(h);
      trimLeft(h);
      await c.save(h);
    } finally { await m.dispose(); }
  }

  return {
    run: () => (going ??= (async () => {
      const due = (h: Hero): boolean => (waits(h) || other(h).length > 0 || unseen(h)) && h.sources.length > 0 && (later.get(h.id) ?? 0) <= Date.now();
      const list = [...c.heroes.values()].filter(due);
      if (list.length === 0 || !c.settings.welcomed || c.jobs.size > 0 || closed) return;
      let work: Promise<void> = Promise.resolve();
      await c.waits.run('recount', (signal) => (work = (async () => {
        for (const h of list) {
          if (!allowed(signal)) return;
          later.set(h.id, Date.now() + AGAIN);
          // Не вышло — ответ так и просит новой оценки, это и видно в карточке.
          await one(h, signal).catch(() => undefined);
        }
      })())).catch(() => { for (const h of list) later.set(h.id, Date.now() + AGAIN); });
      // Отменённый пересчёт ещё убирает свой снимок.
      await work;
    })().finally(() => { going = null; })),
    async stop() { closed = true; c.waits.cancel('recount'); await going?.catch(() => undefined); },
  };
}

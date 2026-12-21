import type { Hero } from '../contract/state.ts';
import { accept } from '../core/change.ts';
import { heroLevel } from '../core/levels.ts';
import { STATS, type Answer, type Evidence, type Flaw, type Probe } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';

export interface ApplyOptions {
  /** Показать на герое, как вещь изменилась. */
  scene: boolean;
  note: string;
  title: string;
  /** Проверяли сделанное задание: ответ может заменить мнение пользователя. */
  quest?: boolean;
  /** Ответы формы владельца, которых больше нет: на их место возвращаются прежние. */
  gone?: readonly string[];
}

const KEYS = ['file', 'quote', 'output', 'command', 'note', 'url'] as const;
const safeEvidence = (e: Evidence): Evidence => ({ ...e, ...Object.fromEntries(KEYS.flatMap((k) => (e[k] ? [[k, hideSecrets(e[k])]] : []))), ...(e.where ? { where: e.where.map(hideSecrets) } : {}) });
const safeFlaw = (f: Flaw): Flaw => ({ ...f, what: hideSecrets(f.what), file: hideSecrets(f.file), quote: hideSecrets(f.quote) });
const safeProbe = (p: Probe): Probe => ({
  ...p, places: p.places.map(hideSecrets), flaws: p.flaws.map(safeFlaw), ...(p.note ? { note: hideSecrets(p.note) } : {}),
});
/** В данные героя, в задание и в ссылку чата секрет не попадает: только его вид. */
export const safeAnswer = (a: Answer): Answer => ({ ...a, why: hideSecrets(a.why), evidence: a.evidence.map(safeEvidence), ...(a.probe ? { probe: safeProbe(a.probe) } : {}), ...(a.known ? { known: a.known.map(safeFlaw) } : {}) });

/** Записать ответы и всё, что из них следует: историю уровней и сцены. Уровень считает только программа. */
export function apply(hero: Hero, answers: readonly Answer[], o: ApplyOptions): void {
  const opts = { unreleased: hero.unreleased };
  const before = heroLevel(hero.answers, opts);
  for (const id of o.gone ?? []) { const was = hero.answers[id]?.before; if (was) hero.answers[id] = was; else delete hero.answers[id]; }
  for (const a of answers) hero.answers[a.id] = accept(hero.answers[a.id], safeAnswer(a), o.quest);
  const after = heroLevel(hero.answers, opts);
  const at = new Date().toISOString();
  for (const stat of STATS) {
    const [b, n] = [before.stats[stat], after.stats[stat]];
    const healed = b.wounds.filter((w) => !n.wounds.includes(w) && hero.answers[w]?.verdict !== 'unknown');
    if (b.level !== n.level) hero.changes.push({ at, stat, from: b.level, to: n.level, note: o.note });
    if (o.scene && ((n.level ?? 0) > (b.level ?? 0) || healed.length > 0)) hero.scenes.push({ stat, from: b.level, to: n.level, healed, title: o.title });
  }
  hero.changes = hero.changes.slice(-200);
  hero.scenes = hero.scenes.slice(-9);
}

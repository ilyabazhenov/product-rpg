import type { Hero } from '../contract/state.ts';
import { cut, explain, join, trim, type Change, type ChangeItem, type Compared, type Said } from '../core/cause.ts';
import { accept } from '../core/change.ts';
import { kitOf } from '../core/checks.ts';
import { heroLevel, inCount, type HeroLevel } from '../core/levels.ts';
import { glue, keep, marked, moving, type PathItem, type Step } from '../core/path.ts';
import type { Answer, Evidence, Flaw, Probe } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';

interface TrackOptions {
  note: string;
  /** Чем код отличается от того, по которому даны прежние ответы. */
  seen?: ReadonlyMap<string, Compared>;
  /** Причину знает сценарий: искать не нужно. */
  said?: Said;
  /** Пересчёт без спроса: провал от смены условий показывать незачем. */
  rejoin?: boolean;
  /** Номер запуска: его записи на пути героя — один шаг. */
  run?: string;
  /** Проверки, которые сменила работа: сделанное задание и бой по новому коду. */
  mine?: ReadonlySet<string>;
  title?: string;
}

export interface ApplyOptions extends TrackOptions {
  /** Показать на герое, как вещь изменилась. */
  scene: boolean;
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

/** Запись о смене условий проверки: пересчёт сразу после неё сливается с ней. */
const NEW_RULES = 'Новые условия';
/** Ответы формы владельца. */
export const FORM = 'С ваших слов';
const START = 'Начало';
/** Пересчёт позже этого — уже отдельная запись: падение успели увидеть. */
const SOON = 5 * 60_000;

/** Причина не считается, например из-за испорченного файла героя, — ответы всё равно должны записаться. */
function why(...a: Parameters<typeof explain>): ReturnType<typeof explain> { try { return explain(...a); } catch { return {}; } }

/** Шаг пути: уровень героя целиком. Начинается там, где человек видел его в прошлый раз. */
function walk(hero: Hero, before: number | null, to: number | null, items: PathItem[], at: string, o: TrackOptions): void {
  const step: Step = { at, from: null, to, note: o.note, title: hideSecrets(o.title ?? '').slice(0, 200), ...(o.run ? { run: o.run } : {}), of: Math.max(1, inCount(kitOf(hero.type), hero.answers)), items };
  // Пути ещё нет: новые условия двинули уровень раньше, чем мы начали его записывать.
  if (hero.path.length === 0 && (before === null || o.said === 'rules')) { if (to !== null) hero.path = [{ ...step, items: [] }]; return; }
  if (hero.path.length === 0) hero.path = [{ at, from: null, to: before, note: START, title: '', of: step.of, items: [] }];
  const last = hero.path.at(-1)!;
  step.from = last.to;
  if (step.from === to && items.length === 0) return;
  const same = o.run !== undefined && last.run === o.run;
  const soon = o.rejoin === true && last.note === NEW_RULES && Date.now() - Date.parse(last.at) < SOON;
  if (!same && !soon) { hero.path = keep([...hero.path, step]); return; }
  const one = glue(last, step, same && last.note === FORM ? step.note : last.note);
  hero.path = [...hero.path.slice(0, -1), ...(one ? [one] : [])];
}

/** Единственное место, где пишется история уровней: выполнить изменение ответов и записать, что сдвинулось и почему. */
export function track(hero: Hero, o: TrackOptions, change: () => void): { before: HeroLevel; after: HeroLevel } {
  const kit = kitOf(hero.type);
  const was = { ...hero.answers };
  const before = heroLevel(kit, was);
  change();
  const after = heroLevel(kit, hero.answers);
  const at = new Date().toISOString();
  const moved: ChangeItem[] = [];
  for (const stat of kit.stats) {
    const i = hero.changes.findLastIndex((c) => c.stat === stat);
    const prev = hero.changes[i];
    // Проверку убрали или сменили вес: прежний уровень считался по-старому, и видел человек его.
    const gone = o.said === 'rules' ? cut(kit, stat, was) : [];
    const [from, to] = [o.said === 'rules' && prev ? prev.to : before.stats[stat].level, after.stats[stat].level];
    const reason = why(kit, stat, was, hero.answers, o.seen, o.said);
    if (gone.length > 0) reason.items = [...(reason.items ?? []), ...gone];
    // Уровень героя двигает и то, от чего целый уровень характеристики не сдвинулся.
    moved.push(...(reason.items ?? []));
    if (from === to) continue;
    // Ответы прежние, а уровень другой: сменился только вес.
    if (o.said === 'rules' && !reason.items) reason.items = [];
    const row: Change = { at, stat, from, to, note: o.note, ...reason };
    const joined = o.rejoin && prev?.note === NEW_RULES && prev.to === from && Date.now() - Date.parse(prev.at) < SOON ? join(prev, row) : undefined;
    if (joined !== undefined) hero.changes.splice(i, 1);
    if (joined !== null) hero.changes.push(joined ?? row);
  }
  hero.changes = trim(hero.changes);
  walk(hero, before.level, after.level, moving(marked(moved, o.mine)), at, o);
  return { before, after };
}

/** Смысл проверок или их набор сменился. true — в истории новая запись. */
export function trackRules(hero: Hero, change: () => void): boolean {
  const [last, step] = [hero.changes.at(-1), hero.path.at(-1)];
  track(hero, { note: NEW_RULES, said: 'rules' }, change);
  return hero.changes.at(-1) !== last || hero.path.at(-1) !== step;
}

/** Записать ответы и всё, что из них следует: историю уровней и сцены. Уровень считает только программа. */
export function apply(hero: Hero, answers: readonly Answer[], o: ApplyOptions): void {
  const { before, after } = track(hero, o, () => {
    for (const id of o.gone ?? []) { const was = hero.answers[id]?.before; if (was) hero.answers[id] = was; else delete hero.answers[id]; }
    for (const a of answers) hero.answers[a.id] = accept(hero.answers[a.id], safeAnswer(a), o.quest);
  });
  for (const stat of kitOf(hero.type).stats) {
    const [b, n] = [before.stats[stat], after.stats[stat]];
    const healed = b.wounds.filter((w) => !n.wounds.includes(w) && hero.answers[w]?.verdict !== 'unknown');
    if (o.scene && ((n.level ?? 0) > (b.level ?? 0) || healed.length > 0)) hero.scenes.push({ stat, from: b.level, to: n.level, healed, title: o.title });
  }
  hero.scenes = hero.scenes.slice(-9);
}

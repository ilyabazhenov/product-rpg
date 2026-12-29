import type { Hero, Quest, Scene } from '../contract/state.ts';
import { eased, judged, standing } from '../core/accepted.ts';
import { cut, explain, join, NOTES, SOON, type Change, type ChangeItem, type Compared, type Said } from '../core/cause.ts';
import { accept, ofProgram } from '../core/change.ts';
import { kitFor, kitOf } from '../core/checks.ts';
import { NO_CHATS } from '../core/evidence.ts';
import { followed } from '../core/focus.ts';
import { isBlindOld } from '../core/held.ts';
import { heroLevel, inCount, type HeroLevel } from '../core/levels.ts';
import { glue, isReset, marked, moving, START, type PathItem, type Step } from '../core/path.ts';
import { plain, short } from '../core/quest.ts';
import { softened, STORY } from '../core/rank.ts';
import { inPlay } from '../core/goal.ts';
import { sameText } from '../core/refute.ts';
import type { Answer, Evidence, Flaw, Grade, Probe, Stage } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { W } from './words/index.ts';

interface TrackOptions {
  note: string;
  /** Чем код отличается от того, по которому даны прежние ответы. */
  seen?: ReadonlyMap<string, Compared>;
  /** Причину знает сценарий: искать не нужно. */
  said?: Said;
  /** Пересчёт без спроса: провал от смены условий показывать незачем. */
  rejoin?: boolean;
  /** Номер запуска: его записи в истории — одно событие, на пути героя — один шаг. */
  run?: string;
  /** Проверки, которые сменила работа: сделанное задание и бой по новому коду. */
  mine?: ReadonlySet<string>;
  title?: string;
  /** Сменили, для кого продукт: другой набор проверок, а не ответы. */
  stage?: Stage;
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
type Edit = (s: string) => string;
const inEvidence = (e: Evidence, f: Edit): Evidence => ({ ...e, ...Object.fromEntries(KEYS.flatMap((k) => (e[k] ? [[k, f(e[k])]] : []))), ...(e.where ? { where: e.where.map((x) => f(x)) } : {}) });
const inGrade = (x: { grade?: Grade }, f: Edit): { grade?: Grade } => (x.grade ? { grade: { ...x.grade, story: short(f(x.grade.story), STORY) } } : {});
export const inFlaw = (x: Flaw, f: Edit): Flaw => ({ ...x, what: f(x.what), file: f(x.file), quote: f(x.quote), ...inGrade(x, f), ...(x.recheck ? { recheck: { ...x.recheck, why: f(x.recheck.why), ...inGrade(x.recheck, f), ...(x.recheck.file ? { file: f(x.recheck.file) } : {}) } } : {}), ...(x.near ? { near: { ...x.near, rows: x.near.rows.map((r) => f(r)), up: x.near.up && f(x.near.up), down: x.near.down && f(x.near.down) } } : {}), ...(x.doubt ? { doubt: { why: f(x.doubt.why), ...(x.doubt.file ? { file: f(x.doubt.file) } : {}) } } : {}) });
const inWords = <T extends { why: string; evidence: Evidence[] }>(x: T, f: Edit): T => ({ ...x, why: f(x.why), evidence: x.evidence.map((e) => inEvidence(e, f)) });
const inProbe = (p: Probe, f: Edit): Probe => ({
  ...p, places: p.places.map((x) => f(x)), ...(p.map ? { map: { ...p.map, missed: p.map.missed.map((x) => f(x)) } } : {}), flaws: p.flaws.map((x) => inFlaw(x, f)), ...(p.minor ? { minor: p.minor.map((x) => inFlaw(x, f)) } : {}), ...(p.doubted ? { doubted: p.doubted.map((x) => inFlaw(x, f)) } : {}), ...(p.taken ? { taken: p.taken.map((x) => ({ ...x, flaw: inFlaw(x.flaw, f) })) } : {}),
  ...(p.full ? { full: inWords(p.full, f) } : {}), ...(p.first ? { first: inWords(p.first, f) } : {}), ...(p.note ? { note: f(p.note) } : {}),
});
/** Поправить каждый текст ответа: до того, как его обрежут. */
export const worded = (a: Answer, f: Edit): Answer => ({ ...a, why: f(a.why), evidence: a.evidence.map((e) => inEvidence(e, f)), ...(a.gaps ? { gaps: a.gaps.map((x) => f(x)) } : {}), ...(a.probe ? { probe: inProbe(a.probe, f) } : {}), ...(a.known ? { known: a.known.map((x) => inFlaw(x, f)) } : {}) });
/** В данные героя, в задание и в ссылку чата секрет не попадает: только его вид. */
export const safeAnswer = (a: Answer): Answer => worded(a, (s) => hideSecrets(s));


/** Причина не считается, например из-за испорченного файла героя, — ответы всё равно должны записаться. */
function why(...a: Parameters<typeof explain>): ReturnType<typeof explain> { try { return explain(...a); } catch { return {}; } }

/** Шаг пути: уровень героя целиком. Начинается там, где человек видел его в прошлый раз. */
function walk(hero: Hero, before: HeroLevel, { level: to, checked }: HeroLevel, items: PathItem[], at: string, o: TrackOptions): void {
  const step: Step = { at, from: null, to, note: o.note, title: hideSecrets(o.title ?? '').slice(0, 200), ...(o.run ? { run: o.run } : {}), ...(o.stage ? { stage: o.stage } : {}), scale: 2, checked, of: Math.max(1, inCount(kitFor(hero), hero.answers)), items };
  // Пути ещё нет: новые условия двинули уровень раньше, чем мы начали его записывать.
  if (hero.path.length === 0 && (before.level === null || o.said === 'rules')) { if (to !== null) hero.path = [{ ...step, items: [] }]; return; }
  if (hero.path.length === 0) hero.path = [{ at, from: null, to: before.level, note: START, title: '', scale: 2, checked: before.checked, of: step.of, items: [] }];
  const last = hero.path.at(-1)!;
  step.from = last.to;
  // Другой набор проверок — событие, даже если уровень тот же.
  if (step.from === to && items.length === 0 && !isReset(o)) return;
  const same = o.run !== undefined && last.run === o.run;
  const soon = o.rejoin === true && last.note === NOTES.rules && Date.now() - Date.parse(last.at) < SOON;
  if (!same && !soon) { hero.path = [...hero.path, step]; return; }
  const one = glue(last, step, same && last.note === NOTES.form ? step.note : last.note);
  hero.path = [...hero.path.slice(0, -1), ...(one ? [one] : [])];
}

/** Единственное место, где пишется история уровней: выполнить изменение ответов и записать, что сдвинулось и почему. */
export function track(hero: Hero, o: TrackOptions, change: () => void): { before: HeroLevel; after: HeroLevel } {
  const was = { ...hero.answers };
  const before = heroLevel(kitFor(hero), was);
  change();
  const kit = kitFor(hero);
  const after = heroLevel(kit, hero.answers);
  const at = new Date().toISOString();
  const moved: ChangeItem[] = [];
  for (const stat of kit.stats) {
    const i = hero.changes.findLastIndex((c) => c.stat === stat);
    const prev = hero.changes[i];
    // Проверку убрали или сменили вес: прежний уровень считался по-старому, и видел человек его.
    const gone = o.said === 'rules' ? cut(kitOf(hero.type), stat, was) : [];
    const [from, to] = [o.said === 'rules' && prev ? prev.to : before.stats[stat].level, after.stats[stat].level];
    const reason: ReturnType<typeof why> = isReset(o) ? { items: [] } : why(kit, stat, was, hero.answers, o.seen, o.said);
    if (gone.length > 0) reason.items = [...(reason.items ?? []), ...gone];
    // Уровень героя двигает и то, от чего целый уровень характеристики не сдвинулся.
    moved.push(...(reason.items ?? []));
    // Пересчёт сразу после смены условий: уровень тот же, а ответы уже другие — прежняя запись сказала бы неправду.
    const soon = o.rejoin === true && prev?.note === NOTES.rules && prev.to === from && Date.now() - Date.parse(prev.at) < SOON;
    if (from === to && !(soon && reason.items && reason.items.length > 0)) continue;
    // Ответы прежние, а уровень другой: сменился только вес.
    if (o.said === 'rules' && !reason.items) reason.items = [];
    const row: Change = { at, stat, from, to, note: o.note, ...reason, ...(o.stage ? { stage: o.stage } : {}), ...(o.run ? { run: o.run } : {}), scale: 2 };
    const joined = soon ? join(prev!, row) : undefined;
    if (joined !== undefined) hero.changes.splice(i, 1);
    if (joined !== null) hero.changes.push(joined ?? row);
  }
  walk(hero, before, after, moving(marked(moved, o.mine)), at, o);
  return { before, after };
}

/** Уровень героя записан по старой формуле: ставим точку, с которой он считается по проверенному. Ответы прежние, поэтому прогрессом это не бывает. true — героя изменили. */
export function rescale(hero: Hero): boolean {
  const last = hero.path.at(-1);
  // Пути у самых старых героев ещё не было: им хватит записей в истории.
  if (last ? last.scale : !hero.changes.some((c) => !c.scale)) return false;
  const kit = kitFor(hero);
  const now = heroLevel(kit, hero.answers);
  const at = new Date().toISOString();
  if (last) hero.path = [...hero.path, { at, from: last.to, to: now.level, note: NOTES.scale, title: '', scale: 2, checked: now.checked, of: Math.max(1, inCount(kit, hero.answers)), items: [] }];
  const rows = kit.stats.flatMap((stat): Change[] => {
    const [prev, to] = [hero.changes.findLast((c) => c.stat === stat), now.stats[stat].level];
    return prev && !prev.scale && prev.to !== to ? [{ at, stat, from: prev.to, to, note: NOTES.scale, items: [], scale: 2 }] : [];
  });
  hero.changes = [...hero.changes, ...rows];
  return last !== undefined || rows.length > 0;
}

/** Старым «неизвестно» из-за чатов ставим пометку, по которой их узнаёт программа. Уровень от этого не меняется. true — героя изменили. */
export function markBlind(hero: Hero): boolean {
  if (hero.chats === true) return false;
  const old = kitOf(hero.type).checks.flatMap((c) => { const a = ofProgram(hero.answers[c.id]); return c.chats && isBlindOld(a) ? [a] : []; });
  for (const a of old) {
    const why = `${a.why} ${NO_CHATS}`;
    for (const q of hero.tasks) if (q.state === 'failed' && q.reason && q.plan.checks.includes(a.id)) q.reason = q.reason.split(a.why).join(why);
    const top = hero.answers[a.id]!;
    hero.answers[a.id] = top === a ? { ...a, why } : { ...top, before: { ...a, why } };
  }
  return old.length > 0;
}

/** Метку `soft` ставим и снимаем по нынешним проверкам везде, где лежит находка. true — что-то сменилось. */
export function soften(hero: Hero): boolean {
  const kit = kitOf(hero.type);
  let moved = false;
  const same = <T>(was: T, now: T): T => { if (now !== was) moved = true; return now; };
  const mark = (id: string, f: Flaw): Flaw => same(f, softened(f, kit.get(id)));
  for (const [id, a] of Object.entries(hero.answers)) { const check = kit.get(id); if (check) hero.answers[id] = same(a, eased(a, hero.accepted, check)); }
  for (const x of [...hero.accepted ?? [], ...hero.objections ?? []]) if (x.flaw) x.flaw = mark(x.check, x.flaw);
  if (hero.focus) for (const p of [...hero.focus.picks, ...hero.focus.passed ?? []]) if (p.flaw) p.flaw = mark(p.check, p.flaw);
  for (const q of hero.tasks) for (const places of [q.places, q.left]) for (const [id, l] of Object.entries(places ?? {})) places![id] = l.map((f) => mark(id, f));
  return moved;
}

/** Смысл проверок или их набор сменился. true — в истории новая запись или сменились метки находок. */
export function trackRules(hero: Hero, change: () => void): boolean {
  const [last, step] = [hero.changes.at(-1), hero.path.at(-1)];
  let moved = false;
  track(hero, { note: NOTES.rules, said: 'rules' }, () => { change(); moved = soften(hero); prune(hero); });
  if (moved) release(hero);
  return moved || hero.changes.at(-1) !== last || hero.path.at(-1) !== step;
}

/** Положить ответы на место прежних. Что человек принял, пока шла оценка, учитываем здесь же. `gone` — ответы формы, которых больше нет: под ними мог лежать другой. */
export function put(hero: Hero, answers: readonly Answer[], gone: readonly string[] = [], quest?: boolean): void {
  for (const id of gone) { const was = hero.answers[id]?.before; if (was) hero.answers[id] = was; else delete hero.answers[id]; }
  for (const a of answers) hero.answers[a.id] = accept(hero.answers[a.id], judged(safeAnswer(a), hero.accepted, kitOf(hero.type).get(a.id)), quest);
  if (hero.focus) hero.focus = followed(hero.focus, hero.answers);
  prune(hero);
}
/** Возражения, о которых больше нечего спрашивать: уведомление не должно вести в никуда. */
export function prune(hero: Hero): void {
  if (!hero.objections) return;
  hero.objections = standing(hero.objections, hero.answers);
  if (hero.objections.length === 0) delete hero.objections;
}

export const TRIFLES = W.apply.trifles;
/** В задании остались одни мелочи: место, ради которого его взяли, ещё на месте, но исправлять его не нужно. Другие места той же проверки не мешают. Исправлено всё — это обычная сдача. */
export function trifling(hero: Hero, q: Quest): boolean {
  const said = q.plan.checks.map((id) => ({ id, a: ofProgram(hero.answers[id]) }));
  const calm = (id: string, a: typeof said[number]['a']): boolean => a?.verdict === 'yes' || a?.verdict === 'na' || (a !== undefined && a.verdict !== 'unknown' && a.probe?.outcome === 'found' && (q.places?.[id]?.length ?? 0) > 0 && !inPlay(a, [...q.places![id]!, ...q.left?.[id] ?? []]));
  return plain(q) && said.every(({ id, a }) => calm(id, a) && !a?.probe?.note) && said.some(({ id, a }) => {
    const [small, places] = [a?.probe?.minor ?? [], q.places?.[id] ?? []];
    return places.length > 0 ? places.some((p) => small.some((m) => sameText(p, m))) : small.length > 0;
  });
}
/** Взятое, где исправлять больше нечего, закрываем сами: сдавать его не с чем. */
function release(hero: Hero): void {
  for (const q of hero.tasks) {
    if ((q.state !== 'sent' && q.state !== 'failed') || !trifling(hero, q)) continue;
    q.state = 'done'; q.reason = TRIFLES;
    delete q.run; delete q.stopped; delete q.fault;
  }
}

/** Показать сцены, когда герой в следующий раз окажется на экране. */
export function stage(hero: Hero, scenes: readonly Scene[]): void { hero.scenes = [...hero.scenes, ...scenes].slice(-9); }

/** Записать ответы и всё, что из них следует: историю уровней и сцены. Уровень считает только программа. Возвращает, что стало лучше: без `scene` показывает это сам сценарий. */
export function apply(hero: Hero, answers: readonly Answer[], o: ApplyOptions): Scene[] {
  const { before, after } = track(hero, o, () => put(hero, answers, o.gone, o.quest));
  const better: Scene[] = [];
  for (const stat of kitFor(hero).stats) {
    const [b, n] = [before.stats[stat], after.stats[stat]];
    const healed = b.wounds.filter((w) => !n.wounds.includes(w) && hero.answers[w]?.verdict !== 'unknown');
    if ((n.level ?? 0) > (b.level ?? 0) || healed.length > 0) better.push({ stat, from: b.level, to: n.level, healed, title: o.title });
  }
  if (o.scene) stage(hero, better);
  release(hero);
  return better;
}

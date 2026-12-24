import type { Changes, Effort, Hero } from '../contract/state.ts';
import { ofProgram, STALE_DAYS } from '../core/change.ts';
import { kitFor, withModel } from '../core/checks.ts';
import { fateOf, firstOf, holds, stands, struck, type Fate, type Now } from '../core/keep.ts';
import { isPaper } from '../core/names.ts';
import { MAPPED, stillThere } from '../core/refute.ts';
import type { Answer, Check, Evidence, Flaw, Stat } from '../core/types.ts';
import { ownerOnly } from '../core/usage.ts';
import { isAccess } from '../core/files.ts';
import { isSource } from '../facts/danger.ts';
import type { AskContext } from './assess.ts';
import { baseOf, DIFF_MAX, diffLength, diffOf, earliest, FILES_MAX, headsOf, hit, pastOf, sinceAnswer, strays, type Diff, type Side, type Since } from './changes.ts';
import type { Ctx } from './context.ts';
import { repoOf, subdirs, type Material } from './material.ts';
import { headOf } from '../sources/repo.ts';
import { AREA_MAX } from './refute.ts';
import { sift, type Sifted } from './sift.ts';

/** Как поступить с каждым прежним ответом и что изменилось. */
export interface Reread { fates: ReadonlyMap<string, Fate>; /** С каждого ответа — свои файлы. */ since: ReadonlyMap<string, Since>; diff: Diff }

/** Прочитать только изменения нельзя: слова для человека. Полную оценку без спроса не начинаем. */
export class Blocked extends Error {}

type Block = NonNullable<Changes['block']>;
const WHY: Record<Block, string> = {
  none: 'Прежних ответов нет, поэтому читать нужно весь продукт',
  model: 'Прошлый раз отвечала другая модель, поэтому читать нужно весь продукт',
  base: 'С чем сравнивать код, неизвестно, поэтому читать нужно весь продукт',
  big: 'Изменилось слишком много, поэтому читать нужно весь продукт',
};

/** Как назвали модель, когда выбирали. В старых ответах есть только настоящее имя: выбор помнит запись о запуске. */
function chosen(h: Hero, a: Answer): string | null {
  if (a.judge.by !== 'model') return null;
  if (a.judge.asked) return a.judge.asked;
  const at = Date.parse(a.at);
  const run = h.runs.find((r) => r.by && r.by.runner === (a.judge as { runner?: string }).runner && at >= Date.parse(r.at) && at <= Date.parse(r.at) + r.ms + 5_000);
  return run?.by?.model ?? a.judge.model;
}

interface Item { stat: Stat; check: Check; answer: Answer | undefined; good: boolean }
/** Проверки, на которые отвечает исполнитель, и годятся ли прежние ответы сами по себе. */
function itemsOf(h: Hero, stats: readonly Stat[], now: Now): Item[] {
  return stats.flatMap((stat) => kitFor(h).of(stat).filter((k) => k.by !== 'trial' && !ownerOnly(k.id, h.usage)).map((check) => {
    const answer = ofProgram(h.answers[check.id]);
    return { stat, check, answer, good: answer !== undefined && stands(answer, check, chosen(h, answer), now) };
  }));
}

const byModel = (i: Item): boolean => i.answer?.judge.by === 'model';
/** Спросить придётся, что бы ни случилось с кодом. Что считает программа, сюда не входит, а что она передала модели — входит. */
const certain = (i: Item): boolean => !i.good && (byModel(i) || (i.check.by === 'model' && i.answer?.judge.by !== 'program'));
/** Ни один прежний ответ не годится, хотя они есть: дело в исполнителе. */
const isForeign = (list: readonly Item[]): boolean => list.some(byModel) && !list.some((i) => i.good);

/** Когда характеристику последний раз читали целиком. В старых файлах героя этого дня нет: его помнят запуски. */
const readAt = (h: Hero, stat: Stat): string | null => h.readAt?.[stat] ?? h.runs.filter((r) => r.reason === 'assess' && !r.missing && !r.changes && r.stats.includes(stat)).at(-1)?.at ?? null;

/** Что изменилось с прежних ответов: для экрана, без снимка и без модели. */
export async function changesOf(c: Ctx, h: Hero, stats: readonly Stat[], by: Effort): Promise<Changes> {
  const items = itemsOf(h, stats, { by, chats: h.chats === true });
  // Прошлый раз эти ответы оставить не вышло: снова обещать «бесплатно» нельзя.
  const known = new Set([...items.filter(certain).map((i) => i.check.id), ...h.left?.ask ?? []]);
  const days = stats.flatMap((s) => readAt(h, s) ?? []).sort((a, b) => Date.parse(a) - Date.parse(b));
  const read = days[0] ?? null;
  const out = { files: 0, since: null, readAt: read, old: read !== null && Date.now() - Date.parse(read) > STALE_DAYS * 86_400_000, ask: items.filter((i) => known.has(i.check.id)).length };
  if (!items.some(byModel)) return { ...out, block: 'none' };
  if (isForeign(items)) return { ...out, block: 'model' };
  const subs = subdirs(h.sources);
  const sides = await Promise.all(h.sources.map(async (source): Promise<Side> => {
    const repo = await repoOf(c, h.id, source);
    return { source, sub: subs.get(source.id)!, repo: repo.git ? repo : null, head: repo.git ? (await headOf(c.git, repo))?.hash ?? null : null, edits: [] };
  }));
  const good = items.filter((i) => i.good);
  const all = await sinceAll(c, h, good, sides, null);
  if (all.size === 0) return { ...out, block: 'base' };
  const fit = await fitting(c, all, sides);
  const since = fit ?? all;
  const files = filesIn(since);
  const first = good.filter((i) => since.has(i.check.id)).map((i) => i.answer!.kept?.at ?? i.answer!.at).sort((a, b) => Date.parse(a) - Date.parse(b))[0]!;
  const said = { ...out, files: files.length, since: first, ask: out.ask + good.filter((i) => !since.has(i.check.id) && !known.has(i.check.id)).length };
  return { ...said, block: fit ? null : 'big' };
}

/** Изменения с каждого ответа. У ответов одной оценки они общие: git спрашиваем однажды. */
async function sinceAll(c: Pick<Ctx, 'git'>, h: Hero, items: readonly Item[], sides: readonly Side[], dir: string | null): Promise<Map<string, Since>> {
  const known = new Map<string, Promise<Since | null>>();
  const got = await Promise.all(items.map(async ({ stat, check, answer: a }) => {
    const key = JSON.stringify([a!.kept?.base ?? baseOf(h, stat, a) ?? [a!.print, a!.work]]);
    if (!known.has(key)) known.set(key, sinceAnswer(c, h, stat, a!, sides, dir));
    return [check.id, await known.get(key)!] as const;
  }));
  return new Map(got.flatMap(([id, s]) => (s ? [[id, s] as const] : [])));
}

/** Какую долю ответов можно спросить заново, чтобы остальным хватило правки поменьше. */
const FEW = 1 / 3;
const filesIn = (since: ReadonlyMap<string, Since>): string[] => [...new Set([...since.values()].flatMap((s) => s.changed))];
/**
 * Ответы, чьи изменения поместятся в один разговор. Правку считаем от самого раннего ответа, поэтому несколько давних раздули бы её для всех: их дешевле спросить.
 * null — изменилось слишком много и без них.
 */
async function fitting(c: Pick<Ctx, 'git'>, all: ReadonlyMap<string, Since>, sides: readonly Side[]): Promise<Map<string, Since> | null> {
  const left = new Map(all);
  while (left.size > 0 && left.size >= all.size * (1 - FEW)) {
    const files = filesIn(left);
    if (files.length === 0) return left;
    const from = await earliest(c, [...left.values()], sides);
    if (files.length <= FILES_MAX && await diffLength(c, sides, from, files) <= DIFF_MAX) return left;
    const old = [...left].filter(([, s]) => sides.some((p) => s.base[p.source.id] === from[p.source.id] && from[p.source.id] !== p.head));
    if (old.length === 0) return null;
    for (const [id] of old) left.delete(id);
  }
  return null;
}

const NOTHING: Diff = { text: '', named: [] };
/** Пути по снимку: у нескольких источников каждый лежит в своей папке. */
export const matters = (h: Hero) => (f: string): boolean => isPaper(h.type) || isSource(f) || isAccess(f);

/**
 * Решить судьбу каждого прежнего ответа по снимку. `x` — кого спросить о правке; null — никого: такой запуск код никому не отдаёт.
 * Бросает `Blocked`, если читать только изменения нельзя.
 */
export async function reread(c: Ctx, h: Hero, stats: readonly Stat[], by: Effort, m: Material, x: AskContext | null): Promise<Reread> {
  const items = itemsOf(h, stats, { by, chats: m.chats, releasedAt: m.releasedAt, tag: m.tag });
  const fates = new Map<string, Fate>(items.map((i) => [i.check.id, 'ask']));
  if (!items.some(byModel)) throw new Blocked(WHY.none);
  if (isForeign(items)) throw new Blocked(WHY.model);
  const good = items.filter((i) => i.good);
  const all = await sinceAll(c, h, good, m.parts, m.dir);
  if (all.size === 0) throw new Blocked(WHY.base);
  // Без исполнителя правку никто не читает: её размер не важен.
  const since = x ? await fitting(c, all, m.parts) : all;
  if (!since) throw new Blocked(WHY.big);
  const past = pastOf(c, m);
  const own = matters(h);
  // Поиск по местам сужать нельзя, когда их ещё не искали: опасное место в изменённом решает само.
  const risky = async (changed: readonly string[]): Promise<boolean> => (await m.dangers()).some((p) => changed.includes(p.file));
  await Promise.all(good.map(async ({ check: k, answer }) => {
    const [a, s] = [answer!, since.get(k.id)];
    if (!s) return;
    const [before, first] = [past(s.base), firstOf(a)];
    const fit = m.models.length > 0 ? withModel(k) : k;
    const fate = fateOf(a, k, {
      changed: s.changed, holds: await holds(a, fit, m.reader, m.fresh), own: s.changed.some(own),
      touched: await hit(before, m, s.changed, a) || (first !== null && await hit(before, m, s.changed, first)), base: first !== null && await hit(before, m, s.changed, first),
    });
    fates.set(k.id, fate === 'sift' && k.id === MAPPED && await risky(s.changed) ? 'ask' : fate);
  }));
  const live = [...since].filter(([id, s]) => s.changed.length > 0 && fates.get(id) !== 'keep').map(([, s]) => s);
  if (live.length === 0 || !x) return { fates, since, diff: NOTHING };
  const files = [...new Set(live.flatMap((s) => s.changed))];
  const from = await earliest(c, live, m.parts);
  // Ответы одной оценки делят одно сравнение: git спрашиваем однажды.
  const apart = new Map([...new Set(live)].map((s) => [s, strays(c, from, s, m.parts)] as const));
  await Promise.all(good.map(async ({ check: { id } }) => { if (fates.get(id) === 'sift' && await apart.get(since.get(id)!)) fates.set(id, 'ask'); }));
  const diff = await diffOf(c, m, from, files);
  if (diff.text.length > DIFF_MAX) throw new Blocked(WHY.big);
  const doubt = good.filter((i) => fates.get(i.check.id) === 'sift');
  const named = await sift(x, doubt.map(({ check, answer }): Sifted => { const { changed } = since.get(check.id)!; return { check, answer: answer!, files: changed.length < files.length ? changed : null }; }), diff);
  // Доказательства у этих ответов целы: иначе разбор о них не спрашивал бы.
  for (const { check, answer } of doubt) fates.set(check.id, named.has(check.id) ? struck(answer!, { base: false }) : 'keep');
  return { fates, since, diff };
}

/** Для проверки задания: разбор не нужен, её проверки и так известны. Законченный поиск повторяем только в изменённом, остальное спрашиваем как всегда. */
export async function near(c: Ctx, h: Hero, stat: Stat, ids: readonly string[], by: Effort, m: Material): Promise<Reread> {
  const items = itemsOf(h, [stat], { by, chats: m.chats, releasedAt: m.releasedAt, tag: m.tag }).filter((i) => ids.includes(i.check.id));
  const good = items.filter((i) => i.good && firstOf(i.answer!));
  const since = await sinceAll(c, h, good, m.parts, m.dir);
  const fates = new Map<string, Fate>(ids.map((id) => [id, 'ask']));
  const past = pastOf(c, m);
  await Promise.all(good.map(async ({ check: k, answer: a }) => {
    const s = since.get(k.id);
    // Ничего не менялось — сузить поиск не до чего.
    if (!s || s.changed.length === 0 || s.changed.length > AREA_MAX) return;
    if (await holds(a!, k, m.reader, m.fresh) && !(await hit(past(s.base), m, s.changed, firstOf(a!)!))) fates.set(k.id, 'hunt');
  }));
  const live = good.flatMap((i) => (fates.get(i.check.id) === 'hunt' ? [since.get(i.check.id)!] : []));
  if (live.length === 0) return { fates, since, diff: NOTHING };
  const files = [...new Set(live.flatMap((s) => s.changed))];
  const diff = await diffOf(c, m, await earliest(c, live, m.parts), files);
  // Большую правку модель прочитает сама: список файлов у неё есть.
  return { fates, since, diff: diff.text.length > DIFF_MAX ? { text: '', named: files } : diff };
}

/** Где цитата стоит теперь: правка выше неё сдвигает строки. */
async function lineOf(m: Material, e: { file?: string; quote?: string; line?: number }): Promise<{ line?: number }> {
  const lines = e.file && e.quote ? await m.reader.lines(e.file) : null;
  const line = lines && stillThere(lines, { what: '', harm: false, file: e.file!, quote: e.quote!, ...(e.line ? { line: e.line } : {}) });
  return line ? { line } : {};
}
export const proofNow = (m: Material, l: readonly Evidence[]): Promise<Evidence[]> => Promise.all(l.map(async (e) => ({ ...e, ...(await lineOf(m, e)) })));

/** Прежний ответ, который изменения не задели: день и слова те же, а строки — нынешние. */
export async function keptOf(h: Hero, stat: Stat, id: string, m: Material, same: boolean): Promise<Answer> {
  const was = ofProgram(h.answers[id])!;
  const heads = headsOf(m);
  // Ответ был дан по незакоммиченной работе, а теперь она в коммите: дальше сверяем с ним.
  const { uncommitted: _, work: __, print: ___, ...landed } = was;
  const a: Answer = heads && was.uncommitted ? { ...landed, base: same ? heads : null } : was;
  const proof = (l: readonly Evidence[]): Promise<Evidence[]> => proofNow(m, l);
  const places = (l: readonly Flaw[]): Promise<Flaw[]> => Promise.all(l.map(async (f) => ({ ...f, ...(await lineOf(m, f)) })));
  const p = a.probe;
  // Коммит старого ответа помнит только характеристика: записываем его в сам ответ.
  const base = a.base === undefined ? baseOf(h, stat, a) : a.base;
  return {
    ...a, evidence: await proof(a.evidence), ...(base === null && a.base === undefined ? {} : { base }), ...(heads ? { kept: { base: heads, at: new Date().toISOString() } } : {}), ...(a.known ? { known: await places(a.known) } : {}),
    ...(p ? { probe: {
      ...p, flaws: await places(p.flaws), ...(p.minor ? { minor: await places(p.minor) } : {}), ...(p.doubted ? { doubted: await places(p.doubted) } : {}), ...(p.first ? { first: { ...p.first, evidence: await proof(p.first.evidence) } } : {}), ...(p.full ? { full: { ...p.full, evidence: await proof(p.full.evidence) } } : {}),
      ...(p.taken ? { taken: await Promise.all(p.taken.map(async (t) => ({ ...t, flaw: { ...t.flaw, ...(await lineOf(m, t.flaw)) } }))) } : {}),
    } } : {}),
  };
}


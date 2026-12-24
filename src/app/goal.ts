import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Hero, Quest, Work } from '../contract/state.ts';
import { ofProgram } from '../core/change.ts';
import { kitOf } from '../core/checks.ts';
import { originalOf } from '../core/files.ts';
import { divide } from '../core/goal.ts';
import { isBlind, placesOf } from '../core/held.ts';
import { stillThere } from '../core/refute.ts';
import { flat } from '../core/quest.ts';
import type { Answer, Flaw } from '../core/types.ts';
import type { Ctx } from './context.ts';
import type { Material } from './material.ts';
import { linesBefore, type Goal } from './study.ts';
import type { Place } from './watch.ts';

/** Места, за которые отвечает задание: находки проверок, как их знали, когда его взяли. */
export function placesAt(h: Hero, checks: readonly string[]): Record<string, Flaw[]> {
  return Object.fromEntries(checks.flatMap((id) => { const flaws = placesOf(ofProgram(h.answers[id]), kitOf(h.type).get(id)); return flaws.length > 0 ? [[id, structuredClone(flaws)]] : []; }));
}

/** Значения из файла героя уходят в команды git. */
const HASH = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** Каким было место работы, когда задание взяли. Рабочую копию заводят и позже: тогда её начало — общий коммит с папкой продукта. */
async function startOf(c: Pick<Ctx, 'git'>, q: Quest, dir: string, main: string | null): Promise<Place | null> {
  const known = q.base[dir];
  if (known) return known;
  const from = main ? q.base[main]?.head : null;
  const head = from && HASH.test(from) ? (await c.git.text(dir, ['merge-base', from, 'HEAD']))?.trim() : null;
  return head ? { head, print: '', files: {} } : null;
}

/** Содержимое файла так же, как его считает git. Длина прежнего значения говорит, чем считали. */
async function sameContent(file: string, was: string): Promise<boolean> {
  const body = await readFile(file).catch(() => null);
  return body !== null && createHash(was.length === 64 ? 'sha256' : 'sha1').update(`blob ${body.length}\0`).update(body).digest('hex') === was;
}

/** Находки, которые лежали в коде до начала задания. Узнать нельзя — находки здесь нет. */
async function oldOnes(c: Pick<Ctx, 'git' | 'dataDir' | 'github'>, h: Hero, q: Quest, work: Work | null, m: Material, flaws: readonly Flaw[]): Promise<Set<Flaw>> {
  const starts = new Map<string, Promise<Place | null>>();
  const out = new Set<Flaw>();
  for (const f of flaws) {
    const p = m.parts.find((x) => !x.sub || f.file.startsWith(`${x.sub}/`));
    const main = h.sources.find((s) => s.id === p?.source.id);
    const folder = main?.kind === 'folder' ? main.path : null;
    const dir = work && work.sourceId === p?.source.id ? (work.kind === 'branch' ? null : work.path) : folder;
    if (!p || !dir) continue;
    if (!starts.has(dir)) starts.set(dir, startOf(c, q, dir, folder));
    const start = await starts.get(dir)!;
    if (!start?.head || !HASH.test(start.head) || !start.files) continue;
    const file = originalOf(p.sub ? f.file.slice(p.sub.length + 1) : f.file);
    const was = start.files[file];
    if (typeof was === 'string' && await sameContent(join(m.dir, p.sub, file), was)) { out.add(f); continue; }
    const lines = await linesBefore(c, { [p.source.id]: start.head }, m, f.file);
    if (lines && stillThere(lines, f)) out.add(f);
  }
  return out;
}

const placeOf = (f: Flaw): string => `${flat(f.what).replace(/\.$/, '')} — ${f.file}${f.line ? `:${f.line}` : ''}`;
const some = (list: readonly Flaw[]): string => `${list.slice(0, 5).map(placeOf).join('; ')}${list.length > 5 ? ` и ещё ${list.length - 5}` : ''}`;

/** Что проверка сказала о местах задания. */
export interface Judged { /** Засчитать мешают эти места. */ left: Flaw[]; /** Сколько других нарушений нашлось. */ others: number; why: string }

/** Судим по местам задания. null — мест у него не было или о них не спросили: тогда нужно «да», как у любой проверки. */
export async function judgeGoal(c: Pick<Ctx, 'git' | 'dataDir' | 'github'>, h: Hero, q: Quest, work: Work | null, m: Material, a: Answer, goal: Goal | undefined): Promise<Judged | null> {
  const flaws = a.probe?.outcome === 'found' ? a.probe.flaws : [];
  if (!goal?.closed || (!isBlind(a) && (flaws.length === 0 || (a.verdict !== 'no' && a.verdict !== 'almost')))) return null;
  const { left, broke, others, small } = divide(goal.places, goal.closed, flaws, await oldOnes(c, h, q, work, m, flaws), a.probe?.minor);
  const done = goal.places.length - left.length - small.length;
  return {
    left: [...left, ...broke], others: others.length,
    why: [
      ...(goal.held ? [`${goal.held}.`] : []),
      ...(goal.places.length > 0 ? [`Исправлено мест из задания: ${done} из ${goal.places.length}.`] : []),
      ...(small.length > 0 ? [`Оказались мелочами, исправлять не нужно: ${small.length}.`] : []),
      ...(left.length > 0 ? [`Осталось: ${some(left)}.`] : []),
      ...(broke.length > 0 ? [`Появилось вместе с правкой: ${some(broke)}.`] : []),
      ...(others.length > 0 ? [`Другие нарушения, которые были и раньше, заданию не мешают: ${others.length}.`] : []),
    ].join(' '),
  };
}

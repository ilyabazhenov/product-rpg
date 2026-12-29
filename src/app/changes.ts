import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Hero } from '../contract/state.ts';
import type { Compared } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { kitOf } from '../core/checks.ts';
import { isLockFile } from '../core/locks.ts';
import { stillThere, union, untouched } from '../core/refute.ts';
import type { Answer, Flaw, Stat } from '../core/types.ts';
import { LIBRARY_CHECKS } from '../facts/index.ts';
import { isLibraryFile } from '../facts/packages.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { readText, removeDir } from '../platform/files.ts';
import { changedFiles, commitPrint, commitDepth, diffDirs, diffSize, oldFiles, showFile } from '../sources/repo.ts';
import type { Ctx } from './context.ts';
import { type Material, type Part } from './material.ts';

type Reads = Pick<Ctx, 'git' | 'dataDir' | 'github'>;
/** Что надо знать об источнике, чтобы сравнить его с прежним кодом. */
export type Side = Pick<Part, 'source' | 'sub' | 'repo' | 'head' | 'edits'>;

/** Коммиты, по которым дан прежний ответ программы; null — неизвестны. */
export function baseOf(h: Hero, stat: Stat, a: Answer | undefined): Record<string, string> | null {
  if (!a) return null;
  if (a.base !== undefined) return a.base;
  if (a.uncommitted) return null;
  // Старый ответ: коммит помнит только характеристика, а её обновляла одна оценка. Ответ задания и испытания дан по другому коду.
  const at = Date.parse(a.at);
  const later = h.runs.some((r) => r.reason !== 'assess' && at >= Date.parse(r.at) && at <= Date.parse(r.at) + r.ms + 5_000);
  return later ? null : h.assessedHeads[stat] ?? null;
}

/** Коммит характеристики сейчас сменится, а эти ответы даны по прежнему: запоминаем его у каждого, о ком не спросили. */
export function pinBase(h: Hero, stat: Stat, asked: readonly string[]): void {
  for (const k of kitOf(h.type).of(stat)) {
    const a = ofProgram(h.answers[k.id]);
    if (a && a.base === undefined && a.judge.by !== 'owner' && !asked.includes(k.id)) a.base = baseOf(h, stat, a);
  }
}

/** Значения из файла героя уходят в команды git. */
export const HASH = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** Файлы, которыми снимок отличается от этих коммитов; null — узнать нельзя. */
async function changedSince(c: Pick<Ctx, 'git'>, base: Record<string, string> | null, sides: readonly Side[]): Promise<string[] | null> {
  if (!base || Object.keys(base).length !== sides.length) return null;
  const out: string[] = [];
  for (const p of sides) {
    const from = base[p.source.id];
    // Значение из файла героя уходит в команду git.
    if (!p.repo || !p.head || typeof from !== 'string' || !HASH.test(from)) return null;
    const list = from === p.head ? [] : await changedFiles(c.git, p.repo, from, p.head);
    if (!list) return null;
    for (const f of [...list, ...p.edits]) out.push(p.sub ? `${p.sub}/${f}` : f);
  }
  return out;
}

/** Файл в том коде, по которому дан прежний ответ; null — его там не было или прочитать нельзя. */
export async function linesBefore(c: Reads, base: Record<string, string>, m: Material, name: string): Promise<readonly string[] | null> {
  const p = m.parts.find((x) => !x.sub || name.startsWith(`${x.sub}/`));
  if (!p?.repo) return null;
  const [at, file] = [{ ...p.repo, ref: base[p.source.id]! }, p.sub ? name.slice(p.sub.length + 1) : name];
  return (await showFile(c.git, at, file))?.split('\n') ?? null;
}

/** Было ли найденное исключение уже в прежнем коде: правка рядом с давней дырой её не создала. */
export async function wasThere(c: Reads, base: Record<string, string>, m: Material, f: Flaw): Promise<boolean> {
  const lines = await linesBefore(c, base, m, f.file);
  return lines !== null && stillThere(lines, f) !== null;
}

type Before = (file: string) => Promise<readonly string[] | null>;
type Cite = { file?: string; line?: number; quote?: string; status?: string };
/** Все места, которые ответ помнит, кроме тех, что его понизили: принятые человеком, мелочи, неподтверждённые. */
const aside = (a: Answer): Cite[] => [...(a.probe ? union(a.probe).map((x) => x.flaw) : []), ...(a.probe?.doubted ?? []), ...(a.known ?? [])];
/** Что ответы цитируют из этого файла и стоит ли оно как стояло. Не цитируют ничего — null. */
async function intact(before: Before, m: Material, f: string, answers: readonly Answer[], more: readonly Cite[] = []): Promise<boolean | null> {
  // У защиты, снявшей опасность, цитату не храним: любая правка её файла — по делу.
  const cites = [...more, ...answers.flatMap((a): Cite[] => [...a.evidence, ...(a.probe?.flaws ?? []), ...(a.probe?.flaws ?? []).flatMap((x) => (x.recheck?.file ? [{ file: x.recheck.file }] : []))])];
  const own = cites.filter((e) => e.file !== undefined && e.file === f);
  // Цитата, которой в файле нет, ни о какой правке не говорит.
  const same = await Promise.all(own.filter((e) => !('status' in e) || e.status !== 'failed').map(async (e) => {
    if (!e.quote) return false;
    const [then, today] = await Promise.all([before(e.file!), m.reader.lines(e.file!)]);
    return then !== null && today !== null && untouched(then, today, { quote: e.quote, ...(e.line ? { line: e.line } : {}) });
  }));
  return own.length === 0 ? null : !same.includes(false);
}
/** Изменившиеся файлы без тех, где правка прошла мимо: всё, что прежний и новый ответ оттуда цитируют, стоит как стояло. Иначе строка в CLAUDE.md объясняла бы любой ответ, который на него ссылается. */
export async function related(before: Before, m: Material, changed: readonly string[], was: Answer, now: Answer): Promise<string[]> {
  const keep = await Promise.all(changed.map(async (f) => (await intact(before, m, f, [was, now])) !== true));
  return changed.filter((_, i) => keep[i]);
}
/** Коснулась ли правка строк, на которых держится ответ, или мест, которые он помнит. */
export async function hit(before: Before, m: Material, changed: readonly string[], a: Answer): Promise<boolean> {
  return (await Promise.all(changed.map((f) => intact(before, m, f, [a], aside(a))))).includes(false);
}
/** Прежний код по файлам. Один файл цитируют много раз: читаем его однажды. */
export function pastOf(c: Reads, m: Material): (base: Record<string, string>) => Before {
  const past = new Map<string, ReturnType<typeof linesBefore>>();
  return (base) => (file) => {
    const key = JSON.stringify([base, file]);
    if (!past.has(key)) past.set(key, linesBefore(c, base, m, file));
    return past.get(key)!;
  };
}

/** Сравнение с прежним кодом для каждой проверки: ответы одной характеристики бывают даны по разным коммитам. */
export async function compare(c: Pick<Ctx, 'git'>, h: Hero, stat: Stat, ids: readonly string[], m: Material): Promise<Map<string, Compared & { base: Record<string, string> | null }>> {
  const known = new Map<string, Promise<string[] | null>>();
  return new Map(await Promise.all(ids.map(async (id) => {
    const base = baseOf(h, stat, ofProgram(h.answers[id]));
    const key = JSON.stringify(base);
    if (!known.has(key)) known.set(key, changedSince(c, base, m.parts));
    const changed = await known.get(key)!;
    return [id, { base, changed, old: true, ...(changed && (LIBRARY_CHECKS as readonly string[]).includes(id) ? { near: changed.some(isLibraryFile) } : {}) }] as const;
  })));
}

/** По каким коммитам даны новые ответы. */
export const headsOf = (m: Material): Record<string, string> | null => (m.parts.every((p) => p.repo && p.head && !p.dirty) ? m.heads : null);

/** Содержимое файла так же, как его считает git. Длина прежнего значения говорит, чем считали. */
export async function sameContent(file: string, was: string): Promise<boolean> {
  const body = await readFile(file).catch(() => null);
  return body !== null && createHash(was.length === 64 ? 'sha256' : 'sha1').update(`blob ${body.length}\0`).update(body).digest('hex') === was;
}

const under = (sub: string, f: string): string => (sub ? `${sub}/${f}` : f);
/** Часть, в которой лежит файл снимка, и его имя внутри неё. */
const sideOf = <T extends Side>(sides: readonly T[], f: string): { side: T; name: string } | null => {
  const side = sides.find((p) => !p.sub || f.startsWith(`${p.sub}/`));
  return side ? { side, name: side.sub ? f.slice(side.sub.length + 1) : f } : null;
};

/** С какого кода считаем изменения и что с тех пор изменилось; null — узнать нельзя. */
export interface Since { base: Record<string, string>; changed: string[]; /** Ответ дан по коду, которого в `base` ещё не было: правка от него покажет не всё. */ loose?: true }
/**
 * Изменения с тех пор, как ответ дан или последний раз признан незадетым. `dir` — снимок; без него сравниваем только коммиты.
 * У ответа по незакоммиченной работе коммита нет, но помним отпечаток кода и содержимое её файлов: ими и сверяем.
 */
export async function sinceAnswer(c: Pick<Ctx, 'git'>, h: Hero, stat: Stat, a: Answer, sides: readonly Side[], dir: string | null): Promise<Since | null> {
  const base = a.kept?.base ?? baseOf(h, stat, a);
  if (base) { const changed = await changedSince(c, base, sides); return changed && { base, changed }; }
  const [side] = sides;
  // Коммиты остальных источников у такого ответа не записаны.
  if (sides.length !== 1 || !side?.repo || !side.head || !a.print) return null;
  if (side.edits.length === 0 && await commitPrint(c.git, side.repo.dir, side.head) === a.print) return { base: { [side.source.id]: side.head }, changed: [] };
  const w = a.work;
  // Файлов было слишком много, и их список не сохранили: сравнивать не с чем.
  if (!w?.base || w.source !== side.source.id || (w.dirty && Object.keys(w.files).length === 0)) return null;
  const from = { [w.source]: w.base };
  const list = await changedSince(c, from, sides);
  if (!list) return null;
  const all = [...new Set([...list, ...Object.keys(w.files)])];
  const same = await Promise.all(all.map(async (f) => {
    const was = w.files[f];
    if (was === undefined || dir === null) return false;
    return was === null ? (await readFile(join(dir, f)).catch(() => null)) === null : sameContent(join(dir, f), was);
  }));
  const changed = all.filter((_, i) => !same[i]);
  return { base: from, changed, ...(changed.some((f) => w.files[f] !== undefined) ? { loose: true as const } : {}) };
}

/** Правка от `from` не покажет всего, что случилось после ответа: между `from` и его коммитом меняли те же файлы. Добавленное и убранное в ней не видно. */
export async function strays(c: Pick<Ctx, 'git'>, from: Record<string, string>, s: Since, sides: readonly Side[]): Promise<boolean> {
  if (s.loose) return true;
  for (const p of sides) {
    const [a, b] = [from[p.source.id]!, s.base[p.source.id]!];
    if (a === b) continue;
    const list = await changedFiles(c.git, p.repo!, a, b);
    if (!list || list.some((f) => s.changed.includes(under(p.sub, f)))) return true;
  }
  return false;
}

/** Самый ранний коммит каждого источника. Кому правки от него мало, говорит `strays`. */
export async function earliest(c: Pick<Ctx, 'git'>, list: readonly Since[], sides: readonly Side[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const p of sides) {
    const at = await Promise.all([...new Set(list.map((s) => s.base[p.source.id]!))].map(async (hash) => ({ hash, depth: await commitDepth(c.git, p.repo!, hash) })));
    out[p.source.id] = at.sort((a, b) => a.depth - b.depth)[0]!.hash;
  }
  return out;
}

/** Собранное и установленное: называем только имя. */
const MADE = /(^|\/)(vendor|third_party|node_modules|generated|dist|build|Pods|\.build)\/|\.(min|generated|gen|pb)\.[a-z]+$|\.(snap|svg|map|csv)$/i;
const readable = (f: string): boolean => !isLockFile(f) && !MADE.test(f);

/** Больше этого правку не разбираем: дешевле и вернее прочитать всё. */
export const DIFF_MAX = 160_000;
/** Столько файлов — уже больше, чем разберёт один разговор. */
export const FILES_MAX = 300;

/** Правка для модели. `named` — изменилось, но показать нечего: собранное, секреты, картинки. */
export interface Diff { text: string; named: string[] }

/** Правка по снимку: модель видит ровно тот код, который проверяем. Секреты прячем в целых файлах: в обрывке ключ не узнать. */
export async function diffOf(c: Reads, m: Material, base: Record<string, string>, changed: readonly string[]): Promise<Diff> {
  const root = join(c.dataDir, 'snapshots');
  await mkdir(root, { recursive: true });
  const temp = await mkdtemp(join(root, 'd-'));
  /** Что удалось показать. Сменился только скрытый ключ — показывать нечего, но файл изменился. */
  const shown = new Set<string>();
  const put = async (side: 'was' | 'now', f: string, text: string): Promise<void> => {
    const to = join(temp, side, f);
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, hideSecrets(text));
  };
  try {
    await Promise.all(['was', 'now', 'raw'].map((d) => mkdir(join(temp, d))));
    for (const [i, p] of m.parts.entries()) {
      const names = changed.flatMap((f) => { const at = sideOf(m.parts, f); return at?.side === p ? [at.name] : []; });
      const raw = join(temp, 'raw', String(i));
      for (const f of await oldFiles(c.git, p.repo!, base[p.source.id]!, names.filter(readable), raw)) { const t = await readText(join(raw, f)); if (t !== null) await put('was', under(p.sub, f), t); }
      const have = new Set(p.snap.files);
      for (const f of names.filter(readable)) {
        const file = under(p.sub, f);
        const now = have.has(f) ? await m.reader.lines(file) : null;
        if (now) await put('now', file, now.join('\n'));
      }
    }
    const parts = (await diffDirs(c.git, temp)).split(/(?:^|\n)diff --git [^\n]*\n/).slice(1).flatMap((t) => {
      const at = t.indexOf('\n@@');
      const head = at < 0 ? t : t.slice(0, at);
      const name = /^\+\+\+ now\/(.*?)\t?$/m.exec(head)?.[1] ?? /^--- was\/(.*?)\t?$/m.exec(head)?.[1];
      if (at < 0 || !name) return [];
      shown.add(name);
      return [`Файл ${name}${head.includes('\n--- /dev/null') ? ' (новый)' : head.includes('\n+++ /dev/null') ? ' (удалён)' : ''}\n${t.slice(at + 1).trimEnd()}`];
    });
    return { text: parts.join('\n'), named: changed.filter((f) => !shown.has(f)) };
  } finally { await removeDir(temp); }
}

/** Примерный размер правки, пока снимка нет: по нему решаем, предлагать ли «Только изменения». */
export async function diffLength(c: Pick<Ctx, 'git'>, sides: readonly Side[], base: Record<string, string>, changed: readonly string[]): Promise<number> {
  const all = await Promise.all(sides.map((p) => diffSize(c.git, p.repo!, base[p.source.id]!, p.head!, changed.flatMap((f) => { const at = sideOf(sides, f); return at?.side === p && readable(at.name) ? [at.name] : []; }))));
  return all.reduce((a, b) => a + b, 0);
}

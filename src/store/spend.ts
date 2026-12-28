import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunRecord } from '../contract/state.ts';
import { savedRuns } from './runs.ts';
import { ID } from './store.ts';

/** Запуски одного героя, которых нет в памяти. `name: null` — имени не узнали. */
export interface Past { id: string; name: string | null; /** Лежит среди удалённых. */ removed?: true; runs: RunRecord[]; /** Прочиталось не всё. */ torn?: true }

const MAX = 60_000_000;
const MAX_ARCHIVE = 500_000_000;
const RUN = '{"list":"runs"';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const codeOf = (e: unknown): string => String((e as NodeJS.ErrnoException | null)?.code ?? 'формат');
const isGone = (e: unknown): boolean => codeOf(e) === 'ENOENT';
/** В тексте ошибки есть путь с номером героя, поэтому в журнал идёт только код. */
const note = (what: string, e: unknown): void => { console.error(`Расход: не прочитано, ${what}:`, codeOf(e)); };

async function check(path: string, max: number): Promise<void> {
  const s = await lstat(path);
  if (!s.isFile() || s.size > max) throw Object.assign(new Error('не файл или слишком большой'), { code: s.isFile() ? 'EFBIG' : 'EFTYPE' });
}

/** Номера героев, чьи файлы лежат в папке. Папки ещё нет — это норма. */
async function idsIn(dir: string, tail: string): Promise<string[]> {
  const names = await readdir(dir).catch((e: unknown) => { if (isGone(e)) return []; throw e; });
  return names.filter((n) => n.endsWith(tail)).map((n) => n.slice(0, -tail.length)).filter((id) => ID.test(id));
}

/** Имя и запуски из файла героя: остальное расходу не нужно, поэтому читаем и вид, который программа больше не проверяет. null — файла уже нет. */
async function heroFile(path: string, id: string): Promise<Past | null> {
  try {
    await check(path, MAX);
    const v = JSON.parse(await readFile(path, 'utf8')) as unknown;
    if (!isObj(v)) throw new Error('не герой');
    const runs = savedRuns(v.runs);
    const whole = v.runs === undefined || (Array.isArray(v.runs) && v.runs.length === runs.length);
    return { id, name: typeof v.name === 'string' && v.name ? v.name.slice(0, 100) : null, runs, ...(whole ? {} : { torn: true as const }) };
  } catch (e) {
    if (isGone(e)) return null;
    note('файл героя', e);
    return { id, name: null, runs: [], torn: true };
  }
}

/** Строки файла по одной. Не `readline`: он ошибку чтения не отдаёт, а роняет ею процесс. */
async function* linesOf(path: string): AsyncGenerator<string> {
  let rest = '';
  for await (const part of createReadStream(path, 'utf8')) {
    const list = (rest + String(part)).split('\n');
    rest = list.pop()!;
    yield* list;
  }
  if (rest) yield rest;
}

/** Архив читаем построчно: за годы он вырастает, а нужны только запуски. */
async function archive(path: string, id: string): Promise<Past | null> {
  const runs: RunRecord[] = [];
  let bad: string[] = [];
  try {
    await check(path, MAX_ARCHIVE);
    for await (const line of linesOf(path)) {
      if (!line.startsWith(RUN)) continue;
      let v: unknown;
      try { v = JSON.parse(line); } catch { v = null; }
      const [run] = savedRuns([isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'list')) : v]);
      if (!run) { bad.push(line); continue; }
      runs.push(run);
      // Оборванную запись дописывают заново следующей строкой: тогда ничего не пропало. Обрыв посреди буквы оставляет в конце знак замены.
      bad = bad.filter((b) => !line.startsWith(b.replace(/\uFFFD+$/, '')));
    }
  } catch (e) {
    if (isGone(e)) return null;
    note('архив', e);
    return { id, name: null, runs, torn: true };
  }
  if (bad.length > 0) note('строка архива', null);
  return { id, name: null, runs, ...(bad.length > 0 ? { torn: true as const } : {}) };
}

/** Прошлые запуски с диска. `known` — герои в памяти: их файлы не читаем. Ничего не чиним и не меняем. */
export async function pastRuns(dir: string, known: ReadonlySet<string>): Promise<Past[]> {
  const out: Past[] = [];
  const each = async (folder: string, tail: string, read: (path: string, id: string) => Promise<Past | null>): Promise<void> => {
    let ids: string[] = [];
    try { ids = await idsIn(join(dir, folder), tail); } catch (e) { note('папка', e); out.push({ id: folder, name: null, runs: [], torn: true }); }
    for (const id of ids) { const p = await read(join(dir, folder, `${id}${tail}`), id); if (p) out.push(p); }
  };
  await each('archive', '.jsonl', archive);
  // Удалённых раньше остальных: герой мог вернуться, пока мы читали.
  await each('removed', '.json', async (path, id) => { const p = await heroFile(path, id); return p && { ...p, removed: true }; });
  await each('heroes', '.json', async (path, id) => (known.has(id) ? null : heroFile(path, id)));
  return out;
}

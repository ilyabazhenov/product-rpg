import { copyFile, readFile, rename } from 'node:fs/promises';
import { appendLines, removeDir, writeSafely } from '../platform/files.ts';

/** `whole` — цел; `mended` — недостающее вернули из копии; `lost` — вернули не всё; `gone` — записей нет ни в файле, ни в копии. */
export type Shape = 'whole' | 'mended' | 'lost' | 'gone';

const bakOf = (path: string): string => `${path}.bak`;
const textOf = (path: string): Promise<string | null> => readFile(path, 'utf8').catch((e: unknown) => { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; });

function isRecord(line: string): boolean {
  try { const v = JSON.parse(line) as unknown; return typeof v === 'object' && v !== null && !Array.isArray(v); } catch { return false; }
}
/** Целые строки и испорченные. Конец без перевода строки — запись, которую оборвали: её повторят, герой ещё держит её у себя. */
function split(text: string): { good: string[]; bad: number } {
  const all = text.split('\n');
  const tail = all.pop()!;
  const good = [...all, ...(isRecord(tail) ? [tail] : [])].filter(isRecord);
  // Оборванную раньше уже дописали целиком следом. Обрыв посреди буквы оставляет в конце знак замены.
  const again = (line: string): boolean => { const start = line.replace(/\uFFFD+$/, ''); return start !== '' && good.some((g) => g.startsWith(start)); };
  return { good, bad: all.filter((l) => l !== '' && !isRecord(l) && !again(l)).length };
}

/** Одна запись — один ключ: у запусков и испытаний есть номер, остальное сверяем целиком. */
function keyOf(line: string): string {
  const v = JSON.parse(line) as { list?: unknown; id?: unknown };
  return typeof v.id === 'string' ? `${String(v.list)}\n${v.id}` : line;
}
/** Отметка о пропаже. Она не даёт говорить о ней при каждом запуске, а «Расход» видит в ней нечитаемый запуск и предупреждает, что сумма неполная. */
const lostMark = (): string => JSON.stringify({ list: 'runs', lost: true, at: new Date().toISOString() });
const isMark = (line: string): boolean => (JSON.parse(line) as { lost?: unknown }).lost === true;

/** Обновить копию. Сначала рядом: оборвись мы посередине, прежняя копия цела. Не вышло — архив уже записан, копия догонит в следующий раз. */
async function refresh(path: string): Promise<void> {
  const tmp = `${bakOf(path)}.tmp`;
  try { await copyFile(path, tmp); await rename(tmp, bakOf(path)); } catch (e) {
    await removeDir(tmp).catch(() => undefined);
    console.error('Копия архива истории не обновлена:', (e as NodeJS.ErrnoException).code ?? 'ошибка');
  }
}

export interface Mending {
  /** Под каким именем отложить испорченный. */
  aside: string;
  /** Сколько записей ушло в архив по счёту героя. Больше нуля — пустой или пропавший архив это потеря. */
  count: number;
  /** Зовём сразу после починки: дальше может случиться сбой, а второй раз пропажу уже не увидеть. */
  tell(shape: Exclude<Shape, 'whole'>): void;
}
/** Сверить архив с копией и вернуть из неё то, чего в нём не хватает. */
export async function mend(path: string, { aside, count, tell }: Mending): Promise<Shape> {
  const main = await textOf(path);
  const m = split(main ?? '');
  let shut = false;
  const copy = await textOf(bakOf(path)).catch((e: unknown) => {
    // Архив цел — копию сделаем новую. Архив испорчен — в копии может лежать недостающее, трогать её нельзя.
    if (m.good.length === 0 || m.bad > 0) throw e;
    shut = true;
    return null;
  });
  const b = split(copy ?? '');
  if (m.good.length + b.good.length + m.bad + b.bad === 0) {
    if (count === 0) return 'whole';
    await writeSafely(path, `${lostMark()}\n`, aside);
    tell('gone');
    return 'gone';
  }
  const [inMain, inCopy] = [new Set(m.good.map(keyOf)), new Set(b.good.map(keyOf))];
  const back = b.good.filter((l) => !inMain.has(keyOf(l)));
  // Испорченная строка могла быть любой: пропажи нет, только если на каждую нашлась целая в другом файле.
  // Одна запись могла распасться и на несколько испорченных строк, поэтому верим и счёту героя: набралось столько же — всё на месте.
  const kept = [...back, ...m.good].filter((l) => !isMark(l)).length;
  const lost = kept < count && (m.bad > back.length || b.bad > m.good.filter((l) => !inCopy.has(keyOf(l))).length);
  if (shut) await rename(bakOf(path), `${aside}.bak`); else if (b.bad > 0) await copyFile(bakOf(path), `${aside}.bak`);
  if (main !== null && back.length === 0 && m.bad === 0 && !lost) {
    if (copy !== main) await refresh(path);
    return 'whole';
  }
  // В копии лежит начало архива, поэтому идём по ней. Разошлась запись с тем же номером — верим архиву.
  const mine = new Map<string, string[]>();
  for (const l of m.good) mine.set(keyOf(l), [...(mine.get(keyOf(l)) ?? []), l]);
  const rows = b.good.flatMap((l) => { const key = keyOf(l); const own = mine.get(key); mine.delete(key); return own ?? (inMain.has(key) ? [] : [l]); });
  await writeSafely(path, [...rows, ...[...mine.values()].flat(), ...(lost ? [lostMark()] : [])].map((l) => `${l}\n`).join(''), aside);
  // Возвращать было нечего: убрали обрывок, записи целы.
  const shape = lost ? 'lost' : back.length > 0 || main === null ? 'mended' : 'whole';
  if (shape !== 'whole') tell(shape);
  await refresh(path);
  return shape;
}

/** Дописать в архив. Испорченный сначала чиним: иначе копия стала бы такой же. */
export async function add(path: string, lines: readonly string[], how: Mending): Promise<Shape> {
  const shape = await mend(path, how);
  await appendLines(path, lines);
  await refresh(path);
  return shape;
}

import { open, readdir, type FileHandle } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { inside } from '../platform/files.ts';
import { buildsIn, sitesIn } from './builds.ts';
import { shippedKeys } from './secrets.ts';
import { looked, measured, plural, type Fact, type FactInput } from './types.ts';

/** Так в ответе названа непрочитанная сборка: её могли собирать как раз в это время, и расчёт попробует ещё раз. */
export const UNREAD = 'готовую сборку прочитать целиком не вышло';
/** Больше не читаем: столько своего кода в сборке не бывает, это уже модели и картинки. */
const LIMIT = 600e6;
const CHUNK = 1 << 20;
/** Кусок захватывает конец прошлого: ключ на границе не разорвётся. */
const OVERLAP = 8_192;
/** Больше файлов в одном архиве не читаем и больше мест не запоминаем: дальше это уже нарочно раздутая сборка. */
const FILES = 50_000;
const HITS = 50;
/** Серверную часть веб-сборки пользователь не получает. */
const SERVER = /(^|\/)(server|functions)(\/|$)/;
const TEXT = /\.(m?js|cjs|html?|json|map|css|txt|plist|ya?ml|toml|ini|cfg|conf|xml|strings|env|py|rb|php|sh|pem|key)$|(^|\/)\.env[^/]*$/i;
/** Чужое внутри сборки: примеры и проверочные ключи библиотек владельцу не принадлежат. */
const ALIEN = /(^|\/)(node_modules|Frameworks|site-packages|_CodeSignature)(\/|$)/;

export interface Shipped { /** Что смотрели; null — готовой сборки рядом нет. */ name: string | null; hits: { kind: string; place: string }[]; /** Часть сборки прочитать не вышло. */ partial: boolean }

/** Ключи в отрезке файла. Читаем кусками: в сборке строки бывают на мегабайты. Отрезок кончился раньше обещанного — ошибка: прочитано не всё. */
async function scan(h: FileHandle, buf: Buffer, name: string, from: number, size: number, add: (kind: string) => void, signal?: AbortSignal): Promise<void> {
  for (let at = 0; at < size; at += CHUNK) {
    if (signal?.aborted) throw new Error('Остановлено');
    const want = Math.min(buf.length, size - at);
    const { bytesRead } = await h.read(buf, 0, want, from + at);
    for (const k of shippedKeys(buf.toString('latin1', 0, bytesRead), name)) add(k);
    if (bytesRead < want) throw new Error('Файл обрывается');
    // Поиск идёт на общем потоке: между кусками отдаём его остальным.
    await new Promise((r) => { setImmediate(r); });
  }
}

interface Packed { files?: Record<string, Packed>; offset?: string; size?: number; unpacked?: boolean }
/** Свои текстовые файлы внутри `app.asar`: где лежат и сколько весят. null — заголовок не разобрать. */
async function asarFiles(h: FileHandle): Promise<{ file: string; at: number; size: number }[] | null> {
  const head = Buffer.alloc(16);
  await h.read(head, 0, 16, 0);
  const [block, length] = [head.readUInt32LE(4), head.readUInt32LE(12)];
  if (length === 0 || length > 64e6 || block < length) return null;
  const json = Buffer.alloc(length);
  await h.read(json, 0, length, 16);
  const out: { file: string; at: number; size: number }[] = [];
  const go = (dir: Packed, path: string): void => {
    for (const [name, f] of Object.entries(dir.files ?? {})) {
      const file = path ? `${path}/${name}` : name;
      if (ALIEN.test(file)) continue;
      if (f.files) go(f, file);
      else if (TEXT.test(file) && !f.unpacked && f.offset !== undefined && f.size) out.push({ file, at: 8 + block + Number(f.offset), size: f.size });
    }
  };
  try {
    const top = JSON.parse(json.toString('utf8')) as Packed;
    if (typeof top.files !== 'object' || top.files === null) return null;
    go(top, '');
  } catch { return null; }
  return out.length <= FILES && out.every((f) => Number.isSafeInteger(f.at) && Number.isSafeInteger(f.size) && f.size > 0) ? out : null;
}

/** Самая новая программа и веб-сборка рядом с проектом. Ничего не запускаем, образы и архивы не открываем, по ссылкам наружу не ходим. */
export async function keysInBuild(x: Pick<FactInput, 'builds' | 'signal'>): Promise<Shipped> {
  for (const project of x.builds ?? []) {
    const { folder, found } = await buildsIn(project);
    const app = found.find((b) => b.app)?.path;
    const roots = [...(app ? [app] : []), ...await sitesIn(project)];
    if (roots.length === 0) continue;
    const hits = new Map<string, { kind: string; place: string }>();
    const buf = Buffer.alloc(CHUNK + OVERLAP);
    let left = LIMIT;
    let partial = false;
    const read = async (path: string, place: string, bin: boolean): Promise<void> => {
      const h = await open(path, 'r');
      try {
        const size = (await h.stat()).size;
        const add = (at: string) => (kind: string): void => { if (hits.size < HITS) hits.set(`${kind} ${at}`, { kind, place: at }); };
        const inner = path.endsWith('.asar') ? await asarFiles(h) : null;
        if (path.endsWith('.asar') && !inner) partial = true;
        for (const f of inner ?? (bin || TEXT.test(path) ? [{ file: '', at: 0, size }] : [])) {
          if ((left -= f.size) < 0) { partial = true; return; }
          await scan(h, buf, f.file || path, f.at, f.size, add(f.file ? `${place}, ${f.file}` : place), x.signal);
        }
      } finally { await h.close(); }
    };
    const walk = async (root: string, dir: string): Promise<void> => {
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => { partial = true; return []; })) {
        const p = join(dir, e.name);
        const at = relative(root, p);
        // Ссылки `readdir` файлами не считает, поэтому наружу они не уведут.
        if (ALIEN.test(at) || (root !== app && SERVER.test(at))) continue;
        if (e.isDirectory()) { if (!/\.app$/.test(e.name)) await walk(root, p); } else if (e.isFile()) {
          const bin = /(^|\/)Contents\/MacOS\//.test(at);
          if (bin || e.name.endsWith('.asar') || TEXT.test(p)) await read(p, relative(folder, p), bin).catch((err: unknown) => { if (x.signal?.aborted) throw err; partial = true; });
        }
      }
    };
    for (const r of roots) if (await inside(folder, relative(folder, r))) await walk(r, r);
    return { name: roots.map((r) => relative(folder, r)).join(', '), hits: [...hits.values()], partial };
  }
  return { name: null, hits: [], partial: false };
}

/** Б1 целиком: история git и то, что получит пользователь. Само значение ключа не называем нигде. */
export function withBuild(git: Fact | null, b: Shipped): Fact | null {
  if (b.hits.length > 0) {
    const bad = git?.verdict === 'no' ? git : null;
    return {
      verdict: 'no', why: `${bad ? `${bad.why}. ` : ''}В готовой сборке ${plural(b.hits.length, 'место, похожее', 'места, похожих', 'мест, похожих')} на ключ владельца: ${[...new Set(b.hits.map((h) => h.kind))].join(', ')}. Его достанет любой, кто скачает программу`,
      evidence: [measured('поиск ключей в готовой сборке', b.hits.slice(0, 8).map((h) => `${h.kind}: ${h.place}`).join('\n')), ...(bad?.evidence ?? [])],
    };
  }
  if (!git || git.verdict !== 'yes') return git;
  // Прочитали не всё — «да» сказать нельзя.
  if (b.partial) return { verdict: 'unknown', why: `${git.why}. Но ${UNREAD}: ${b.name}`, evidence: git.evidence };
  const about = b.name === null ? 'Готовой сборки рядом с проектом нет, её не смотрели' : `В готовой сборке их тоже нет: ${b.name}`;
  return { ...git, why: `${git.why}. ${about}`, evidence: [...git.evidence, ...(b.name ? [looked(b.name)] : [])] };
}

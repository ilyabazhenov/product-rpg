import { posix } from 'node:path';
import { inside, isDirectory, readText, walk } from '../platform/files.ts';
import { run } from '../platform/process.ts';
import { namesIn, objectIn } from './mend.ts';
import { STEP_SEARCH, type Ask } from './types.ts';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]): object =>
  ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } });

export const ANSWER = 'answer';
/** Для человека, который смотрит на ход оценки. Последним: на сам запрос не влияет. */
const WHY = { type: 'string', description: 'Зачем, для человека: 3–8 слов по-русски, начни с глагола. Например: проверяет, можно ли отменить удаление. Без кавычек, кода и найденных значений' };
/** Фраза только для показа: сломалась она — читаем без неё, сам запрос цел. */
export const readArgs = (raw: string): Record<string, unknown> | undefined => objectIn(raw, READ_NAMES) ?? objectIn(raw.replace(/,\s*"why"\s*:[\s\S]*$/, '}'), READ_NAMES);
/** Всё, что может модель. Записи, запуска программ и сети среди них нет. */
export const READ_TOOLS: readonly object[] = [
  tool('list_files', 'Список файлов проекта. Без pattern — все файлы.', { pattern: { type: 'string', description: 'Маска пути: src/**/*.ts или *.md' } }, []),
  tool('search', 'Поиск по содержимому файлов. Возвращает путь, номер строки и строку.', {
    pattern: { type: 'string', description: 'Регулярное выражение (как в grep -E)' }, files: { type: 'string', description: 'Маска пути, где искать: src/**/*.ts' }, ignore_case: { type: 'boolean' }, why: WHY,
  }, ['pattern', 'why']),
  tool('read_file', 'Прочитать файл. Каждая строка начинается с её номера и табуляции: в цитату они не входят.', {
    path: { type: 'string', description: 'Путь от корня проекта' }, from: { type: 'integer', description: 'С какой строки, по умолчанию с первой' }, lines: { type: 'integer', description: 'Сколько строк, по умолчанию 800' }, why: WHY,
  }, ['path', 'why']),
];

const READ_NAMES = namesIn(READ_TOOLS);

/** Второй замок, как у Claude Code: снимок и так делается без этих файлов. */
const CLOSED = /(^|\/)(\.env(\.[^/]*)?|[^/]*\.(pem|p12|key))$/i;
const HITS = 200;
const NAMES = 600;
const LINE = 2_000;

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}… [строка обрезана]` : s);

/** Маска, как её пишут модели: `*` видит и файлы с точкой, папка значит всё внутри, `[id]` бывает и именем папки. */
function fits(dir: string, raw: string): (f: string) => boolean {
  const t = (raw.startsWith(`${dir}/`) ? raw.slice(dir.length) : raw).replace(/^(\.?\/)+/, '').replace(/\/+$/, '');
  if (t === '' || t === '.') return () => true;
  const deep = t.includes('/');
  // Метка перед точкой: сопоставление Node такие имена звёздочкой не берёт.
  const dots = (s: string): string => s.replace(/(^|[/{,])\./g, '$1\u0001.');
  const plain = (s: string): string => s.replace(/\[/g, '\u0002').replace(/\]/g, '\u0003');
  const glob = dots(deep ? t : `**/${t}`);
  const inFolder = (f: string): boolean => (deep ? f === t || f.startsWith(`${t}/`) : `/${f}`.includes(`/${t}/`));
  return (f) => { const name = dots(f); return inFolder(f) || posix.matchesGlob(name, glob) || (/[[\]]/.test(glob) && posix.matchesGlob(plain(name), plain(glob))); };
}

export interface Reader { /** Ответ инструмента не длиннее `max` знаков. */ run(name: string, args: Record<string, unknown>, max: number): Promise<string> }

/** Чтение одной папки. Ошибка — тоже ответ: модель поправится сама. */
export function createReader(dir: string, signal: AbortSignal, onStep?: Ask['onStep']): Reader {
  let all: Promise<string[]> | null = null;
  const names = (): Promise<string[]> => (all ??= walk(dir).then((l) => l.filter((f) => !CLOSED.test(f)).sort()));
  const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

  async function list(args: Record<string, unknown>, max: number): Promise<string> {
    const m = text(args.pattern).slice(0, 200);
    const got = (await names()).filter(m ? fits(dir, m) : () => true);
    if (got.length === 0) return 'Таких файлов нет';
    let out = '';
    let n = 0;
    for (const f of got) { if (n >= NAMES || out.length + f.length > max) break; out += `${f}\n`; n += 1; }
    return n < got.length ? `${out}… показано ${n} из ${got.length}, уточните pattern` : out;
  }

  async function search(args: Record<string, unknown>, max: number): Promise<string> {
    const pattern = typeof args.pattern === 'string' ? args.pattern : '';
    if (!pattern || pattern.length > 500 || pattern.includes('\n')) return 'Ошибка: нужен pattern в одну строку, не длиннее 500 знаков';
    const m = text(args.files).slice(0, 200);
    const ok = m ? fits(dir, m) : () => true;
    onStep?.(STEP_SEARCH, text(args.why));
    const enough = new AbortController();
    const hits: string[] = [];
    let size = 0;
    // Отдельным процессом: тяжёлое выражение модели не подвесит приложение, его можно остановить.
    const r = await run('/usr/bin/grep', ['-rnIE', '--null', ...(args.ignore_case === true ? ['-i'] : []), '-e', pattern, '.'], {
      cwd: dir, env: { PATH: '/usr/bin:/bin', LC_ALL: 'en_US.UTF-8' }, timeoutMs: 20_000, keep: 20_000, signal: AbortSignal.any([signal, enough.signal]),
      onLine: (line, stream) => {
        const zero = line.indexOf('\0');
        if (stream !== 'out' || zero < 0 || enough.signal.aborted) return;
        const file = line.slice(0, zero).replace(/^\.\//, '');
        if (CLOSED.test(file) || !ok(file)) return;
        const hit = `${file}:${cut(line.slice(zero + 1), 300)}`;
        hits.push(hit);
        size += hit.length + 1;
        if (hits.length >= HITS || size > max) enough.abort();
      },
    });
    if (enough.signal.aborted) return `${hits.join('\n')}\n… это не всё: уточните pattern или files`;
    if (r.stopped === 'timeout') return `${hits.join('\n')}\nПоиск не успел закончиться: упростите выражение`;
    if (r.code > 1 && hits.length === 0) return `Ошибка в выражении: ${r.stderr.trim().split('\n')[0]?.slice(0, 200) ?? ''}`;
    return hits.join('\n') || 'Ничего не нашлось';
  }

  async function read(args: Record<string, unknown>, max: number): Promise<string> {
    const asked = text(args.path);
    const path = (asked.startsWith(`${dir}/`) ? asked.slice(dir.length + 1) : asked).replace(/^\.\//, '');
    if (!path) return 'Ошибка: нужен path';
    onStep?.(path, text(args.why));
    const real = path.startsWith('/') ? null : await inside(dir, path);
    if (!real) return `Файла ${path} в проекте нет`;
    if (CLOSED.test(path) || CLOSED.test(real)) return 'Этот файл закрыт: в нём могут быть секреты';
    if (await isDirectory(real)) return `${path} — папка. Посмотрите её через list_files: ${path.replace(/\/$/, '')}/**`;
    const body = await readText(real);
    if (body === null) return `Файл ${path} слишком большой: найдите нужное через search`;
    const lines = body.split(/\r?\n/);
    const whole = (v: unknown, or: number): number => { const n = Math.floor(Number(v ?? or)); return Number.isFinite(n) && n > 0 ? n : or; };
    const from = whole(args.from, 1);
    if (from > lines.length) return `В файле всего ${lines.length} строк`;
    let out = '';
    let n = from;
    for (const end = Math.min(lines.length, from + Math.min(3_000, whole(args.lines, 800)) - 1); n <= end; n += 1) {
      const l = `${n}\t${cut(lines[n - 1]!, LINE)}\n`;
      if (out && out.length + l.length > max) break;
      out += l;
    }
    return n <= lines.length ? `${out}… всего строк ${lines.length}, дальше — from: ${n}` : out;
  }

  return {
    async run(name, args, max) {
      try {
        if (name === 'list_files') return await list(args, max);
        if (name === 'search') return await search(args, max);
        if (name === 'read_file') return await read(args, max);
        return `Инструмента ${name.slice(0, 60)} нет. Есть list_files, search, read_file и ${ANSWER}`;
      } catch (e) {
        if (signal.aborted) throw e;
        return `Ошибка: ${e instanceof Error ? e.message.slice(0, 200) : 'не получилось'}`;
      }
    },
  };
}

type Schema = Record<string, unknown>;
const parse = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };

/**
 * Ответ модели по форме. Мелочи поправляем: список строкой, число строкой, пропущенное необязательное поле.
 * Чего не хватает по делу — в `bad`, это увидит модель.
 */
export function fit(v: unknown, s: Schema, bad: string[], at = ''): unknown {
  const types = (Array.isArray(s.type) ? s.type : [s.type]) as unknown[];
  const deep = types.includes('object') || types.includes('array');
  let x = v;
  if (typeof x === 'string') {
    if (types.includes('null') && /^(null|none)?$/i.test(x.trim())) return null;
    if (deep || !types.includes('string')) x = parse(x) ?? x;
  }
  if (x === null && types.includes('null')) return null;
  if (types.includes('object')) {
    if (!isObj(x)) { bad.push(`${at || 'ответ'}: нужен объект`); return x; }
    const props = (s.properties ?? {}) as Record<string, Schema>;
    const out: Record<string, unknown> = {};
    for (const [k, p] of Object.entries(props)) {
      const kinds = (Array.isArray(p.type) ? p.type : [p.type]) as unknown[];
      const where = at ? `${at}.${k}` : k;
      if (x[k] === undefined) {
        if (kinds.includes('null')) out[k] = null;
        else if (!at || kinds.includes('string')) bad.push(`${where}: поле пропущено`);
        else out[k] = kinds.includes('array') ? [] : false;
      } else out[k] = fit(x[k], p, bad, where);
    }
    return out;
  }
  if (types.includes('array')) {
    if (!Array.isArray(x)) { bad.push(`${at}: нужен список`); return x; }
    return x.map((y, i) => fit(y, (s.items ?? {}) as Schema, bad, `${at}[${i}]`));
  }
  if (types.includes('string') && typeof x !== 'string') { if (typeof x === 'number' || typeof x === 'boolean') return String(x); bad.push(`${at}: нужна строка`); }
  if (Array.isArray(s.enum) && !s.enum.includes(x)) bad.push(`${at}: только ${s.enum.join(', ')}`);
  return x;
}

/** Ответ, который модель написала текстом, а не инструментом. */
export function jsonIn(text: string, names: ReadonlySet<string>): unknown {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  return a >= 0 && b > a ? objectIn(t.slice(a, b + 1), names) : undefined;
}

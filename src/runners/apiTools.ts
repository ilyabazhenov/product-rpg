import { posix } from 'node:path';
import { pick } from '../lang/index.ts';
import { inside, isDirectory, readText, walk } from '../platform/files.ts';
import { run } from '../platform/process.ts';
import { namesIn, objectIn } from './mend.ts';
import { NO_LOOKS, STEP_SEARCH, type Ask, type Looks } from './types.ts';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parse = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]): object =>
  ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } });

export const ANSWER = 'answer';
/** Для человека, который смотрит на ход оценки. Последним: на сам запрос не влияет. */
const WHY = { type: 'string', description: `Зачем, для человека: 3–8 слов ${pick({ ru: 'по-русски', en: 'по-английски' })}, начни с глагола. Например: ${pick({ ru: 'проверяет, можно ли отменить удаление', en: 'checks whether a deletion can be undone' })}. Без кавычек, кода и найденных значений` };
/** Фраза только для показа: сломалась она — читаем без неё, сам запрос цел. */
export const readArgs = (raw: string): Record<string, unknown> | undefined => objectIn(raw, READ_NAMES) ?? objectIn(raw.replace(/,\s*"why"\s*:[\s\S]*$/, '}'), READ_NAMES);
/** Больше соседних строк — уже чтение файла. */
const AROUND = 10;
const PLACES = 10;
/** Всё, что может модель. Записи, запуска программ и сети среди них нет. */
export const READ_TOOLS: readonly object[] = [
  tool('list_files', 'Список файлов проекта. Без pattern — все файлы.', { pattern: { type: 'string', description: 'Маска пути: src/**/*.ts или *.md' } }, []),
  tool('search', 'Поиск по содержимому файлов. Возвращает путь, номер строки и строку. С context — и соседние строки: путь стоит строкой над группой, у найденной строки после номера двоеточие, у соседней дефис, затем табуляция; … — пропуск. В цитату номер и знак не входят, через пропуск не цитируй.', {
    pattern: { type: 'string', description: 'Регулярное выражение (как в grep -E)' }, files: { type: 'string', description: 'Маска пути, где искать: src/**/*.ts' }, ignore_case: { type: 'boolean' },
    context: { type: 'integer', description: `Сколько соседних строк показать сверху и снизу, до ${AROUND}. Проси, когда по одной строке не понять. Для полного списка мест ищи без context` }, why: WHY,
  }, ['pattern', 'why']),
  tool('read_file', 'Прочитать одно или несколько мест сразу: разные файлы или разные куски одного. Каждая строка начинается с её номера и табуляции: в цитату они не входят.', {
    places: {
      type: 'array', description: `Что прочитать, до ${PLACES} мест. Знаешь несколько нужных мест — проси их одним вызовом`,
      items: {
        type: 'object', required: ['path'], additionalProperties: false,
        properties: { path: { type: 'string', description: 'Путь от корня проекта' }, from: { type: 'integer', description: 'С какой строки, по умолчанию с первой' }, lines: { type: 'integer', description: 'Сколько строк, по умолчанию 800' } },
      },
    }, why: WHY,
  }, ['places', 'why']),
];

const READ_NAMES = namesIn(READ_TOOLS);

/** Второй замок, как у Claude Code: снимок и так делается без этих файлов. */
const CLOSED = /(^|\/)(\.env(\.[^/]*)?|[^/]*\.(pem|p12|key))$/i;
const HITS = 200;
const NAMES = 600;
const LINE = 2_000;

/** Имя из кода, а не слово: `deleteMeeting`, `save_all`, `stop\\(`. Имя с одной заглавной (`Keychain`) от слова не отличить: его не считаем. */
const NAME = /^(?=\w*(?:[a-z][A-Z]|_)|\w+\()[A-Za-z_$][\w$]*\(?$/;
/** Ищут использования: каждый вариант — имя, перед ним могут быть точка, граница слова или `func`. */
const isNamed = (pattern: string): boolean => pattern.replace(/^\((?:\?:)?(.*)\)$/, '$1').split('|')
  .every((p) => NAME.test(p.replace(/^(?:\\b|\\\.|(?:func|function|def|class|const)(?: |\\s[+*]?))+/, '').replace(/(?:\\s\*)?\\?\($/, '(').replace(/\\b$/, '')));
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const whole = (v: unknown, or: number): number => { const n = Math.floor(Number(v ?? or)); return Number.isFinite(n) && n > 0 ? n : or; };
const aroundOf = (args: Record<string, unknown>): number => Math.min(AROUND, whole(args.context, 0));
/** Путь вместе со строками: `src/a.ts:10-20`. */
const SPAN = /^(.+?):(\d+)(?:-(\d+))?$/;
function placeOf(p: Record<string, unknown>): Record<string, unknown> {
  const m = SPAN.exec(text(p.path));
  return m ? { from: m[2], ...(m[3] ? { lines: Number(m[3]) - Number(m[2]) + 1 } : {}), ...p, path: m[1] } : p;
}
/** Места для чтения; пусто — список не разобрать. Модели пишут и список строкой, и одни пути, и одно место без списка. */
function placesOf(args: Record<string, unknown>): Record<string, unknown>[] {
  const v = args.places ?? args.path;
  const read = typeof v === 'string' ? parse(v) ?? v : v;
  // Папка `[id]` в начале пути — не список.
  if (typeof read === 'string' && /^\s*(?:\[\s*["'{]|\{\s*["'])/.test(read)) return [];
  const same = args.places === undefined ? args : {};
  const list = (Array.isArray(read) ? read : [read]).flatMap((p: unknown) => (isObj(p) ? [{ path: args.path, ...p }] : typeof p === 'string' && p.trim() ? [{ ...same, path: p }] : []));
  return (list.length > 0 ? list : [args]).map(placeOf);
}
/** Во сколько обычных вызовов обходится этот: места одним вызовом получают столько же места, сколько порознь. */
export const weightOf = (name: string, args: Record<string, unknown> | undefined): number => (name === 'read_file' && args ? Math.max(1, Math.min(PLACES, placesOf(args).length)) : 1);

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

export interface Reader { /** Ответ инструмента не длиннее `max` знаков. */ run(name: string, args: Record<string, unknown>, max: number): Promise<string>; /** Чем пользовались. */ looks(): Looks }
/** Какие строки каких файлов модель уже видела в этом разговоре. */
export type Lines = Map<string, Set<string>>;

/** Чтение одной папки. Ошибка — тоже ответ: модель поправится сама. */
export function createReader(dir: string, signal: AbortSignal, onStep?: Ask['onStep'], known: Lines = new Map()): Reader {
  let all: Promise<string[]> | null = null;
  const names = (): Promise<string[]> => (all ??= walk(dir).then((l) => l.filter((f) => !CLOSED.test(f)).sort()));

  const looks: Looks = { ...NO_LOOKS };
  /** Сколько строк прочитано и сколько из них модель уже видела. */
  const tally = (path: string, got: string): string => {
    const seen = known.get(path) ?? new Set();
    known.set(path, seen);
    for (const [, n] of got.matchAll(/^(\d+)\t/gm)) { looks.lines += 1; if (seen.has(n!)) looks.again += 1; else seen.add(n!); }
    return got;
  };

  const pathOf = (p: Record<string, unknown>): string => { const asked = text(p.path); return (asked.startsWith(`${dir}/`) ? asked.slice(dir.length + 1) : asked).replace(/^\.\//, ''); };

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
    const around = aroundOf(args);
    const hits: string[] = [];
    let found = 0;
    let size = 0;
    let last = { file: '', line: 0 };
    const add = (s: string): void => { hits.push(s); size += s.length + 1; };
    // Отдельным процессом: тяжёлое выражение модели не подвесит приложение, его можно остановить.
    const r = await run('/usr/bin/grep', ['-rnIE', '--null', ...(args.ignore_case === true ? ['-i'] : []), ...(around ? ['-C', String(around)] : []), '-e', pattern, '.'], {
      cwd: dir, env: { PATH: '/usr/bin:/bin', LC_ALL: 'en_US.UTF-8' }, timeoutMs: 20_000, keep: 20_000, signal: AbortSignal.any([signal, enough.signal]),
      onLine: (line, stream) => {
        const zero = line.indexOf('\0');
        if (stream !== 'out' || zero < 0 || enough.signal.aborted) return;
        const file = line.slice(0, zero).replace(/^\.\//, '');
        if (CLOSED.test(file) || !ok(file)) return;
        const row = cut(line.slice(zero + 1), 300);
        if (around) {
          // С соседями строк много: путь называем один раз, разрыв отмечаем.
          const [head, n = '0', sign] = /^(\d+)([:-])/.exec(row) ?? [''];
          if (file !== last.file) add(`${hits.length ? '\n' : ''}${file}`); else if (Number(n) > last.line + 1) add('…');
          last = { file, line: Number(n) };
          add(`${head}\t${row.slice(head.length)}`);
          if (sign === ':') found += 1;
        } else { add(`${file}:${row}`); found += 1; }
        if (found >= HITS || size > max) enough.abort();
      },
    });
    if (enough.signal.aborted) return `${hits.join('\n')}\n… это не всё: уточните pattern или files`;
    if (r.stopped === 'timeout') return `${hits.join('\n')}\nПоиск не успел закончиться: упростите выражение`;
    if (r.code > 1 && hits.length === 0) return `Ошибка в выражении: ${r.stderr.trim().split('\n')[0]?.slice(0, 200) ?? ''}`;
    return hits.join('\n') || 'Ничего не нашлось';
  }

  /** Несколько мест одним ответом: чего не взяли короткие, достаётся длинным, в каком бы порядке их ни просили. */
  async function read(args: Record<string, unknown>, max: number): Promise<string> {
    const all = placesOf(args);
    if (all.length === 0) return 'Ошибка: places — нужен список мест, например [{"path":"src/a.ts","from":10,"lines":40}]';
    const list = all.slice(0, PLACES);
    const titles = list.map((p) => pathOf(p).slice(0, 300));
    for (const n of titles) if (n) onStep?.(n, text(args.why));
    if (all.length === 1) return tally(titles[0]!, await readOne(list[0]!, max));
    const full = await Promise.all(list.map((p) => readOne(p, max)));
    let left = max - titles.join('').length;
    let share = Infinity;
    for (const [i, n] of full.map((t) => t.length).sort((x, y) => x - y).entries()) {
      if (n > left / (list.length - i)) { share = Math.floor(left / (list.length - i)); break; }
      left -= n;
    }
    const got = (await Promise.all(list.map((p, i) => (full[i]!.length > share ? readOne(p, share) : full[i]!)))).map((t, i) => tally(titles[i]!, t));
    const late = all.slice(PLACES).map((p) => pathOf(p).slice(0, 100));
    return got.map((t, i) => `=== ${titles[i] || 'место без path'}\n${t.trimEnd()}\n`).join('\n') + (late.length ? `\n… за раз не больше ${PLACES} мест, прочитай отдельно: ${late.slice(0, 20).join(', ')}` : '');
  }

  async function readOne(args: Record<string, unknown>, max: number): Promise<string> {
    const path = pathOf(args);
    if (!path) return 'Ошибка: нужен path';
    const real = path.startsWith('/') ? null : await inside(dir, path);
    if (!real) return `Файла ${path} в проекте нет`;
    if (CLOSED.test(path) || CLOSED.test(real)) return 'Этот файл закрыт: в нём могут быть секреты';
    if (await isDirectory(real)) return `${path} — папка. Посмотрите её через list_files: ${path.replace(/\/$/, '')}/**`;
    const body = await readText(real);
    if (body === null) return `Файл ${path} слишком большой: найдите нужное через search`;
    const lines = body.split(/\r?\n/);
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
        if (name === 'search') {
          looks.searches += 1;
          if (aroundOf(args) > 0) looks.around += 1;
          if (typeof args.pattern === 'string' && isNamed(args.pattern)) looks.named += 1;
          const got = await search(args, max);
          looks.found += got.length;
          return got;
        }
        if (name === 'read_file') {
          looks.reads += 1;
          looks.places += placesOf(args).length;
          const got = await read(args, max);
          looks.text += got.length;
          return got;
        }
        return `Инструмента ${name.slice(0, 60)} нет. Есть list_files, search, read_file и ${ANSWER}`;
      } catch (e) {
        if (signal.aborted) throw e;
        return `Ошибка: ${e instanceof Error ? e.message.slice(0, 200) : 'не получилось'}`;
      }
    },
    looks: () => ({ ...looks }),
  };
}

type Schema = Record<string, unknown>;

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

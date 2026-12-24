import { join } from 'node:path';
import { isOwnCode, isTest } from '../core/files.ts';
import { readText } from '../platform/files.ts';
import { hideSecrets } from './secrets.ts';
import type { FactInput } from './types.ts';

/** Где чужое значение может навредить. Порядок — порядок просмотра: сначала то, что опаснее. */
export const DANGERS = ['запуск команды', 'запрос к базе', 'вставка разметки или кода', 'удаление файла', 'запись файла'] as const;
export type DangerKind = (typeof DANGERS)[number];
/** Одно место: файл и вид опасности. Строк в нём бывает несколько. */
export interface Danger { file: string; kind: DangerKind; rows: { line: number; text: string }[]; /** Всего строк: показываем не больше `ROWS`. */ total: number }

/** Все значения вписаны в код: подставить сюда нечего. */
const FIXED = String.raw`(?!\s*(?:'[^'$]*'|"[^"$\\#]*"|${'`[^`$]*`'})\s*\))`;
/** Вызов по имени, но не метод другого объекта и не объявление функции. */
const call = (names: string): RegExp => new RegExp(String.raw`(?<![.\w]|function |func |def |fn )(?:${names})\(${FIXED}`);
/** То же, но и как метод: `fs.rm(…)`, `fsp.writeFile(…)`. */
const method = (names: string): RegExp => new RegExp(String.raw`(?<!\w|function |func |def |fn )(?:${names})\(${FIXED}`);

const MARKUP: readonly RegExp[] = [
  /\.(?:innerHTML|outerHTML)\s*\+?=(?!=)|insertAdjacentHTML\(|dangerouslySetInnerHTML|\bv-html\b|\{@html\b|\bset:html\b|bypassSecurityTrust\w+\(/,
  /\bnew Function\(|(?<![\w.])eval\(|document\.write(?:ln)?\(|\bloadHTMLString\(|\bevaluateJavaScript\(|\bexecuteJavaScript\(|template\.HTML\(|mark_safe\(|\.html_safe\b|\bHtml\.Raw\(/,
];
/** Вывод без экранирования в шаблонах страниц. */
const RAW_OUTPUT = /\{\{\{|<%-|<%==|\{!!|\|\s*(?:safe|raw)\b|\braw\(/;
const FINDERS: Readonly<Record<Exclude<DangerKind, 'запрос к базе'>, readonly RegExp[]>> = {
  'запуск команды': [
    call('spawn|spawnSync|execAsync|execFileAsync|execPromise|execFile|execFileSync|execSync|exec|fork|execa|execaSync|system|popen|shell_exec|passthru|proc_open'),
    /\b(?:child_process|childProcess|cp|pty|nodePty|Bun)\.(?:spawn|exec|fork)\w*\(|\bshell:\s*true\b|['"`]\/bin\/(?:ba|z|da)?sh['"`]/,
    /(?<![\w.])Process\(\)|(?<![\w.])Process\.run\(|\bNSAppleScript\(|\bNSUserAppleScriptTask\(|\bNSWorkspace\.shared\.open\(|\bshell\.open(?:External|Path)\(/,
    /\bsubprocess\.\w+\(|\bos\.(?:system|popen|exec\w+)\(|\bexec\.Command(?:Context)?\(|\bCommand::new\(|\.getRuntime\(\)\.exec\(|\bnew ProcessBuilder\(|\bProcess\.Start\(/,
  ],
  'вставка разметки или кода': MARKUP,
  'удаление файла': [
    method('rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync|rimraf|remove_file|remove_dir_all'),
    /\.(?:removeItem|trashItem)\((?:at|atPath)\b|\bshutil\.rmtree\(|\bos\.(?:remove|unlink|rmdir|RemoveAll|Remove)\(|\bFileUtils\.rm\w*\(|\bFile\.Delete\(/,
  ],
  'запись файла': [
    method('writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|rename|renameSync|copyFile|copyFileSync|cp|cpSync|symlink|file_put_contents|move_uploaded_file'),
    /\.write\((?:to|toFile):|\.write_(?:text|bytes)\(|\bcreateFile\(atPath:|\.(?:moveItem|copyItem|replaceItemAt|createSymbolicLink)\(|\bos\.(?:WriteFile|Create|OpenFile|Rename)\(|\bshutil\.(?:copy\w*|move)\(|\bFile\.Write\w+\(|\bfs::(?:write|rename|copy)\(/,
    /\bopen\(.{1,200}?,\s*(?:mode\s*=\s*)?['"][wax]\+?b?\+?['"]/,
  ],
};

const SQL = /\b(?:select\s.{1,200}?\sfrom|insert\s+(?:or\s+\w+\s+)?into|update\s.{1,100}?\sset|delete\s+from|(?:create|drop|alter)\s+table|pragma\s)|\b(?:queryRawUnsafe|executeRawUnsafe)\(/i;
/** Начало запроса, который продолжается на следующих строках. */
const SQL_HEAD = /(?:`|""")\s*(?:select|insert|update|delete|with|alter|drop|create)\b/i;
const GLUED = /\$\{|#\{|\$"|"[^"]*\$\w|Sprintf\(|["'`]\s*\+\s*$|\\\(|["'`]\s*[+.]\s*[\w$(]|[\w)]\s*\+\s*["'`]|\bf["']|["']\s*%\s*[\w(]|\.format\(|RawUnsafe\(/;
/** Запрос в несколько строк смотрим не дальше. */
const AHEAD = 12;

const PAGE = /\.(html?|ejs|erb|twig|hbs|handlebars|mustache|njk|astro|liquid|cshtml|razor|jinja2?|j2|leaf|tmpl|gohtml)$/i;
const MADE = /(^|\/)(vendor|third_party|node_modules|generated|dist|build|docs?|examples?|bench|scripts?|Pods|\.build|mockups?|prototypes?|coverage)\/|\.min\.[a-z]+$/i;
/** Хвост очень длинной строки не разбираем. */
const LINE = 2000;
const ROWS = 12;
const isPage = (f: string): boolean => (PAGE.test(f) || /\.blade\.php$/i.test(f)) && !isTest(f) && !MADE.test(f);
/** Где программа ищет опасные места: свой код и шаблоны страниц. */
export const isSource = (f: string): boolean => isOwnCode(f) || isPage(f);
const COMMENT = /^(?:\/\/|\/?\*|<!--)/;
/** В JavaScript с решётки начинается приватное поле, а не комментарий. */
const HASH = /\.(py|rb|sh|php|ex|exs|pl|r)$/i;

/** Строка запроса, склеенная с чем-то ещё: сразу или на следующих строках того же текста. */
function gluedQuery(lines: readonly string[], i: number): boolean {
  const l = lines[i]!.slice(0, LINE);
  if (SQL.test(l) && GLUED.test(l)) return true;
  // Кавычка открыта и на этой строке не закрыта; сам запрос начинается здесь или строкой ниже.
  const python = /\b[rb]?f"""/i.test(l);
  const quote = ['`', '"""'].find((q) => l.split(q).length % 2 === 0);
  if (!quote || !SQL_HEAD.test(l.trimEnd().endsWith(quote) ? `${quote}${(lines[i + 1] ?? '').slice(0, LINE)}` : l)) return false;
  for (let n = i; n < Math.min(lines.length, i + AHEAD); n += 1) {
    const row = lines[n]!.slice(0, LINE);
    const end = n === i ? -1 : row.indexOf(quote);
    if ((python ? /\{\w/ : /\$\{|\\\(|#\{/).test(end < 0 ? row : row.slice(0, end))) return true;
    if (end >= 0) return false;
  }
  return false;
}

/** Сначала опаснее: до последних мест модель может не дойти. */
export const inOrder = (l: readonly Danger[]): Danger[] => [...l].sort((a, b) => DANGERS.indexOf(a.kind) - DANGERS.indexOf(b.kind) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

/**
 * Места, где чужое значение может стать командой, запросом, разметкой или путём. Находим по образцам: незнакомую библиотеку не увидим.
 * Чтение файлов сюда не входит: таких мест в разы больше.
 */
export async function dangers(x: Pick<FactInput, 'dir' | 'files' | 'signal'>): Promise<Danger[]> {
  const out: Danger[] = [];
  for (const file of x.files) {
    const page = isPage(file);
    if (!page && !isOwnCode(file)) continue;
    x.signal?.throwIfAborted();
    const text = await readText(join(x.dir, file));
    if (text === null) continue;
    const found = new Map<DangerKind, Danger>();
    const lines = text.split('\n');
    for (const [i, raw] of lines.entries()) {
      if (COMMENT.test(raw.trimStart()) || (HASH.test(file) && raw.trimStart().startsWith('#'))) continue;
      const l = raw.slice(0, LINE);
      const kinds = DANGERS.filter((k) => (k === 'запрос к базе' ? !page && gluedQuery(lines, i)
        : page && k !== 'вставка разметки или кода' ? false : FINDERS[k].some((re) => re.test(l)) || (page && RAW_OUTPUT.test(l))));
      for (const kind of kinds) {
        const one = found.get(kind) ?? { file, kind, rows: [], total: 0 };
        found.set(kind, one);
        one.total += 1;
        // Сначала прячем, потом режем: половину ключа уже не узнать.
        if (one.rows.length < ROWS) one.rows.push({ line: i + 1, text: hideSecrets(raw.trim().slice(0, 20_000)).slice(0, 160) });
      }
    }
    out.push(...found.values());
  }
  return inOrder(out);
}

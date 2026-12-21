import { join } from 'node:path';
import { isOwnCode, isTest } from '../core/files.ts';
import { readText } from '../platform/files.ts';
import { found, looked, plural, type Fact, type FactInput } from './types.ts';

/** Домашняя папка в трёх системах: имя и что идёт за ним. */
const HOME = /(?:(?<![\w.~}@#-])(\/(?:Users|home)\/)|\b[A-Z]:\\{1,2}Users\\{1,2})([\p{L}\p{N}_][\p{L}\p{N}_.-]*)(?:\/([\p{L}\p{N}_.-]+))?/gu;
/** Так называют папки на диске, а не страницы сайта. */
const ON_DISK = /^(projects?|src|code|dev|develop(ment)?|work(space)?s?|repos?|git(hub)?|documents|desktop|downloads|library|applications|pictures|movies|music|go|bin|venvs?|miniconda3?|anaconda3?|\.[\w-]+)$/i;
/** Имена из примеров, общие папки и пользователи контейнеров и серверов сборки. */
const NOBODY = /^(you|user|users?name|me|name|someone|somebody|example|test|foo|bar|demo|admin|guest|alice|bob|john|jane|shared|public|default|runner|app|node|ubuntu|vscode|circleci|linuxbrew|имя|пользователь)$/i;
/** Настройки сборки и запуска: путь автора в них ломает сборку у других. */
const CONFIG = /(^|\/)(package\.json|tsconfig[\w.-]*\.json|[\w.-]*\.(config\.[cm]?[jt]s|ya?ml|toml|plist|xcconfig|pbxproj|entitlements|sh|gradle|cmake)|Makefile|Dockerfile|\.env\.example)$/;

/** Придуманные данные для показа и проверок. */
const MADE_UP = /(^|\/)[\w.-]*(mock|fake|stub|fixture|sample)[\w.-]*(\/|$)/i;

/** Путь автора точно, похоже на него или нет: `/home/feed` в коде бывает и страницей сайта, а в настройках сборки — нет. */
function pathIn(text: string, config: boolean): 'sure' | 'maybe' | null {
  let maybe = false;
  for (const [, unix, name, next] of text.matchAll(HOME)) {
    if (NOBODY.test(name!)) continue;
    if (!unix || (next && (unix === '/Users/' || (config && ON_DISK.test(next))))) return 'sure';
    maybe ||= unix === '/Users/' || next !== undefined;
  }
  return maybe ? 'maybe' : null;
}

const HASH = /(^|\/)(Makefile|Dockerfile)$|\.(py|rb|sh|ya?ml|toml|cmake|example)$/i;
/** Текст файла без комментариев: комментарии ничего не открывают. Строки остаются на своих местах. */
function uncommented(file: string, text: string): string[] {
  if (HASH.test(file)) return text.split('\n').map((l) => l.replace(/(^|\s)#.*$/, ''));
  return text.replace(/\/\*[\s\S]*?(\*\/|$(?![\s\S]))|<!--[\s\S]*?(-->|$(?![\s\S]))/g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n').map((l) => l.replace(/(^|[\s;{}),])\/\/.*$/, '$1'));
}

const ours = (f: string): boolean => !MADE_UP.test(f) && (isOwnCode(f) || (CONFIG.test(f) && !isTest(f) && !/(^|\/)(docs?|examples?|prototypes?|node_modules|\.claude)\//.test(f)));

/** Пути с компьютера автора в коде и настройках сборки. Комментарии не в счёт: они ничего не открывают. */
export async function homePaths(x: FactInput): Promise<Fact | null> {
  const files = x.files.filter(ours);
  if (files.length === 0) return null;
  const hits: { file: string; line: number; text: string }[] = [];
  let maybe = false;
  for (const file of files) {
    const t = await readText(join(x.dir, file));
    if (t === null) continue;
    const clean = uncommented(file, t);
    t.split('\n').forEach((text, i) => {
      if (text.length > 4000) return;
      const kind = pathIn(clean[i] ?? '', CONFIG.test(file));
      if (kind === 'sure') hits.push({ file, line: i + 1, text });
      maybe ||= kind === 'maybe';
    });
  }
  // Путь это или страница сайта, по одной строке не решить: пусть посмотрит исполнитель.
  if (hits.length === 0 && maybe) return null;
  if (hits.length === 0) return { verdict: 'yes', why: `В коде и настройках нет путей с чужого компьютера: просмотрено ${plural(files.length, 'файл', 'файла', 'файлов')}`, evidence: [looked('код и настройки сборки: /Users/…, /home/…, C:\\Users\\…')] };
  const where = [...new Set(hits.map((h) => h.file))];
  return {
    verdict: 'no', why: `На другом компьютере не сработает: ${plural(hits.length, 'путь', 'пути', 'путей')} с компьютера автора, например в ${where.slice(0, 2).join(' и ')}`,
    evidence: hits.slice(0, 6).map((h) => found(h.file, h.text, h.line)),
  };
}

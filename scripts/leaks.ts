/**
 * Проверка на утечки перед коммитом: ключи, токены, пароли, личные данные.
 * `leaks.ts` — то, что готово к коммиту; `--all` — все файлы под git; `--message <файл>` — текст коммита.
 * Значение не печатаем: только вид и место.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { kindName, secretIn } from '../src/facts/secrets.ts';

/** Метка в строке с заведомо выдуманным значением. */
const OK = 'leak-ok';
/** Чего нет в проверке Б1: там ложная тревога дороже, здесь дороже пропуск. */
const TOKENS: [string, RegExp][] = [
  ['токен GitLab', /\bglpat-[\w-]{20,}/],
  ['токен npm', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['токен Hugging Face', /\bhf_[A-Za-z0-9]{30,}/],
  ['ключ SendGrid', /\bSG\.[\w-]{16,}\.[\w-]{16,}/],
  ['токен Docker', /\bdckr_pat_[\w-]{20,}/],
  ['токен Slack', /\bxapp-\d-[\w-]{20,}/],
  ['токен Яндекса', /\by[0-3]_[\w-]{40,}/],
  ['токен JWT', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/],
  ['ключ xAI', /\bxai-[A-Za-z0-9]{30,}/],
  ['ключ Groq', /\bgsk_[A-Za-z0-9]{30,}/],
  ['ключ Google', /\b(?:ya29\.|AQ\.)[\w-]{30,}/],
  ['ключ AWS', /\bASIA[0-9A-Z]{16}\b/],
  ['адрес вебхука Slack', /hooks\.slack\.com\/services\/T\w+\/B\w+\/\w{16,}/],
  ['закрытый ключ', /-----BEGIN PGP PRIVATE KEY BLOC[K]-----/],
];
/** Короткая приставка: в двоичных данных совпала бы случайно. */
const HEADER: [string, RegExp][] = [
  ['токен в заголовке', /\b(?:Bearer|Basic)\s+(?=[\w+/=.-]*\d)[\w+/=.-]{20,}/],
];
const NAMED = /(?:password|passwd|(?<!by|com|sur|tres)pass|pwd|пароль|secret|token|api_?key|private_?key|access_?key)[A-Za-z0-9_]{0,20}["'`]?(?:\s*:\s*\w{1,20}\??(?=\s*=)|\s+string(?=\s*=))?\s*(?::=|=|:)\s*(["'`]?)([^\s"'`,;]{8,})\1/giu;
const DUMMY = /example|fake|dummy|placeholder|redacted|change[-_]?me|replace[-_]?me|your[-_]|xxxx|\*\*\*|\$[{(]|\{\{|\(\)|^\$[A-Za-z_]\w*$|^<.*>$|^\[.*\]$|^process\.|^[a-z]+\d{0,2}(?:-[a-z]+\d{0,2})+$/i;
/** Здесь значения пишут без кавычек; в коде без кавычек стоит имя переменной. */
const BARE = /(^|\/)\.(env[^/]*|npmrc)$|\.(env|ya?ml|toml|ini|conf|cfg|properties|sh|md|txt)$/i;
// Без проверки слева перебор на длинной строке растёт квадратом.
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})\b/g;
/** Не адреса людей: служебные, учебные и имена файлов вроде `icon@2x.png`. */
const NOBODY = /^(git|noreply|no-reply)@|@(users\.noreply\.github\.com|(.*\.)?example\.(com|org|net)|.*\.(test|example|invalid|local|png|jpe?g|webp|svg|gif|icns|css|js|ts))$/i;
const PHONE = /(?<![\w.+])(?:\+\d{1,3}[\s.-]?\(?\d{3}\)?[\s.-]?|8[\s-]?\(\d{3}\)[\s-]?|8[\s-]\d{3}[\s-])\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\w|\.\d)/;
const CARD = /(?<![\w.-])\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?![\w-]|\.\d)/g;
/** Перед версией стоит `Chrome/`, `v` или `version`. */
const IP = /(?<![\w.-]|[A-Za-z]\/|ersion\W{1,4})(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w-]|\.\d)/g;
const OPEN_IP = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|192\.0\.2|198\.51\.100|203\.0\.113|22[4-9]|2[3-5]\d)\.|^(8\.8\.[48]\.[48]|1\.[01]\.[01]\.1)$/;
const SECRET_FILE = /(^|\/)(\.env(\.(?!example$|sample$|template$|dist$)[^/]+)?|(?!example|sample|template)[^/]+\.env|\.envrc|\.pgpass|\.htpasswd|\.aws\/credentials|keys\.json|credentials[^/]*\.json|service-?account[^/]*\.json|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|[^/]+\.(pem|p12|pfx|p8|key|ppk|jks|keystore|keychain(-db)?|mobileprovision|sqlite3?|db))$/i;
/** Длинные числа, версии и почта авторов библиотек здесь обычное дело. */
const NOISY = /(^|\/)package-lock\.json$|\.svg$/;

const luhn = (s: string): boolean => [...s].reverse().reduce((a, c, i) => a + (i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][+c]! : +c), 0) % 10 === 0;
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface Private { words: RegExp[]; paths: string[] }
/** Свои слова лежат в `.git/info/private-words`: сам список тоже личный и в репозиторий не попадает. */
export function parsePrivate(text: string, user = ''): Private {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  // «Мой продукт» найдёт и `мой-продукт`, и `МойПродукт`.
  const words = lines.filter((l) => !l.startsWith('path:')).map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.split(/[\s_-]+/).map(esc).join('[\\s_-]*')}`, 'iu'));
  if (user) words.push(new RegExp(`[/\\\\](?:Users|home)[/\\\\]+${esc(user)}(?![\\w-])`, 'i'));
  return { words, paths: lines.filter((l) => l.startsWith('path:')).map((l) => l.slice(5).trim()) };
}

/** Токены с однозначным видом. */
function tokensIn(text: string): string[] {
  const kind = secretIn(text);
  const known = kind && kindName(kind);
  return [...(known ? [known] : []), ...TOKENS.filter(([, re]) => re.test(text)).map(([name]) => name)];
}
/** Что утекает в строке. */
export function leaksIn(line: string, mine: Private, file = ''): string[] {
  if (line.includes(OK)) return [];
  const out = new Set(tokensIn(line));
  for (const [name, re] of HEADER) if (re.test(line)) out.add(name);
  if (mine.words.some((w) => w.test(line))) out.add('личное слово или путь');
  if (NOISY.test(file)) return [...out];
  for (const m of line.matchAll(EMAIL)) if (!NOBODY.test(m[0]) && !/:\/\/[^\s/@?#]*$/.test(line.slice(0, m.index))) out.add('почта');
  for (const m of line.matchAll(NAMED)) if (/\d/.test(m[2]!) && /[A-Za-z]/.test(m[2]!) && !DUMMY.test(m[2]!) && (m[1] || BARE.test(file))) out.add('пароль или ключ в значении');
  if (PHONE.test(line)) out.add('телефон');
  for (const m of line.matchAll(CARD)) if (luhn(m[0].replace(/\D/g, ''))) out.add('номер карты');
  for (const m of line.matchAll(IP)) if (!OPEN_IP.test(m[0])) out.add('адрес сервера');
  return [...out];
}

/** Текст файла: UTF-16 для git двоичный, а для нас нет. `null` — и правда двоичный. */
export function textOf(b: Buffer): { text: string; wide: boolean } | null {
  if (!b.includes(0)) return { text: b.toString('utf8'), wide: false };
  const head = b.subarray(0, 4096);
  const zeros = (odd: number): number => head.filter((c, i) => i % 2 === odd && c === 0).length / (head.length / 2);
  const little = (b[0] === 0xff && b[1] === 0xfe) || (zeros(1) > 0.4 && zeros(0) < 0.05);
  const big = (b[0] === 0xfe && b[1] === 0xff) || (zeros(0) > 0.4 && zeros(1) < 0.05);
  if (little) return { text: b.toString('utf16le'), wide: true };
  return big ? { text: Buffer.from(b.subarray(0, b.length & ~1)).swap16().toString('utf16le'), wide: true } : null;
}

export function fileLeak(file: string, mine: Private): string | null {
  if (SECRET_FILE.test(file)) return 'файл с ключами или данными';
  return mine.paths.some((p) => file.startsWith(p)) ? 'внутренний файл' : null;
}

const git = (...a: string[]): Buffer => execFileSync('git', ['-c', 'core.quotePath=false', ...a], { maxBuffer: 1 << 29 });
const names = (b: Buffer): string[] => b.toString('utf8').split('\0').filter(Boolean);

/** Добавленные строки из разницы: номер в новом файле и текст. */
export function added(diff: string): [number, string][] {
  const out: [number, string][] = [];
  let n = 0;
  let inHunk = false;
  for (const l of diff.split('\n')) {
    const h = /^@@ -\S+ \+(\d+)/.exec(l);
    if (h) { n = +h[1]!; inHunk = true; } else if (inHunk && l.startsWith('+')) out.push([n++, l.slice(1)]);
  }
  return out;
}

function main(args: string[]): number {
  process.chdir(git('rev-parse', '--show-toplevel').toString().trim());
  const common = resolve(git('rev-parse', '--git-common-dir').toString().trim());
  const list = join(common, 'info', 'private-words');
  const mine = parsePrivate(existsSync(list) ? readFileSync(list, 'utf8') : '', userInfo().username);
  const found: string[] = [];
  const look: string[] = [];
  const scan = (where: string, lines: [number, string][], file: string): void => {
    for (const [n, l] of lines) for (const kind of leaksIn(l, mine, file)) found.push(`${where}:${n} — ${kind}`);
  };
  const numbered = (t: string): [number, string][] => t.split('\n').map((l, i) => [i + 1, l]);

  if (args[0] === '--message') {
    // Под чертой git показывает разницу, а в редакторе сам убирает строки с «#». Без редактора (`-m`) они остаются в коммите.
    const text = readFileSync(args[1]!, 'utf8').split(/^# -+ >8 -+$/m)[0]!;
    scan('текст коммита', numbered(text).filter(([, l]) => process.env.GIT_EDITOR === ':' || !l.startsWith('#')), 'message.txt');
  } else {
    const all = args[0] === '--all';
    const files = names(all ? git('ls-files', '-z') : git('diff', '--cached', '--name-only', '--no-renames', '--diff-filter=d', '-z'));
    // Подмодуль: содержимого в индексе нет.
    const modules = new Set(names(git('ls-files', '-s', '-z')).filter((l) => l.startsWith('160000')).map((l) => l.slice(l.indexOf('\t') + 1)));
    for (const f of files) {
      const bad = fileLeak(f, mine);
      if (bad) found.push(`${f} — ${bad}`);
      // Само имя не печатаем: в нём может быть ключ.
      for (const kind of leaksIn(f, mine)) found.push(`${dirname(f)}/… — ${kind} в имени файла`);
      if (modules.has(f)) continue;
      const body = git('show', `:${f}`);
      const t = textOf(body);
      if (!t) {
        // В сжатых данных случайно встретится что угодно, поэтому ищем только однозначное.
        for (const kind of tokensIn(body.toString('latin1'))) found.push(`${f} — ${kind} внутри`);
        if (mine.words.some((w) => w.test(body.toString('utf8')))) found.push(`${f} — личное слово или путь внутри`);
        look.push(f);
      } else scan(f, all || t.wide ? numbered(t.text) : added(git('diff', '--cached', '-U0', '--inter-hunk-context=0', '--text', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', '--', `:(literal)${f}`).toString('utf8')), f);
    }
    if (!all) for (const who of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
      const mail = /<([^>]*)>/.exec(git('var', who).toString())?.[1] ?? '';
      if (!NOBODY.test(mail)) found.push(`${who === 'GIT_AUTHOR_IDENT' ? 'автор' : 'отправитель'} коммита — личная почта, нужен адрес noreply из GitHub`);
    }
  }
  if (!existsSync(list)) console.error(`Нет списка личных слов: ${list}. Имена и внутренние названия не проверены.`);
  if (look.length && args[0] !== '--all') console.error(`Картинки и двоичные файлы посмотри глазами: ${look.join(', ')}`);
  if (!found.length) return 0;
  console.error(`Утечка, коммит остановлен:\n${[...new Set(found)].map((x) => `  ${x}`).join('\n')}\nУбери значение. Настоящий ключ ещё и отзови. Если значение выдумано, поставь в строке метку ${OK}.`);
  return 1;
}

if (process.argv[1] && import.meta.filename === realpathSync(process.argv[1])) {
  // Ошибку целиком не печатаем: Node добавляет к ней начало прочитанного файла.
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    console.error(`Проверка на утечки не выполнена, коммит остановлен: ${(e as Error).message.split('\n')[0]}`);
    process.exitCode = 1;
  }
}

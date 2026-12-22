import { committed, looked, plural, type Fact, type FactInput } from './types.ts';
import { isTest } from '../core/files.ts';

const KINDS: [string, RegExp][] = [
  ['ключ OpenAI или Anthropic', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/g],
  ['токен GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50,})/g],
  ['ключ AWS', /\bAKIA[0-9A-Z]{16}\b/g],
  ['ключ Google', /\b(?:AIza[0-9A-Za-z_-]{35}|GOCSPX-[A-Za-z0-9_-]{28})/g],
  ['токен Slack', /\bxox[abprs]-[A-Za-z0-9-]{20,}/g],
  ['ключ Supabase', /\bsb_secret_[A-Za-z0-9_-]{20,}/g],
  ['ключ Stripe', /\b[sr]k_live_[A-Za-z0-9]{20,}/g],
  ['токен Telegram', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g],
  ['закрытый ключ', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----(?!['"`]?\s*[,);]|.{0,3}\$)/g],
  ['пароль в строке подключения', /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'`]{0,80}:[^\s@/"'`${}<>]{4,120}@[\w.-]+/gi],
];
const KEY = 'закрытый ключ';
/** Ключ одной строкой: так его хранят в JSON и `.env`. */
const INLINE = /PRIVATE KEY-----(?:\\+[nr]|\s)*[A-Za-z0-9+/=]{40,}/;
/** Закрытый ключ целиком, вместе с телом; в разнице коммитов строки начинаются с «+» или «-». Разделители ограничены: иначе на длинном мусоре перебор растёт квадратом. */
const BLOCK = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----(?:(?:\\+[nr]|\n[-+]|[\s"'>,]){0,64}[A-Za-z-]+: [^\n]{1,80}(?=\n))*(?:(?:\\+[nr]|\n[-+]|[\s"'>,]){0,64}[A-Za-z0-9+/=]{16,})*(?:(?:\\+[nr]|\n[-+]|[\s"'>,]){0,64}[A-Za-z0-9+/=]{1,15}(?=(?:\\+[nr]|\n[-+]|[\s"'>,]){0,64}-----END))?(?:(?:\\+[nr]|\n[-+]|[\s"'>,]){0,64}-----END [A-Z ]*-----)?/g;
const NAMED = /\b([A-Za-z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY)[A-Za-z0-9_]*["']?\s*[=:]\s*["']?)(?=[^\s"']*\d)([A-Za-z0-9+/=_!@#%^&*.-]{8,})(?=["'\s,;]|$)/gi;
const DUMMY = /example|fake|test|dummy|placeholder|redacted|(change|replace)[-_]?(me|this)|secret-?here|your[-_]|xxxx|\*\*\*|^<|^((my|the|some|super|db)[-_]?)*(pass(word)?|pwd|secret|postgres|root|admin|user(name)?|token|key|true|false|none|null)\d{0,3}$/i;
/** Свой компьютер и имена контейнеров: такой пароль наружу ничего не открывает. */
const LOCAL = /^(localhost|127\.|0\.0\.0\.0|host$|[^.]+$|.*\.(local|internal|test|example)$|(.*\.)?(example|host|hostname|domain)\.(com|org|net|io)$)/i;

/** Настоящие файлы окружения, а не образцы. */
const ENV = /(^|\/)\.env(?![^/]*\.(example|sample|template|dist)$)(\.[^/]*)?$/i;
/** Имя целиком говорит о секрете: `TOKEN_LIMIT` и `REDIS_KEY_PREFIX` — нет. */
const SECRET_NAME = /(^|_)(PASSWORD|PASSWD|PASS|PWD|SECRET|TOKEN|(API|SECRET|PRIVATE|ACCESS|AUTH|ENCRYPTION|SIGNING|MASTER|SERVICE_ROLE)_?KEY(_BASE)?)(_(PROD|PRODUCTION|LIVE|STAGING|DEV|\d+))?$/i;
/** Секрет в строке `.env`: точно, похоже на него или нет. */
function envSecret(line: string): 'sure' | 'maybe' | null {
  const m = /^\+\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*["']?([^"'\s]{6,})/.exec(line);
  if (!m || !SECRET_NAME.test(m[1]!) || /PUBLIC/i.test(m[1]!)) return null;
  const v = m[2]!;
  // Значение подставят при запуске: самого секрета здесь нет.
  if (/\$[{(]|^\$[A-Za-z_]\w*$/.test(v) || DUMMY.test(v)) return null;
  return /\d/.test(v) && /[A-Za-z]/.test(v) ? 'sure' : 'maybe';
}

/** Сколько разных знаков и нет ли в строке явной заглушки. */
function looksReal(v: string): boolean {
  const link = /^[^:]+:\/\/[^:]*:([^@]*)@(.*)$/.exec(v);
  if (link) return !DUMMY.test(link[1]!) && !LOCAL.test(link[2]!);
  if (/example|fake|test|dummy|placeholder|redacted|secret-?here|your[-_]|xxxx|0000|1234567|abcdef|(.)\1{5}/i.test(v)) return false;
  if (v.startsWith('-----')) return true;
  const body = v.replace(/^[A-Za-z]+[-_]/, '');
  const p = new Map<string, number>();
  for (const c of body) p.set(c, (p.get(c) ?? 0) + 1);
  const bits = [...p.values()].reduce((a, n) => a - (n / body.length) * Math.log2(n / body.length), 0);
  return bits > 3.3 && /\d/.test(body);
}

/** Ключ Supabase, который обходит правила доступа и открывает всю базу. Обычный ключ `anon` выглядит так же, но он открыт по замыслу. */
const SERVICE = 'ключ Supabase service_role';
const JWT = /\beyJ[A-Za-z0-9_-]{10,200}\.(eyJ[A-Za-z0-9_-]{10,2000})\.[A-Za-z0-9_-]{20,}/g;
/** Ключ из набора для разработки (`supabase-demo`) у всех один и тот же: он ничего не открывает. */
const isService = (payload: string): boolean => { const t = Buffer.from(payload, 'base64url').toString('utf8'); return /"role"\s*:\s*"service_role"/.test(t) && !/"iss"\s*:\s*"supabase-demo"/.test(t); };

/** Вид найденного секрета в строке; сам секрет наружу не отдаём. */
export function secretIn(line: string): string | null {
  for (const [name, re] of KINDS) for (const m of line.matchAll(re)) if (looksReal(m[0])) return name;
  for (const m of line.matchAll(JWT)) if (isService(m[1]!)) return SERVICE;
  return null;
}
/** Виды ключей в тексте готовой сборки. Ключи Google в программах открыты по замыслу, а закрытый ключ бывает и словом в коде: считаем только целый. */
export function shippedKeys(text: string, file: string): string[] {
  const out = KINDS.flatMap(([name, re]) => (name === 'ключ Google' || name === KEY ? [] : [...text.matchAll(re)].some((m) => looksReal(m[0])) ? [name] : []));
  if ([...text.matchAll(BLOCK)].some((m) => /[A-Za-z0-9+/=]{40,}/.test(m[0]))) out.push(KEY);
  if ([...text.matchAll(JWT)].some((m) => isService(m[1]!))) out.push(SERVICE);
  if (ENV.test(file) && text.split('\n').some((l) => envSecret(`+${l}`) === 'sure')) out.push('пароль в файле .env');
  return out;
}
/** Текст без секретов: вместо значения — его вид. Закрытый ключ убираем целиком, а не только заголовок. */
const hideKinds = (t: string): string =>
  KINDS.reduce((s, [name, re]) => s.replace(re, `[${name} скрыт]`), t.replace(JWT, (m, p: string) => (isService(p) ? `[${SERVICE} скрыт]` : m)).replace(BLOCK, (m) => (/[A-Za-z0-9+/=]{40,}/.test(m) ? `[${KEY} скрыт]` : m)));
export const hideSecrets = (t: string): string => hideKinds(t).replace(NAMED, '$1[скрыто]');
/** Скрыто, но секрет ли это, программа не знает: решает исполнитель. */
export const MAYBE = 'похоже на пароль';
/** То же для слайдов и документов: там «Secretary: 8-800…» и «max_tokens = 100000» — обычные слова, и стирать их нельзя. */
export const hideInWords = (t: string): string => hideKinds(t).replace(NAMED, (m, head: string, v: string) => {
  const name = /^[A-Za-z0-9_]+/.exec(head)?.[0] ?? '';
  return SECRET_NAME.test(name) && /[A-Za-z]/.test(v) && /\d/.test(v) && !DUMMY.test(v) ? `${head}[скрыто]` : m;
});

const CALM = /(^|\/)(docs?|examples?|mocks?|samples?|fixtures?|testdata)\//i;

/** Секреты во всей истории. Запоминаем вид, файл и коммит, но не значение. */
export async function secrets(x: FactInput): Promise<Fact | null> {
  if (!x.repo) return { verdict: 'unknown', why: 'У проекта нет истории git', evidence: [] };
  const hits = new Map<string, { kind: string; file: string; commit: string; calm: boolean }>();
  let file = '';
  let commit = '';
  let inKey = false;
  const doubts = new Set<string>();
  const hit = (kind: string): void => { hits.set(`${kind} ${file}`, { kind, file, commit, calm: isTest(file) || CALM.test(file) }); };
  const r = await x.git(x.repo.dir, ['log', '--all', '-p', '--no-color', '--no-ext-diff', '--no-textconv', '-U0', '--format=@@C %H'], {
    keep: 0, timeoutMs: 15 * 60_000, ...(x.signal ? { signal: x.signal } : {}),
    onLine: (l) => {
      if (l.startsWith('@@C ')) { commit = l.slice(4); return; }
      if (l.startsWith('+++ ')) { file = l.slice(6); inKey = false; return; }
      if (!l.startsWith('+') || l.length > 20_000) return;
      const kind = secretIn(l);
      // Заголовок без самого ключа — это пример или код, который его ищет.
      if (kind === KEY) { if (INLINE.test(l)) hit(KEY); else inKey = true; return; }
      if (inKey && !/^\+(\s*|[A-Za-z-]+: .*)$/.test(l)) {
        if (/^\+\s*["'`]?[A-Za-z0-9+/=]{60,}/.test(l)) hit(KEY);
        inKey = false;
      }
      if (kind) { hit(kind); return; }
      const env = ENV.test(file) ? envSecret(l) : null;
      if (env === 'sure') hit('пароль в файле .env');
      else if (env === 'maybe' && !CALM.test(file) && !isTest(file)) doubts.add(file);
    },
  });
  if (r.code !== 0) return { verdict: 'unknown', why: 'Не удалось прочитать всю историю', evidence: [] };
  const list = [...hits.values()];
  const bad = list.filter((h) => !h.calm);
  if (bad.length === 0 && doubts.size > 0) return { verdict: 'unknown', why: `В истории git есть пароль или ключ, но настоящий он или заглушка, по виду не решить. Посмотрите сами: ${[...doubts].slice(0, 3).join(', ')}`, evidence: [looked('вся история git, все ветки')] };
  if (bad.length === 0) {
    return { verdict: 'yes', why: list.length ? `Похожие на ключи строки есть только в тестах и примерах: ${list.length}` : 'Во всей истории не нашлось ни ключей известных видов, ни паролей в строках подключения и файлах .env', evidence: [looked('вся история git, все ветки')] };
  }
  return {
    verdict: 'no', why: `В истории git ${plural(bad.length, 'похожее на настоящий секрет место', 'похожих на настоящие секреты места', 'похожих на настоящие секреты мест')}: ${[...new Set(bad.map((b) => b.kind))].join(', ')}`,
    evidence: bad.slice(0, 5).map((b) => committed(b.commit.slice(0, 10), `${b.kind} в ${b.file}`)),
  };
}

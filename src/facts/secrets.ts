import { committed, looked, type Fact, type FactInput } from './types.ts';
import { isTest } from '../core/files.ts';
import { ru, W } from './words/index.ts';

const S = W.secrets;
/** Вид секрета: код, одинаковый на всех языках. Имя для человека даёт `kindName`. */
export type SecretKind = keyof typeof ru.secrets.kinds;
export const kindName = (k: SecretKind): string => S.kinds[k];

const KINDS: [SecretKind, RegExp][] = [
  ['openai', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/g],
  ['github', /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50,})/g],
  ['aws', /\bAKIA[0-9A-Z]{16}\b/g],
  ['google', /\b(?:AIza[0-9A-Za-z_-]{35}|GOCSPX-[A-Za-z0-9_-]{28})/g],
  ['slack', /\bxox[abprs]-[A-Za-z0-9-]{20,}/g],
  ['supabase', /\bsb_secret_[A-Za-z0-9_-]{20,}/g],
  ['stripe', /\b[sr]k_live_[A-Za-z0-9]{20,}/g],
  ['telegram', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g],
  ['key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----(?!['"`]?\s*[,);]|.{0,3}\$)/g],
  ['link', /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'`]{0,80}:[^\s@/"'`${}<>]{4,120}@[\w.-]+/gi],
];
const KEY = 'key';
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
const SERVICE = 'service';
const JWT = /\beyJ[A-Za-z0-9_-]{10,200}\.(eyJ[A-Za-z0-9_-]{10,2000})\.[A-Za-z0-9_-]{20,}/g;
/** Ключ из набора для разработки (`supabase-demo`) у всех один и тот же: он ничего не открывает. */
const isService = (payload: string): boolean => { const t = Buffer.from(payload, 'base64url').toString('utf8'); return /"role"\s*:\s*"service_role"/.test(t) && !/"iss"\s*:\s*"supabase-demo"/.test(t); };

/** Вид найденного секрета в строке; сам секрет наружу не отдаём. */
export function secretIn(line: string): SecretKind | null {
  for (const [name, re] of KINDS) for (const m of line.matchAll(re)) if (looksReal(m[0])) return name;
  for (const m of line.matchAll(JWT)) if (isService(m[1]!)) return SERVICE;
  return null;
}
/** Виды ключей в тексте готовой сборки. Ключи Google в программах открыты по замыслу, а закрытый ключ бывает и словом в коде: считаем только целый. */
export function shippedKeys(text: string, file: string): SecretKind[] {
  const out = KINDS.flatMap(([name, re]): SecretKind[] => (name === 'google' || name === KEY ? [] : [...text.matchAll(re)].some((m) => looksReal(m[0])) ? [name] : []));
  if ([...text.matchAll(BLOCK)].some((m) => /[A-Za-z0-9+/=]{40,}/.test(m[0]))) out.push(KEY);
  if ([...text.matchAll(JWT)].some((m) => isService(m[1]!))) out.push(SERVICE);
  if (ENV.test(file) && text.split('\n').some((l) => envSecret(`+${l}`) === 'sure')) out.push('env');
  return out;
}
/** Метка на месте секрета. Одна на все языки: по ней `MASK` из `core/refute.ts` узнаёт спрятанное и в старых ответах. */
const hidden = (k: SecretKind): string => `[${ru.secrets.kinds[k]} скрыт]`;
/** Текст без секретов: вместо значения — его вид. Закрытый ключ убираем целиком, а не только заголовок. */
export const hideSecrets = (t: string): string =>
  KINDS.reduce((s, [name, re]) => s.replace(re, hidden(name)), t.replace(JWT, (m, p: string) => (isService(p) ? hidden(SERVICE) : m)).replace(BLOCK, (m) => (/[A-Za-z0-9+/=]{40,}/.test(m) ? hidden(KEY) : m))).replace(NAMED, '$1[скрыто]');

const CALM = /(^|\/)(docs?|examples?|mocks?|samples?|fixtures?|testdata)\//i;

/** Секреты во всей истории. Запоминаем вид, файл и коммит, но не значение. */
export async function secrets(x: FactInput): Promise<Fact | null> {
  if (!x.repo) return { verdict: 'unknown', why: W.noHistory, evidence: [] };
  const hits = new Map<string, { kind: SecretKind; file: string; commit: string; calm: boolean }>();
  let file = '';
  let commit = '';
  let inKey = false;
  const doubts = new Set<string>();
  const hit = (kind: SecretKind): void => { hits.set(`${kind} ${file}`, { kind, file, commit, calm: isTest(file) || CALM.test(file) }); };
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
      if (env === 'sure') hit('env');
      else if (env === 'maybe' && !CALM.test(file) && !isTest(file)) doubts.add(file);
    },
  });
  if (r.code !== 0) return { verdict: 'unknown', why: S.unread, evidence: [] };
  const list = [...hits.values()];
  const bad = list.filter((h) => !h.calm);
  if (bad.length === 0 && doubts.size > 0) return { verdict: 'unknown', why: S.doubt([...doubts].slice(0, 3).join(', ')), evidence: [looked(S.where)] };
  if (bad.length === 0) {
    return { verdict: 'yes', why: list.length ? S.calm(list.length) : S.clean, evidence: [looked(S.where)] };
  }
  return {
    verdict: 'no', why: S.bad(bad.length, [...new Set(bad.map((b) => kindName(b.kind)))].join(', ')),
    evidence: bad.slice(0, 5).map((b) => committed(b.commit.slice(0, 10), S.at(kindName(b.kind), b.file))),
  };
}

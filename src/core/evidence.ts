import { mark } from './marks.ts';
import type { Check, Evidence, Verdict } from './types.ts';
import { said as told } from './checks.ts';
import { reason, W, type Reason, type Words } from './words/index.ts';
import { ru } from './words/ru.ts';

/** Что программа умеет сверить сама. Реализация живёт снаружи ядра. */
export interface EvidenceReader {
  /** Строки файла внутри папок героя; null — файла нет или путь ведёт наружу. */
  lines(file: string): Promise<readonly string[] | null>;
  /** Дата коммита (ISO); null — такого нет. */
  commitDate(hash: string): Promise<string | null>;
  urlAnswers(url: string): Promise<boolean>;
  /** Когда строки попали в историю (ISO); null — узнать нельзя. */
  writtenAt(file: string, line: number, count: number): Promise<string | null>;
}

export interface Freshness { ui?: string; code?: string; /** Запросы и имя модели. */ ai?: string; /** Когда началась нынешняя основная версия. */ version?: string; /** Меток нет: начало версии взято как 30 дней до последней правки кода. */ guessed?: true }

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Номер строки (с 1), где цитата стоит дословно; ближайший к названному. Пробелы не различаем. */
export function findQuote(lines: readonly string[], quote: string, near = 1): number | null {
  const want = quote.split('\n').map(squash).filter((l) => l !== '');
  if (want.length === 0 || want.join('').length < 3) return null;
  const have = lines.map(squash);
  let best: number | null = null;
  for (let i = 0; i < have.length; i += 1) {
    let j = i;
    let k = 0;
    while (k < want.length && j < have.length) {
      if (have[j] === '' && k > 0) { j += 1; continue; }
      if (!have[j]!.includes(want[k]!)) break;
      j += 1;
      k += 1;
    }
    if (k === want.length && (best === null || Math.abs(i + 1 - near) < Math.abs(best - near))) best = i + 1;
  }
  return best;
}

/** Папка, которую в снимок кладёт программа: история, выпуски, выписки чатов. Своя папка проекта с таким именем удаляется. */
export const FACTS_DIR = 'productrpg-facts';

/** Части пути так, как их понимает диск. */
function partsOf(file: string): string[] {
  const at: string[] = [];
  // Диск Mac не различает регистр и часть похожих букв.
  for (const s of file.normalize('NFKD').toUpperCase().toLowerCase().split('/')) if (s === '..') at.pop(); else if (s && s !== '.') at.push(s);
  return at;
}
/** Подготовленное программой: там бывают слова чужих людей. */
export const inFacts = (file: string): boolean => partsOf(file).includes(FACTS_DIR);
/** Подсказка программы, а не доказательство: слово в ней может быть чужим. */
const isHint = (file: string): boolean => { const at = partsOf(file); return (at.at(-1) === 'docs.md' || at.at(-1) === 'models.md') && at.at(-2) === FACTS_DIR; };

/** По скобке или точке с запятой ничего не видно: в цитате должно быть что сверять. */
const MIN_QUOTE = 4;
const meaning = (s: string): number => (s.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** Названа ли эта дата рядом с цитатой или в имени файла: иначе она со слов исполнителя. */
function datedNear(date: string, file: string, lines: readonly string[], line: number): boolean {
  const [y, m, d] = date.slice(0, 10).split('-');
  const text = `${file}\n${lines.slice(Math.max(0, line - 60), line + 10).join('\n')}`;
  return [`${y}-${m}-${d}`, `${d}.${m}.${y}`, `${Number(d)}.${Number(m)}.${y}`].some((x) => text.includes(x));
}

/** Дата из имени выписки чата: её ставит программа, а не модель. Чужих папок с таким именем в снимке нет. */
const chatDate = (file: string): string | undefined => /(?:^|\/)productrpg-facts\/chats\/(\d{4}-\d{2}-\d{2})/.exec(file)?.[1];

/** Время реплики, из которой цитата: в выписке оно стоит над каждой репликой, по UTC и без секунд. */
function chatTime(day: string, lines: readonly string[], line: number): string | null {
  for (let i = line - 1; i >= 0; i -= 1) {
    const m = /^(?:Пользователь|Claude), (\d{2}:\d{2}):$/.exec(lines[i]!);
    if (m) return `${day}T${m[1]}:59Z`;
  }
  return null;
}

/** Доказательство после сверки. `why` — почему не принято или с какой оговоркой: модели и человеку одно и то же на своём языке. */
export interface Checked { e: Evidence; why?: Reason }
const failed = (e: Evidence, f: (w: Words['proof']) => string): Checked => { const why = reason(f); return { e: { ...e, status: 'failed', note: why.say }, why }; };

export async function checkEvidence(e: Evidence, check: Check, reader: EvidenceReader, fresh: Freshness): Promise<Checked> {
  let out: Evidence = { ...e, status: 'claimed' };
  if (e.kind === 'quote' || e.kind === 'record') {
    if (!e.file || !e.quote) return failed(e, (w) => w.noPlace);
    if (meaning(e.quote) < MIN_QUOTE) return failed(e, (w) => w.shortQuote);
    if (isHint(e.file)) return failed(e, (w) => w.hint);
    const lines = await reader.lines(e.file);
    if (!lines) return failed(e, (w) => w.noFile);
    const line = findQuote(lines, e.quote, e.line ?? 1);
    if (line === null) return failed(e, (w) => w.noLine);
    out = { ...out, line, status: 'verified' };
    if (e.kind === 'record' && e.date && !chatDate(e.file) && !datedNear(e.date, e.file, lines, line)) out = { ...out, status: 'claimed', note: W.proof.dateSaid };
  } else if (e.kind === 'commit') {
    const date = e.commit && /^[0-9a-f]{7,40}$/i.test(e.commit) ? await reader.commitDate(e.commit) : null;
    if (!date) return failed(e, (w) => w.noCommit);
    out = { ...out, date, status: 'verified' };
  } else if (e.kind === 'url') {
    if (!e.url || !(await reader.urlAnswers(e.url))) return failed(e, (w) => w.noUrl);
    out = { ...out, status: 'verified' };
  } else if (e.kind === 'measure') {
    if (!e.command || !e.output) return failed(e, (w) => w.noOutput);
  } else if (!e.where || e.where.length === 0) return failed(e, (w) => w.noWhere);

  const need = check.after ? fresh[check.after] : undefined;
  const old = (when: string) => (w: Words['proof']): string => (check.after === 'version' ? (fresh.guessed ? w.beforeGuess(when) : w.beforeVersion(when)) : w.beforeEdit(when));
  if (!need && check.after === 'ai' && (e.kind === 'record' || e.kind === 'measure')) return failed(out, (w) => w.noAsks);
  if (need && (e.kind === 'record' || e.kind === 'measure')) {
    const chat = e.file ? chatDate(e.file) : undefined;
    const date = chat ?? out.date;
    if (!date || Number.isNaN(Date.parse(date))) return failed(out, (w) => w.noDate);
    out = { ...out, date };
    // День чата считается по UTC, день в файле — по часам автора: с тем же днём и сравниваем правку.
    const day = chat ? new Date(need).toISOString().slice(0, 10) : need.slice(0, 10);
    if (date.slice(0, 10) < day) return failed(out, old(need.slice(0, 10)));
    if (date.slice(0, 10) === day && e.file && out.line) {
      const at = chat ? chatTime(chat, (await reader.lines(e.file)) ?? [], out.line) : await reader.writtenAt(e.file, out.line, (e.quote ?? '').split('\n').filter((l) => l.trim() !== '').length);
      if (at && Date.parse(at) < Date.parse(need)) {
        // Правку часто проверяют до коммита, поэтому разговор раньше него ещё не устарел. А запись, попавшая в историю раньше правки, — уже да.
        if (chat) return { e: { ...out, status: 'claimed', note: check.after === 'version' ? W.proof.chatVersion : W.proof.chatEdit } };
        return failed(out, old(need.slice(0, 16).replace('T', ' ')));
      }
    }
    // Прогон на этой версии годится и после правок, но человек должен видеть, что код с тех пор другой.
    if (check.after === 'version' && fresh.code && date.slice(0, 10) < fresh.code.slice(0, 10)) return { e: { ...out, note: [out.note, W.proof.edited].filter(Boolean).join('. ') } };
  }
  return { e: out };
}
export const verifyEvidence = async (...x: Parameters<typeof checkEvidence>): Promise<Evidence> => (await checkEvidence(...x)).e;

/** Фраза без точки в конце: исполнитель ставит её через раз, а мы склеиваем фразы своими знаками. */
export const bare = (s: string): string => s.replace(/[.;\s]+$/, '');
/** Объяснение «почти» вместе с названными исключениями. */
export const withExceptions = (why: string, list: readonly string[]): string => `${bare(why) ? `${bare(why)}. ` : ''}${mark('except')} ${list.map(bare).join('; ')}.`;
/** Прежние версии оставляли в списке исключений «.;» и «..»: правим уже сохранённое. */
export const mended = (why: string): string => why.replace(/ Кроме: .*$/s, (t) => t.replace(/\.+(?=;)/g, '').replace(/(?<!\.)\.\.(?=\s|$)/g, '.'));

/** Ответ исполнителя до сверки. */
export interface RawAnswer { id: string; verdict: Verdict; why: string; exceptions: string[]; evidence: Evidence[] }

export interface Judged { verdict: Verdict; evidence: Evidence[]; /** Почему ответ не принят: этими словами переспрашивают модель. */ problem?: string; /** То же для человека. */ said?: string; /** Почему программа поправила ответ: дописывается к объяснению. */ note?: string }
const refused = (verdict: Verdict, evidence: Evidence[], why: Reason): Judged => ({ verdict, evidence, problem: why.ask, said: why.say });

/** Место в выписке из чата: значит, чаты читали. */
export const inChats = (file: string | undefined): boolean => file !== undefined && chatDate(file) !== undefined;

/** Без чатов «да» не бывает, кто бы ни сказал «неизвестно», модель или программа. */
export const NO_CHATS = mark('blind');

/** Ответ был, а доказательство не сошлось: с этих слов начинается причина. */
export const UNPROVEN = mark('unproven');
/** Модель ответила, но об этой проверке не сказала. */
export const NO_FORM = mark('noForm');

/** Можно ли принять ответ: «да» без принятого доказательства не считается. */
export async function judge(raw: RawAnswer, check: Check, reader: EvidenceReader, fresh: Freshness, chats = true, /** Потом исключения ищут отдельно. */ hunted = false): Promise<Judged> {
  const checked = await Promise.all(raw.evidence.slice(0, 8).map((e) => checkEvidence(e, check, reader, fresh)));
  const evidence = checked.map((x) => x.e);
  const no = (f: (w: Words['proof']) => string): Judged => refused(raw.verdict, evidence, reason(f));
  /** Почему не принято первое же доказательство. */
  const first = (f: (w: Words['proof']) => string): Judged => refused(raw.verdict, evidence, checked[0]?.why ?? (evidence[0]?.note ? { ask: evidence[0].note, say: evidence[0].note } : reason(f)));
  const blind = check.chats && !chats ? NO_CHATS : null;
  if (raw.verdict === 'unknown') return raw.why.trim() ? { verdict: 'unknown', evidence, ...(blind ? { note: blind } : {}) } : no((w) => w.noReason);
  const good = evidence.filter((e) => e.status !== 'failed');
  if (raw.verdict === 'na') {
    if (!check.na) return no((w) => w.fitsAll);
    if (!raw.why.trim()) return no((w) => w.noFitReason);
    if (check.naQuote && !evidence.some((e) => e.kind === 'quote' && e.status === 'verified')) return no((w) => w.showFit);
    if (good.length > 0 && blind) return { verdict: 'unknown', evidence, note: blind };
    return good.length > 0 ? { verdict: 'na', evidence } : first((w) => w.noFit);
  }
  if (good.length === 0) return first((w) => w.none);
  if (raw.verdict === 'no') {
    if (!check.measured || good.some((e) => e.kind === 'record' || e.kind === 'measure')) return { verdict: 'no', evidence };
    if (good.every((e) => e.kind === 'searched')) return { verdict: 'unknown', evidence, note: W.judge.noMeasure };
    return no((w) => w.needBad);
  }
  // «Нет» только из-за названных исключений решает поиск: среди них бывают одни мелочи. Не подтвердит он их — ответ будет тем же «нет».
  const later = hunted && check.hunt !== undefined && !blind && (!check.accepts?.length || good.some((e) => check.accepts!.includes(e.kind)));
  if (!later && raw.verdict === 'almost' && check.strict && raw.exceptions.length > 0) return { verdict: 'no', evidence, note: W.judge.strict };
  const accepts = check.accepts ?? [];
  if (accepts.length > 0 && !good.some((e) => accepts.includes(e.kind))) return refused(raw.verdict, evidence, { ask: ru.proof.needOther(check.proof), say: W.proof.needOther(told(check).proof) });
  if (raw.verdict === 'almost') {
    const n = raw.exceptions.length;
    if (n === 0) return no((w) => w.noExceptions);
    if (n > 3 && !later) return { verdict: 'no', evidence };
  }
  if (blind) return { verdict: 'unknown', evidence, note: blind };
  return { verdict: raw.verdict, evidence };
}

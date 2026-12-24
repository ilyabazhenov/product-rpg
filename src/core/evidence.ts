import { placeAt } from './files.ts';
import type { Check, Evidence, Verdict } from './types.ts';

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

const failed = (e: Evidence, note: string): Evidence => ({ ...e, status: 'failed', note });

export async function verifyEvidence(e: Evidence, check: Check, reader: EvidenceReader, fresh: Freshness): Promise<Evidence> {
  let out: Evidence = { ...e, status: 'claimed' };
  if (e.kind === 'quote' || e.kind === 'record') {
    if (!e.file || !e.quote) return failed(e, 'Не названы файл и строка');
    if (meaning(e.quote) < MIN_QUOTE) return failed(e, 'Цитата слишком короткая: по ней ничего не видно');
    if (isHint(e.file)) return failed(e, 'Это подсказка программы: покажи строку самого описания');
    const lines = await reader.lines(e.file);
    if (!lines) return failed(e, 'Такого файла в проекте нет');
    const line = findQuote(lines, e.quote, e.line ?? 1);
    if (line === null) return failed(e, 'В файле нет такой строки');
    const place = placeAt(e.file, lines, line);
    out = { ...out, line, status: 'verified', ...(place ? { place } : {}) };
    if (e.kind === 'record' && e.date && !chatDate(e.file) && !datedNear(e.date, e.file, lines, line)) out = { ...out, status: 'claimed', note: 'Дата со слов исполнителя' };
  } else if (e.kind === 'commit') {
    const date = e.commit && /^[0-9a-f]{7,40}$/i.test(e.commit) ? await reader.commitDate(e.commit) : null;
    if (!date) return failed(e, 'Такого коммита в истории нет');
    out = { ...out, date, status: 'verified' };
  } else if (e.kind === 'url') {
    if (!e.url || !(await reader.urlAnswers(e.url))) return failed(e, 'Адрес не отвечает');
    out = { ...out, status: 'verified' };
  } else if (e.kind === 'measure') {
    if (!e.command || !e.output) return failed(e, 'Нет команды или её вывода');
  } else if (!e.where || e.where.length === 0) return failed(e, 'Не сказано, где искали');

  const need = check.after ? fresh[check.after] : undefined;
  const old = check.after === 'version' ? (fresh.guessed ? 'Меток версий нет, а запись старше 30 дней до последней правки кода' : 'Запись сделана до нынешней основной версии') : 'Запись старше последней правки';
  if (!need && check.after === 'ai' && (e.kind === 'record' || e.kind === 'measure')) return failed(out, 'Когда последний раз меняли запросы к модели, узнать не удалось');
  if (need && (e.kind === 'record' || e.kind === 'measure')) {
    const chat = e.file ? chatDate(e.file) : undefined;
    const date = chat ?? out.date;
    if (!date || Number.isNaN(Date.parse(date))) return failed(out, 'У записи нет даты');
    out = { ...out, date };
    // День чата считается по UTC, день в файле — по часам автора: с тем же днём и сравниваем правку.
    const day = chat ? new Date(need).toISOString().slice(0, 10) : need.slice(0, 10);
    if (date.slice(0, 10) < day) return failed(out, `${old} (${need.slice(0, 10)})`);
    if (date.slice(0, 10) === day && e.file && out.line) {
      const at = chat ? chatTime(chat, (await reader.lines(e.file)) ?? [], out.line) : await reader.writtenAt(e.file, out.line, (e.quote ?? '').split('\n').filter((l) => l.trim() !== '').length);
      if (at && Date.parse(at) < Date.parse(need)) {
        // Правку часто проверяют до коммита, поэтому разговор раньше него ещё не устарел. А запись, попавшая в историю раньше правки, — уже да.
        if (chat) return { ...out, status: 'claimed', note: check.after === 'version' ? 'Разговор был в день, с которого считается нынешняя версия, но раньше' : 'Разговор был до коммита последней правки' };
        return failed(out, `${old} (${need.slice(0, 16).replace('T', ' ')})`);
      }
    }
    // Прогон на этой версии годится и после правок, но человек должен видеть, что код с тех пор другой.
    if (check.after === 'version' && fresh.code && date.slice(0, 10) < fresh.code.slice(0, 10)) return { ...out, note: [out.note, 'После прогона код меняли'].filter(Boolean).join('. ') };
  }
  return out;
}

/** Фраза без точки в конце: исполнитель ставит её через раз, а мы склеиваем фразы своими знаками. */
export const bare = (s: string): string => s.replace(/[.;\s]+$/, '');
/** Объяснение «почти» вместе с названными исключениями. */
export const withExceptions = (why: string, list: readonly string[]): string => `${bare(why) ? `${bare(why)}. ` : ''}Кроме: ${list.map(bare).join('; ')}.`;
/** Прежние версии оставляли в списке исключений «.;» и «..»: правим уже сохранённое. */
export const mended = (why: string): string => why.replace(/ Кроме: .*$/s, (t) => t.replace(/\.+(?=;)/g, '').replace(/(?<!\.)\.\.(?=\s|$)/g, '.'));

/** Ответ исполнителя до сверки. */
export interface RawAnswer { id: string; verdict: Verdict; why: string; exceptions: string[]; evidence: Evidence[] }

export interface Judged { verdict: Verdict; evidence: Evidence[]; /** Почему ответ не принят; такой ответ переспрашивают. */ problem?: string; /** Почему программа поправила ответ: дописывается к объяснению. */ note?: string }

/** Место в выписке из чата: значит, чаты читали. */
export const inChats = (file: string | undefined): boolean => file !== undefined && chatDate(file) !== undefined;

/** Без чатов «да» не бывает, кто бы ни сказал «неизвестно», модель или программа. */
export const NO_CHATS = 'Чаты о продукте приложение не читало, поэтому «неизвестно».';

/** Ответ был, а доказательство не сошлось: с этих слов начинается причина. */
export const UNPROVEN = 'Доказательство не подтвердилось';
/** Модель ответила, но об этой проверке не сказала. */
export const NO_FORM = 'Исполнитель не дал ответа по форме';

/** Можно ли принять ответ: «да» без принятого доказательства не считается. */
export async function judge(raw: RawAnswer, check: Check, reader: EvidenceReader, fresh: Freshness, chats = true, /** Потом исключения ищут отдельно. */ hunted = false): Promise<Judged> {
  const evidence = await Promise.all(raw.evidence.slice(0, 8).map((e) => verifyEvidence(e, check, reader, fresh)));
  const blind = check.chats && !chats ? NO_CHATS : null;
  if (raw.verdict === 'unknown') return raw.why.trim() ? { verdict: 'unknown', evidence, ...(blind ? { note: blind } : {}) } : { verdict: 'unknown', evidence, problem: 'Не сказано, почему неизвестно' };
  const good = evidence.filter((e) => e.status !== 'failed');
  if (raw.verdict === 'na') {
    if (!check.na) return { verdict: 'na', evidence, problem: 'Эта проверка подходит всем' };
    if (!raw.why.trim()) return { verdict: 'na', evidence, problem: 'Не сказано, почему проверка не подходит' };
    if (check.naQuote && !evidence.some((e) => e.kind === 'quote' && e.status === 'verified')) return { verdict: 'na', evidence, problem: 'Покажи строкой кода, что условие «не подходит» выполнено: слов «искал и не нашёл» здесь мало' };
    if (good.length > 0 && blind) return { verdict: 'unknown', evidence, note: blind };
    return good.length > 0 ? { verdict: 'na', evidence } : { verdict: 'na', evidence, problem: evidence[0]?.note ?? 'Не показано, что условие «не подходит» выполнено' };
  }
  if (good.length === 0) return { verdict: raw.verdict, evidence, problem: evidence[0]?.note ?? 'Нет доказательства' };
  if (raw.verdict === 'no') {
    if (!check.measured || good.some((e) => e.kind === 'record' || e.kind === 'measure')) return { verdict: 'no', evidence };
    if (good.every((e) => e.kind === 'searched')) return { verdict: 'unknown', evidence, note: 'Замера или записи о прогоне нет, поэтому «неизвестно», а не «нет».' };
    return { verdict: 'no', evidence, problem: 'Для «нет» нужен замер или запись с плохим итогом; не проверяли или запись устарела — «неизвестно»' };
  }
  // «Нет» только из-за названных исключений решает поиск: среди них бывают одни мелочи. Не подтвердит он их — ответ будет тем же «нет».
  const later = hunted && check.hunt !== undefined && !blind && (!check.accepts?.length || good.some((e) => check.accepts!.includes(e.kind)));
  if (!later && raw.verdict === 'almost' && check.strict && raw.exceptions.length > 0) return { verdict: 'no', evidence, note: 'В этой проверке хватает одного исключения, поэтому «нет», а не «почти».' };
  const accepts = check.accepts ?? [];
  if (accepts.length > 0 && !good.some((e) => accepts.includes(e.kind))) return { verdict: raw.verdict, evidence, problem: `Для «да» нужно другое доказательство: ${check.proof}` };
  if (raw.verdict === 'almost') {
    const n = raw.exceptions.length;
    if (n === 0) return { verdict: 'almost', evidence, problem: 'Не названы исключения' };
    if (n > 3 && !later) return { verdict: 'no', evidence };
  }
  if (blind) return { verdict: 'unknown', evidence, note: blind };
  return { verdict: raw.verdict, evidence };
}

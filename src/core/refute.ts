import { bare, findQuote, verifyEvidence, type EvidenceReader } from './evidence.ts';
import type { Answer, Check, Evidence, Flaw, Verdict } from './types.ts';

/** Ответ поиска до сверки. */
export interface RawProbe {
  id: string;
  outcome: 'found' | 'clean' | 'late';
  places: { file: string; what: string }[];
  flaws: Flaw[];
  /** Прежние исключения, которых больше нет: номер из вопроса и цитата исправления. */
  fixed: { n: number; file: string; line?: number; quote: string }[];
  /** Номера просмотренных мест из списка программы. */
  seen?: number[];
  why: string;
}

/** Больше стольких исключений — уже не «почти». */
const FEW = 3;
const PLACES = 30;
const FLAWS = 12;
const EVIDENCE = 8;

/** Опровергаем только «да» и «почти» модели там, где хватает одного пропущенного места. */
export const huntable = (a: Answer, check: Check): boolean => check.hunt !== undefined && a.judge.by === 'model' && (a.verdict === 'yes' || a.verdict === 'almost');

/** На месте секрета в сохранённой цитате стоит пометка: такую строку узнаём по остальным кускам. */
const MASK = /\[[^\][]*скрыт[^\][]*\]/;
export function stillThere(lines: readonly string[], f: Flaw): number | null {
  const at = findQuote(lines, f.quote, f.line ?? 1);
  if (at || !MASK.test(f.quote)) return at;
  const row = f.quote.split('\n').find((l) => MASK.test(l))!.trim();
  const parts = row.split(MASK).map((s) => s.trim()).filter(Boolean);
  // На месте секрета пусто — его убрали. Таких строк бывает несколько: берём ближайшую к названной.
  const hits = lines.flatMap((l, i) => (parts.length > 0 && parts.every((s) => l.includes(s)) && l.trim() !== row.replace(MASK, '').trim() ? [i + 1] : []));
  return hits.length === 0 ? null : hits.reduce((a, b) => (Math.abs(b - (f.line ?? 1)) < Math.abs(a - (f.line ?? 1)) ? b : a));
}

const rowsOf = (quote: string): string[] => quote.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
/**
 * Одно место: строки пересекаются и цитаты о том же. Длину цитаты модель каждый раз берёт чуть другую, а два действия в одной строке — разные места.
 * Со спрятанным секретом слова не сравнить: хватает строк.
 */
export function same(a: Flaw, b: Flaw): boolean {
  return a.line! < b.line! + rowsOf(b.quote).length && b.line! < a.line! + rowsOf(a.quote).length && sameText(a, b);
}
/** То же место, когда строки могли сдвинуться: сравниваем файл и слова. */
export function sameText(a: Flaw, b: Flaw): boolean {
  const [x, y] = [rowsOf(a.quote), rowsOf(b.quote)];
  return a.file === b.file && (MASK.test(a.quote) || MASK.test(b.quote) || x.some((p) => y.some((q) => p.includes(q) || q.includes(p))));
}
/** Сколько строк вокруг цитаты считаем тем же местом: правка вплотную могла изменить её смысл. */
const AROUND = 5;
/** Цитата и строки вокруг неё в обеих версиях файла те же, даже если место сдвинулось. */
export function untouched(was: readonly string[], now: readonly string[], q: { quote: string; line?: number }): boolean {
  const f: Flaw = { what: '', harm: false, file: '', ...q };
  const [i, j] = [stillThere(was, f), stillThere(now, f)];
  if (!i || !j) return false;
  const size = rowsOf(q.quote).length;
  const near = (l: readonly string[], at: number): string => l.slice(Math.max(0, at - 1 - AROUND), at - 1 + size + AROUND).map((x) => x.trimEnd()).join('\n');
  return near(was, i) === near(now, j);
}
/** Добавить находку; то же место второй раз не считаем, но опасность, названную хоть раз, помним. */
function put(list: Flaw[], f: Flaw): void {
  const i = list.findIndex((x) => same(x, f));
  if (i < 0) list.push(f); else if (f.harm && !list[i]!.harm) list[i] = f;
}

/** Слова, от которых действие безопаснее не становится. */
const EMPTY_WORDS = /\b(?:await|return|void|try|const|let|var)\b/g;
/** Исправление обязано показать новое: одна нарушенная строка, пусть и длиннее процитированная, ничего не исправляет. */
export function repairs(fix: string, f: Flaw): boolean {
  const masked = MASK.test(f.quote);
  let rest = rowsOf(fix).join('\n');
  for (const piece of rowsOf(f.quote).flatMap((r) => r.split(MASK)).map((s) => s.trim()).filter(Boolean)) rest = rest.replace(piece, () => ' ');
  // Другое значение на месте секрета — такой же секрет; исправление — ссылка на хранилище или переменную.
  return masked ? /[$(){}<>%]|\benv\b/.test(rest) : /[\p{L}_$]{2}/u.test(rest.replace(EMPTY_WORDS, ''));
}

/** Цитата исключения, сверенная с файлом; строка — почему не принята. */
export async function proven(f: { file: string; line?: number; quote: string }, check: Check, reader: EvidenceReader): Promise<Evidence | string> {
  const e = await verifyEvidence({ kind: 'quote', file: f.file, quote: f.quote, ...(f.line ? { line: f.line } : {}), status: 'claimed' }, check, reader, {});
  return e.status === 'verified' ? e : e.note ?? 'цитата не подтвердилась';
}

export interface Weighed {
  answer: Answer;
  /** Почему стоит переспросить: ответ при этом уже осторожный. */
  problem?: string;
  /** Поиск состоялся: что-то нашли или назвали, что просмотрели. */
  searched: boolean;
  /** Ответ поиска, в котором остались только подтверждённые исключения. */
  raw: RawProbe | null;
}

/** Два круга одного поиска: повтор дополняет первый, а не отменяет его находок. */
export const combine = (first: RawProbe, next: RawProbe): RawProbe => ({
  ...next, outcome: first.flaws.length > 0 ? 'found' : next.outcome, places: [...first.places, ...next.places.filter((p) => !first.places.some((x) => x.file === p.file && x.what === p.what))],
  flaws: [...first.flaws, ...(next.outcome === 'clean' ? [] : next.flaws)], fixed: [...first.fixed, ...next.fixed],
  ...(first.seen || next.seen ? { seen: [...new Set([...first.seen ?? [], ...next.seen ?? []])] } : {}),
});

/** Объяснение составила программа из найденных исключений. Слова модели сюда не относятся: в них может быть сказано больше. */
export const isFlawList = (why: string): boolean => /^(Нашлось исключение|Нашлись исключения): /.test(why);

/** Ответ по найденным исключениям: `first` — каким он был до поиска, `named` — сколько исключений он назвал сам, `lost` — сколько найденных не сохранили. */
export function concluded(first: Answer, named: number, found: readonly Flaw[], check: Check, lost = 0): Pick<Answer, 'verdict' | 'why' | 'evidence'> & { flaws: Flaw[] } {
  const flaws = [...found].sort((a, b) => Number(b.harm) - Number(a.harm));
  const total = Math.max(flaws.length + lost, first.verdict === 'almost' ? named : 0);
  const verdict: Verdict = check.strict || flaws.some((f) => f.harm) || total > FEW ? 'no' : 'almost';
  const list = flaws.slice(0, 5).map((f) => bare(f.what)).join('; ');
  const why = verdict === first.verdict && flaws.length < named ? first.why : `${flaws.length === 1 ? 'Нашлось исключение' : 'Нашлись исключения'}: ${list}${flaws.length + lost > 5 ? ` и ещё ${flaws.length + lost - 5}` : ''}.`;
  const evidence = [...flaws.map((f): Evidence => ({ kind: 'quote', file: f.file, line: f.line!, quote: f.quote, status: 'verified', note: f.what, ...(f.place ? { place: f.place } : {}) })), ...first.evidence.filter((e) => e.status !== 'failed')];
  return { verdict, why, evidence: evidence.slice(0, EVIDENCE), flaws: flaws.slice(0, FLAWS) };
}

/**
 * Решает программа: исключение считается, только если его цитата нашлась в файле.
 * `named` — сколько исключений назвал первый ответ, `prior` — найденные в прошлый раз. `raw` — null, если поиск не удался.
 */
export async function weigh(first: Answer, named: number, prior: readonly Flaw[], raw: RawProbe | null, check: Check, reader: EvidenceReader, failure = ''): Promise<Weighed> {
  const flaws: Flaw[] = [];
  const refused: string[] = [];
  for (const [i, f] of (raw && raw.outcome !== 'clean' ? raw.flaws : []).entries()) {
    const e = await proven(f, check, reader);
    if (typeof e === 'string') refused.push(raw!.flaws.length > 1 ? `${i + 1}-е — ${e}` : e);
    else put(flaws, { ...f, line: e.line!, ...(e.place ? { place: e.place } : {}) });
  }
  const fresh = [...flaws];
  // Прежнее исключение само не проходит: его снимает исчезнувшая строка или названное исправление.
  const silent: number[] = [];
  for (const [i, f] of prior.entries()) {
    const lines = await reader.lines(f.file);
    const line = lines && stillThere(lines, f);
    if (!line) continue;
    if (flaws.some((x) => same(x, { ...f, line }))) { put(flaws, { ...f, line }); continue; }
    let gone = false;
    for (const x of raw?.fixed ?? []) {
      const e = x.n === i + 1 ? await proven(x, check, reader) : '';
      if (typeof e === 'string') continue;
      if (!same({ what: '', harm: false, file: x.file, quote: x.quote, line: e.line! }, { ...f, line }) || repairs(x.quote, f)) gone = true;
    }
    if (gone) continue;
    silent.push(i + 1);
    flaws.push({ ...f, line });
  }
  const places: string[] = [];
  for (const p of raw?.places ?? []) if (places.length < PLACES && await reader.lines(p.file)) places.push(p.what ? `${p.file}: ${p.what}` : p.file);

  const was = first.verdict;
  const searched = fresh.length > 0 || (raw?.outcome === 'clean' && places.length > 0);
  const rest = { searched, raw: raw && { ...raw, flaws: fresh } };
  if (flaws.length > 0) {
    const { flaws: kept, ...said } = concluded(first, named, flaws, check);
    return {
      ...rest,
      answer: { ...first, ...said, probe: { outcome: 'found', was, places, flaws: kept, ...(searched ? {} : { note: raw ? 'модель не закончила просмотр' : failure || 'поиск не удался' }) } },
      ...(raw && silent.length > 0 ? { problem: `Не сказано о прежних исключениях: ${silent.map((n) => `№${n}`).join(', ')}. Каждое назови снова или покажи исправление в fixed` } : {}),
    };
  }
  const skipped = (note: string, problem?: string): Weighed => ({ ...rest, answer: { ...first, probe: { outcome: 'skipped', was, places, flaws: [], note } }, ...(problem ? { problem } : {}) });
  if (!raw) return skipped(failure || 'поиск не удался');
  if (raw.outcome === 'late') return skipped('модель не успела просмотреть всё', 'Просмотр не закончен: досмотри оставшееся, начиная с самых важных мест, и назови эти места в places. «Не нашёл» — только если досмотрел');
  if (raw.outcome === 'found') return skipped(`модель назвала исключение, но не подтвердила его: ${(refused[0]?.replace(/^\d+-е — /, '') ?? 'нет цитаты').toLowerCase()}`, `${refused.length > 1 ? 'Исключения не приняты' : 'Исключение не принято'}: ${refused.join('; ') || 'нет цитаты'}`);
  if (places.length === 0) return skipped('модель не назвала, что просмотрела', 'В places нет ни одного файла из снимка');
  return { ...rest, answer: { ...first, probe: { outcome: 'clean', was, places, flaws: [] } } };
}

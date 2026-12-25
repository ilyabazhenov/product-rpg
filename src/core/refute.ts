import { bare, findQuote, verifyEvidence, type EvidenceReader } from './evidence.ts';
import { again, graded, gradeOf, isMinor, softened, twice } from './rank.ts';
import type { Answer, Check, Evidence, Flaw, Near, Probe, Verdict } from './types.ts';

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
  /** Столько находок не поместилось в форму. */
  cut?: number;
  why: string;
}

/** Больше стольких исключений — уже не «почти». */
const FEW = 3;
export const PLACES = 30;
/** Столько мест храним: не названное в задании агент не исправит. */
export const FLAWS = 40;
const EVIDENCE = 8;

/** Опровергаем только «да» и «почти» модели там, где хватает одного пропущенного места. */
export const huntable = (a: Answer, check: Check): boolean => check.hunt !== undefined && a.judge.by === 'model' && (a.verdict === 'yes' || a.verdict === 'almost');

/** На месте секрета в сохранённой цитате стоит пометка: такую строку узнаём по остальным кускам. */
export const MASK = /\[[^\][]*скрыт[^\][]*\]/;
export function stillThere(lines: readonly string[], f: Flaw): number | null {
  const at = findQuote(lines, f.quote, f.line ?? 1);
  if (at || !MASK.test(f.quote)) return at;
  const row = f.quote.split('\n').find((l) => MASK.test(l))!.trim();
  const parts = row.split(MASK).map((s) => s.trim()).filter(Boolean);
  // На месте секрета пусто — его убрали. Таких строк бывает несколько: берём ближайшую к названной.
  const hits = lines.flatMap((l, i) => (parts.length > 0 && parts.every((s) => l.includes(s)) && l.trim() !== row.replace(MASK, '').trim() ? [i + 1] : []));
  return hits.length === 0 ? null : hits.reduce((a, b) => (Math.abs(b - (f.line ?? 1)) < Math.abs(a - (f.line ?? 1)) ? b : a));
}

export const rowsOf = (quote: string): string[] => quote.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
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
/** Вместо секрета в цитате пометка, и под неё подошёл бы и новый секрет: такое место не принимаем и не узнаём. */
export const isSealed = (f: Flaw): boolean => MASK.test(f.quote) || (f.near?.rows.some((r) => MASK.test(r)) ?? false);
/** Одно ли это место: тот же файл, та же строка целиком и хотя бы один прежний сосед. Строка в файле не одна — нужны оба соседа. */
export function isSpot(a: Flaw, b: Flaw): boolean {
  if (a.file !== b.file || isSealed(a) || isSealed(b)) return false;
  const [x, y] = [a.near, b.near];
  // Соседей в старом ответе нет: узнаём только саму эту находку.
  if (!x || !y) return a.quote === b.quote && a.line === b.line && !x?.twin && !y?.twin;
  if (!sameText(a, b) || !x.rows.some((r) => y.rows.includes(r))) return false;
  const [up, down] = [x.up === y.up, x.down === y.down];
  if (x.twin || y.twin) return up && down;
  return (up && x.up !== null) || (down && x.down !== null) || (up && down);
}
/** На столько строк место сдвигается от правки рядом. */
export const CLOSE = 3;
const worded = (f: Flaw): Flaw => ({ ...f, quote: rowsOf(f.quote).filter((r) => /[\p{L}\p{N}]/u.test(r)).join('\n') || f.quote });
/** Тот же файл и общая строка со словами: одной скобки мало. */
export const sameWords = (a: Flaw, b: Flaw): boolean => sameText(worded(a), worded(b));
/** Цитату того же места взяли длиннее: прежние строки внутри новой, и сосед прежний, хоть и попал в неё. */
function isInside(a: Near, b: Near): boolean {
  if (a.rows.length === 0 || a.rows.length > b.rows.length) return false;
  return b.rows.some((_, i) => {
    if (!a.rows.every((r, k) => b.rows[i + k] === r)) return false;
    const words = (list: readonly string[]): string | undefined => list.find((l) => WORDY.test(l));
    const up = a.up === (words(b.rows.slice(0, i).reverse()) ?? b.up);
    const down = a.down === (words(b.rows.slice(i + a.rows.length)) ?? b.down);
    return a.twin || b.twin ? up && down : (up && a.up !== null) || (down && a.down !== null);
  });
}
/**
 * Та же находка в другом ответе: по соседним строкам, а сменились и они — по словам совсем рядом. Похожая строка вдали — другое место.
 * Соседей не знаем или строка с секретом — остаются слова; место с секретом не равно месту без него.
 */
export function samePlace(a: Flaw, b: Flaw): boolean {
  if (MASK.test(a.quote) !== MASK.test(b.quote) || !sameWords(a, b)) return false;
  if (!a.near || !b.near || isSealed(a) || isSealed(b)) return true;
  return isSpot(a, b) || isInside(a.near, b.near) || isInside(b.near, a.near) || Math.abs((a.line ?? 0) - (b.line ?? 0)) <= CLOSE;
}
/** Проверка, для которой программа находит места сама: чужое не должно стать командой, запросом, разметкой или путём. */
export const MAPPED = 'Б4';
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
/** Строка с буквами: скобка и пустая строка места не выдают. */
const WORDY = /\p{L}/u;
const LONG = 300;
/** Где в файле стоит эта цитата: номера строк. */
export function spots(lines: readonly string[], quote: string): number[] {
  const out: number[] = [];
  for (let from = 0; from < lines.length;) {
    const at = findQuote(lines.slice(from), quote, 1);
    if (!at) break;
    out.push(from + at);
    from += at;
  }
  return out;
}
/** Что стоит вокруг места. `hide` убирает секреты до обрезки: половину ключа уже не узнать. */
export function nearOf(lines: readonly string[], f: Pick<Flaw, 'quote' | 'line'>, hide: (s: string) => string): Near {
  const clip = (s: string): string => hide(s.replace(/\s+/g, ' ').trim()).slice(0, LONG);
  const from = (f.line ?? 1) - 1;
  const rows: string[] = [];
  let end = from;
  for (let left = rowsOf(f.quote).length; end < lines.length && left > 0; end += 1) if (lines[end]!.trim()) { rows.push(clip(lines[end]!)); left -= 1; }
  const up = lines.slice(0, from).findLast((l) => WORDY.test(l));
  const down = lines.slice(end).find((l) => WORDY.test(l));
  return { rows, up: up === undefined ? null : clip(up), down: down === undefined ? null : clip(down), ...(spots(lines, f.quote).length > 1 ? { twin: true } : {}) };
}
/** Добавить находку; то же место второй раз не считаем, но большую важность, названную хоть раз, помним. */
function put(list: Flaw[], f: Flaw): void {
  const i = list.findIndex((x) => same(x, f));
  if (i < 0) list.push(f); else list[i] = twice(list[i]!, f);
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
  /** Места задания, о которых модель не сказала прямо, исправлены ли они: номера из вопроса. */
  mute?: number[];
  /** Места задания, об исправлении которых модель сказала, а программа нашла показанную строку. */
  closed?: number[];
}

/** Два круга одного поиска: повтор дополняет первый, а не отменяет его находок. */
export const combine = (first: RawProbe, next: RawProbe): RawProbe => ({
  ...next, outcome: first.flaws.length > 0 && next.outcome !== 'late' ? 'found' : next.outcome, places: [...first.places, ...next.places.filter((p) => !first.places.some((x) => x.file === p.file && x.what === p.what))],
  flaws: [...first.flaws, ...(next.outcome === 'clean' ? [] : next.flaws)], fixed: [...first.fixed, ...next.fixed],
  ...(first.cut || next.cut ? { cut: Math.max(first.cut ?? 0, next.cut ?? 0) } : {}),
  ...(first.seen || next.seen ? { seen: [...new Set([...first.seen ?? [], ...next.seen ?? []])] } : {}),
});

/** Объяснение составила программа из найденных исключений. Слова модели сюда не относятся: в них может быть сказано больше. */
export const isFlawList = (why: string): boolean => /^(Нашлось исключение|Нашлись исключения): /.test(why);

/** Объяснение из находок. `lost` — сколько найденных не сохранили. */
export const listed = (flaws: readonly Flaw[], lost = 0): string => `${flaws.length === 1 ? 'Нашлось исключение' : 'Нашлись исключения'}: ${flaws.slice(0, 5).map((f) => bare(f.what)).join('; ')}${flaws.length + lost > 5 ? ` и ещё ${flaws.length + lost - 5}` : ''}.`;

/** Ответ по найденным исключениям: `first` — каким он был до поиска, `named` — сколько исключений он назвал сам, `lost` — сколько найденных не сохранили. */
export function concluded(first: Answer, named: number, found: readonly Flaw[], check: Check, lost = 0): Pick<Answer, 'verdict' | 'why' | 'evidence'> & { flaws: Flaw[] } {
  const flaws = [...found].sort((a, b) => Number(b.harm) - Number(a.harm));
  const total = Math.max(flaws.length + lost, first.verdict === 'almost' ? named : 0);
  // «Нет» до поиска могло стоять не только на этих местах: лучше от них оно не становится. Из «неизвестно» находка делает «нет»: остального никто не подтвердил.
  const verdict: Verdict = first.verdict === 'no' || first.verdict === 'unknown' || check.strict || flaws.some((f) => f.harm) || total > FEW ? 'no' : 'almost';
  // Ответ назвал больше, чем подтвердилось, и понизили его не сами находки: его слова полнее.
  const why = first.verdict === 'no' || (first.verdict === 'almost' && flaws.length < named && !flaws.some((f) => f.harm)) ? first.why : listed(flaws, lost);
  const evidence = [...flaws.map((f): Evidence => ({ kind: 'quote', file: f.file, line: f.line!, quote: f.quote, status: 'verified', note: f.what })), ...first.evidence.filter((e) => e.status !== 'failed')];
  return { verdict, why, evidence: evidence.slice(0, EVIDENCE), flaws: flaws.slice(0, FLAWS) };
}

const STRICT = 'В этой проверке хватает одного исключения, поэтому «нет», а не «почти».';
/** Поиск закончен, и мест в силе нет. `left` — сколько названных первым ответом исключений он не подтвердил мелочами: они остаются. `all` — подтвердил каждое. */
function rested(first: Answer, left: number, all: boolean, check: Check): Pick<Answer, 'verdict' | 'why'> {
  const { verdict, why } = first;
  if (verdict !== 'almost') return { verdict, why };
  if (all && first.evidence.some((e) => e.status !== 'failed')) return { verdict: 'yes', why: why.replace(/ ?Кроме: .*$/s, '') || 'Выполнено, остались только мелочи.' };
  if (check.strict) return { verdict: 'no', why: `${why} ${STRICT}` };
  return { verdict: left > FEW ? 'no' : verdict, why };
}

/** Все показанные находки приняли, а были и другие. */
export const PARTIAL = 'Все показанные находки вы приняли, но список был неполным: проверьте заново';
/** То же, когда всё показанное — мелочи. */
const TRIFLES = 'Все показанные находки — мелочи, но список был неполным: проверьте заново';

/** Находка и принял ли её человек. */
export interface Sorted { flaw: Flaw; taken: boolean }
/** Все находки поиска в прежнем порядке, вместе с принятыми, а за ними мелочи. */
export function union(p: Probe): Sorted[] {
  const out = p.flaws.map((flaw): Sorted => ({ flaw, taken: false }));
  for (const { at, flaw } of p.taken ?? []) out.splice(at, 0, { flaw, taken: true });
  return [...out, ...(p.minor ?? []).map((flaw): Sorted => ({ flaw, taken: false }))];
}
/** Разложить находки: какие в силе, какие приняты и где они стояли. */
export const sorted = (list: readonly Sorted[]): Pick<Probe, 'flaws' | 'taken'> => ({
  flaws: list.flatMap((x) => (x.taken ? [] : [x.flaw])),
  ...(list.some((x) => x.taken) ? { taken: list.flatMap((x, at) => (x.taken ? [{ at, flaw: x.flaw }] : [])) } : {}),
});

/** Ответ по находкам поиска за вычетом принятых человеком. Не хватает данных — «неизвестно», а не «да». `probe` — остальное о поиске: чем кончился, что просмотрено. */
export function tally(first: Answer, named: number, list: readonly Sorted[], check: Check, probe: Probe): Answer {
  const { minor: _, ...found } = probe;
  const every = list.map((x) => ({ ...x, flaw: graded(x.flaw) }));
  // Мелочь в счёт не идёт, даже если её когда-то приняли.
  const [all, small] = [every.filter((x) => x.taken || !isMinor(x.flaw)).sort((a, b) => Number(b.flaw.harm) - Number(a.flaw.harm)), every.filter((x) => isMinor(x.flaw))];
  const known = new Set(small.flatMap((x) => x.flaw.named ?? []));
  const left = Math.max(0, named - known.size);
  const minor = small.flatMap((x) => (x.taken ? [] : [x.flaw])).slice(0, FLAWS);
  // Поиск не закончен — «почти» не становится «да»: о чём он промолчал, не известно.
  const calm = rested(first, left, named > 0 && left === 0 && !probe.note, check);
  const count = all.filter((x) => !isMinor(x.flaw)).map((x) => x.flaw);
  const { flaws: kept, ...whole } = count.length > 0 ? concluded(first, left, count, check, probe.cut) : { flaws: [], ...calm, evidence: first.evidence };
  const flaws = [...kept, ...all.filter((x) => isMinor(x.flaw)).map((x) => x.flaw)];
  const cut = (probe.cut ?? 0) + all.length - flaws.length;
  const { taken, flaws: rest } = sorted(all.filter((x) => x.taken || flaws.includes(x.flaw)));
  const about: Probe = { ...found, flaws: rest, ...(minor.length > 0 ? { minor } : {}), first: { why: first.why, evidence: first.evidence, named }, ...(cut > 0 ? { cut } : {}) };
  const short = (why: string): Partial<Answer> => (cut > 0 && (first.verdict === 'yes' || first.verdict === 'almost') ? { verdict: 'unknown', why } : {});
  if (!taken) return rest.length > 0 ? { ...first, ...whole, probe: { ...about, outcome: 'found' } } : { ...first, ...calm, ...short(TRIFLES), probe: { ...about, outcome: probe.note ? 'skipped' : 'clean' } };
  const agreed = { ...about, taken, full: whole };
  if (rest.length > 0) { const { flaws: __, ...said } = concluded(first, left, rest, check, cut); return { ...first, ...said, probe: { ...agreed, outcome: 'found' } }; }
  return { ...first, ...calm, ...short(PARTIAL), probe: { ...agreed, outcome: probe.note ? 'skipped' : 'clean' } };
}

/**
 * Прежде ответ (`was`) не был «да», теперь его места (`places`) — мелочи, но новый поиск не закончен: что он пропустил рядом, не известно. «Да» такой ответ не даёт, сколько бы раз поиск ни срывался.
 * Правим и то, от чего ответ считают заново: рядом может лежать важная находка, и человек её потом примет.
 */
export function unfinished(was: Verdict | undefined, places: readonly Flaw[], now: Answer, check: Pick<Check, 'strict'>): Answer {
  const p = now.probe;
  if (!p?.note || (now.verdict !== 'yes' && p.was !== 'yes') || !was || was === 'yes' || was === 'na') return now;
  if (!places.some((f) => p.minor?.some((m) => sameText(f, m)))) return now;
  const said = { verdict: check.strict ? 'no' as const : 'almost' as const, why: `Прежние места оказались мелочами, но поиск не закончен: ${p.note}. Проверьте заново.` };
  const probe: Probe = { ...p, was: 'almost', ...(p.first ? { first: { ...p.first, why: said.why } } : {}), ...(p.full?.verdict === 'yes' ? { full: { ...p.full, ...said } } : {}) };
  return { ...now, ...(now.verdict === 'yes' ? said : {}), probe };
}

/** Тот же ответ без находок, которые перепроверка не подтвердила. Они остаются в нём отдельным списком. */
export function without(a: Answer, gone: readonly Flaw[], first: Answer, named: number, check: Check): Answer {
  const p = a.probe!;
  const { full: _, taken: __, ...bare } = p;
  const list = union(p).filter((x) => !gone.includes(x.flaw));
  const probe: Probe = { ...bare, flaws: [], ...(gone.length > 0 ? { doubted: [...gone, ...(p.doubted ?? []).filter((d) => !gone.some((g) => sameText(g, d)))].slice(0, FLAWS) } : {}) };
  const said = list.length > 0 ? tally(first, named, list, check, probe) : { ...first, ...rested(first, named, false, check), probe };
  return { ...a, verdict: said.verdict, why: said.why, evidence: said.evidence, probe: said.probe!.flaws.length > 0 ? said.probe! : { ...said.probe!, outcome: p.note ? 'skipped' : 'clean' } };
}

/**
 * Решает программа: исключение считается, только если его цитата нашлась в файле.
 * `named` — сколько исключений назвал первый ответ, `prior` — найденные в прошлый раз. `raw` — null, если поиск не удался.
 * `still` — места, которые человек принял и которые ещё на месте: ответ они не понижают, но лежат рядом с находками.
 * `goals` — сколько первых мест в `prior` названо в задании: о них нужен прямой ответ. Пропавшая строка ещё не исправление, её могли переписать иначе.
 */
export async function weigh(first: Answer, named: number, prior: readonly Flaw[], raw: RawProbe | null, check: Check, reader: EvidenceReader, failure = '', goals = 0, { still = [], hide = (s) => s, steady = () => false, gap = '', asked = Infinity }: { /** О скольких первых прежних находках спрашивали. Остальные стоят там, где код не менялся: молчать о них можно, и они остаются. */ asked?: number; /** Почему не закончила поиск одна из порций. */ gap?: string; still?: readonly Flaw[]; hide?: (s: string) => string; /** Файл прежней находки с тех пор не менялся: решённая важность держится. */ steady?: (f: Flaw) => boolean } = {}): Promise<Weighed> {
  const flaws: Flaw[] = [];
  /** Назвал то, что человек уже принял: это тоже состоявшийся поиск. */
  let heard = false;
  const refused: string[] = [];
  /** Потерю назвали, а строку не подтвердили: мимо такого не проходим, даже если рядом есть другие находки. */
  let lost = false;
  for (const [i, f] of (raw && raw.outcome !== 'clean' ? raw.flaws : []).entries()) {
    const e = await proven(f, check, reader);
    if (typeof e === 'string') { refused.push(raw!.flaws.length > 1 ? `${i + 1}-е — ${e}` : e); if (f.loss || f.harm) lost = true; }
    else if (still.some((s) => same(s, { ...f, line: e.line! }))) heard = true;
    else {
      const { named: which, ...bare } = f;
      const at = softened({ ...bare, ...(which && which <= named ? { named: which } : {}), line: e.line! }, check);
      // Мелочь в обязательной проверке подтверждает отдельный запрос.
      put(flaws, graded(check.wound && isMinor(at) ? { ...at, floor: 'important' } : at));
    }
  }
  const fresh = [...flaws];
  const blank = fresh.filter((f) => !gradeOf(f));
  /** Модель прямо назвала место исправленным и показала, что там теперь. Файла больше нет — показывать нечего. */
  const told = async (n: number, gone: boolean): Promise<boolean> => {
    for (const x of raw?.fixed ?? []) if (x.n === n && (gone || typeof await proven(x, check, reader) !== 'string')) return true;
    return false;
  };
  // Прежнее исключение само не проходит: его снимает исчезнувшая строка или названное исправление.
  const silent: number[] = [];
  /** Не подтвердившиеся раньше, о которых снова промолчали: помним, но ответ они не понижают. */
  const doubted: Flaw[] = [];
  const mute: number[] = [];
  const closed: number[] = [];
  // Номер исключения относится к прошлому ответу: у нынешнего они свои.
  for (const [i, { named: _, ...f }] of prior.entries()) {
    const lines = await reader.lines(f.file);
    const line = lines && stillThere(lines, f);
    if (!line) {
      if (i >= goals) continue;
      if (await told(i + 1, lines === null)) closed.push(i + 1);
      // Назвали нарушение в том же файле — место могло остаться в другом виде: исправленным его не считаем, но ответ есть.
      else if (!flaws.some((x) => x.file === f.file)) mute.push(i + 1);
      continue;
    }
    const at = flaws.findIndex((x) => same(x, { ...f, line }));
    if (at >= 0) { if (!f.doubt) flaws[at] = again({ ...f, line }, flaws[at]!, steady(f)); continue; }
    let gone = false;
    for (const x of raw?.fixed ?? []) {
      const e = x.n === i + 1 ? await proven(x, check, reader) : '';
      if (typeof e === 'string') continue;
      if (!same({ what: '', harm: false, file: x.file, quote: x.quote, line: e.line! }, { ...f, line }) || repairs(x.quote, f)) gone = true;
    }
    if (gone) { if (i < goals) closed.push(i + 1); continue; }
    if (f.doubt) { doubted.push({ ...f, line }); continue; }
    // О мелочи молчать можно: она остаётся мелочью.
    if (!isMinor(f) && i < asked) silent.push(i + 1);
    flaws.push({ ...f, line });
  }
  const places: string[] = [];
  for (const p of raw?.places ?? []) if (places.length < PLACES && await reader.lines(p.file)) places.push(p.what ? `${p.file}: ${p.what}` : p.file);

  /** Поиск не закончен: не досмотрел или назвал исключение, которое не подтвердил. */
  const open: { note: string; problem: string } | null = raw?.outcome === 'late' ? { note: 'модель не успела просмотреть всё', problem: 'Просмотр не закончен: досмотри оставшееся, начиная с самых важных мест, и назови эти места в places. «Не нашёл» — только если досмотрел' }
    : raw?.outcome === 'found' && (refused.length > 0 || (fresh.length === 0 && !heard)) ? { note: `модель назвала исключение, но не подтвердила его: ${(refused[0]?.replace(/^\d+-е — /, '') ?? 'нет цитаты').toLowerCase()}`, problem: `${refused.length > 1 ? 'Исключения не приняты' : 'Исключение не принято'}: ${refused.join('; ') || 'нет цитаты'}` } : null;
  // Важная находка ответ уже понизила. Мелочь его не меняет, поэтому незаконченный поиск за ней не прячем: переспрашиваем, как без находок.
  const soft = flaws.every((f) => { const { floor: _, ...x } = f; return isMinor(x); });
  const was = first.verdict;
  const searched = (fresh.length > 0 && !(soft && open)) || (heard && !open) || (raw?.outcome === 'clean' && places.length > 0);
  const rest = { searched, raw: raw && { ...raw, flaws: fresh }, ...(mute.length > 0 ? { mute } : {}), ...(goals > 0 ? { closed } : {}) };
  const unsaid = mute.length > 0 ? `Не сказано, исправлены ли места задания: ${mute.map((n) => `№${n}`).join(', ')}. Прежней строки там нет. Осталось нарушение — назови его в flaws, исправлено — дай в fixed номер и строку, которая стоит там теперь` : '';
  const agreed = still.map((flaw): Sorted => ({ flaw, taken: true }));
  const old = doubted.length > 0 ? { doubted: doubted.slice(0, FLAWS) } : {};
  /** Находок в силе нет. Принятые помним: вернут — ответ станет ниже. */
  const quiet = (about: Probe): Answer => settled({ ...about, ...old });
  const settled = (probe: Probe): Answer => (agreed.length > 0 ? tally(first, named, agreed, check, { ...probe, ...(raw?.cut ? { cut: raw.cut } : {}) }) : { ...first, ...rested(first, named, false, check), probe });
  if (flaws.length > 0) {
    const at = await Promise.all(flaws.map(async (f): Promise<Flaw> => { const lines = await reader.lines(f.file); return lines ? { ...f, near: nearOf(lines, f, hide) } : f; }));
    return {
      ...rest,
      answer: tally(first, named, [...at.map((flaw) => ({ flaw, taken: false })), ...agreed], check, { outcome: 'found', was, places, flaws: [], ...old, ...(raw?.cut ? { cut: raw.cut } : {}), ...(gap || open || !searched ? { note: gap || open?.note || (raw ? 'модель не закончила просмотр' : failure || 'поиск не удался') } : {}) }),
      ...(raw && (silent.length > 0 || unsaid || blank.length > 0 || (open && (soft || lost))) ? { problem: [open && (soft || lost) ? open.problem : '', silent.length > 0 ? `Не сказано о прежних исключениях: ${silent.map((n) => `№${n}`).join(', ')}. Каждое назови снова или покажи исправление в fixed` : '', unsaid, blank.length > 0 ? `Не хватает way, cost или story у исключений: ${blank.map((f) => `«${bare(f.what)}» (${f.file}:${f.line})`).join('; ')}. Повтори каждое в flaws вместе с ними` : ''].filter(Boolean).join('. ') } : {}),
    };
  }
  const skipped = (note: string, problem?: string): Weighed => ({ ...rest, answer: quiet({ outcome: 'skipped', was, places, flaws: [], note }), ...(problem ? { problem } : {}) });
  if (!raw) return skipped(failure || 'поиск не удался');
  if (open) return skipped(open.note, open.problem);
  if (places.length === 0 && !heard) return skipped('модель не назвала, что просмотрела', 'В places нет ни одного файла из снимка');
  return { ...rest, answer: quiet({ outcome: 'clean', was, places, flaws: [] }), ...(unsaid ? { problem: unsaid } : {}) };
}

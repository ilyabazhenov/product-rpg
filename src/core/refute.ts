import { bare, findQuote, verifyEvidence, type EvidenceReader } from './evidence.ts';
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
const PLACES = 30;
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
  /** Места задания, о которых модель не сказала прямо, исправлены ли они: номера из вопроса. */
  mute?: number[];
  /** Места задания, об исправлении которых модель сказала, а программа нашла показанную строку. */
  closed?: number[];
}

/** Два круга одного поиска: повтор дополняет первый, а не отменяет его находок. */
export const combine = (first: RawProbe, next: RawProbe): RawProbe => ({
  ...next, outcome: first.flaws.length > 0 ? 'found' : next.outcome, places: [...first.places, ...next.places.filter((p) => !first.places.some((x) => x.file === p.file && x.what === p.what))],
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
  const why = first.verdict === 'no' || (verdict === first.verdict && flaws.length < named) ? first.why : listed(flaws, lost);
  const evidence = [...flaws.map((f): Evidence => ({ kind: 'quote', file: f.file, line: f.line!, quote: f.quote, status: 'verified', note: f.what, ...(f.place ? { place: f.place } : {}) })), ...first.evidence.filter((e) => e.status !== 'failed')];
  return { verdict, why, evidence: evidence.slice(0, EVIDENCE), flaws: flaws.slice(0, FLAWS) };
}

/** Все показанные находки приняли, а были и другие. */
export const PARTIAL = 'Все показанные находки вы приняли, но список был неполным: проверьте заново';

/** Находка и принял ли её человек. */
export interface Sorted { flaw: Flaw; taken: boolean }
/** Все находки поиска в прежнем порядке, вместе с принятыми. */
export function union(p: Probe): Sorted[] {
  const out = p.flaws.map((flaw): Sorted => ({ flaw, taken: false }));
  for (const { at, flaw } of p.taken ?? []) out.splice(at, 0, { flaw, taken: true });
  return out;
}
/** Разложить находки: какие в силе, какие приняты и где они стояли. */
export const sorted = (list: readonly Sorted[]): Pick<Probe, 'flaws' | 'taken'> => ({
  flaws: list.flatMap((x) => (x.taken ? [] : [x.flaw])),
  ...(list.some((x) => x.taken) ? { taken: list.flatMap((x, at) => (x.taken ? [{ at, flaw: x.flaw }] : [])) } : {}),
});

/** Ответ по находкам поиска за вычетом принятых человеком. Не хватает данных — «неизвестно», а не «да». `probe` — остальное о поиске: чем кончился, что просмотрено. */
export function tally(first: Answer, named: number, list: readonly Sorted[], check: Check, probe: Probe): Answer {
  const all = [...list].sort((a, b) => Number(b.flaw.harm) - Number(a.flaw.harm));
  const { flaws, ...whole } = concluded(first, named, all.map((x) => x.flaw), check, probe.cut);
  const cut = (probe.cut ?? 0) + all.length - flaws.length;
  const { taken, flaws: rest } = sorted(all.filter((x) => x.taken || flaws.includes(x.flaw)));
  const about: Probe = { ...probe, flaws: rest, first: { why: first.why, evidence: first.evidence, named }, ...(cut > 0 ? { cut } : {}) };
  if (!taken) return { ...first, ...whole, probe: { ...about, outcome: 'found' } };
  const kept = { ...about, taken, full: whole };
  if (rest.length > 0) { const { flaws: _, ...said } = concluded(first, named, rest, check, cut); return { ...first, ...said, probe: { ...kept, outcome: 'found' } }; }
  return { ...first, ...(cut > 0 && (first.verdict === 'yes' || first.verdict === 'almost') ? { verdict: 'unknown' as const, why: PARTIAL } : {}), probe: kept };
}

/** Тот же ответ без находок, которые перепроверка не подтвердила. Они остаются в нём отдельным списком. */
export function without(a: Answer, gone: readonly Flaw[], first: Answer, named: number, check: Check): Answer {
  const p = a.probe!;
  const { full: _, taken: __, ...bare } = p;
  const list = union(p).filter((x) => !gone.includes(x.flaw));
  const probe: Probe = { ...bare, flaws: [], ...(gone.length > 0 ? { doubted: [...gone, ...(p.doubted ?? []).filter((d) => !gone.some((g) => sameText(g, d)))].slice(0, FLAWS) } : {}) };
  const said = list.length > 0 ? tally(first, named, list, check, probe) : { ...first, probe };
  return { ...a, verdict: said.verdict, why: said.why, evidence: said.evidence, probe: said.probe!.flaws.length > 0 ? said.probe! : { ...said.probe!, outcome: p.note ? 'skipped' : 'clean' } };
}

/**
 * Решает программа: исключение считается, только если его цитата нашлась в файле.
 * `named` — сколько исключений назвал первый ответ, `prior` — найденные в прошлый раз. `raw` — null, если поиск не удался.
 * `still` — места, которые человек принял и которые ещё на месте: ответ они не понижают, но лежат рядом с находками.
 * `goals` — сколько первых мест в `prior` названо в задании: о них нужен прямой ответ. Пропавшая строка ещё не исправление, её могли переписать иначе.
 */
export async function weigh(first: Answer, named: number, prior: readonly Flaw[], raw: RawProbe | null, check: Check, reader: EvidenceReader, failure = '', goals = 0, { still = [], hide = (s) => s }: { still?: readonly Flaw[]; hide?: (s: string) => string } = {}): Promise<Weighed> {
  const flaws: Flaw[] = [];
  /** Назвал то, что человек уже принял: это тоже состоявшийся поиск. */
  let heard = false;
  const refused: string[] = [];
  for (const [i, f] of (raw && raw.outcome !== 'clean' ? raw.flaws : []).entries()) {
    const e = await proven(f, check, reader);
    if (typeof e === 'string') refused.push(raw!.flaws.length > 1 ? `${i + 1}-е — ${e}` : e);
    else if (still.some((s) => same(s, { ...f, line: e.line! }))) heard = true;
    else put(flaws, { ...f, line: e.line!, ...(e.place ? { place: e.place } : {}) });
  }
  const fresh = [...flaws];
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
  for (const [i, f] of prior.entries()) {
    const lines = await reader.lines(f.file);
    const line = lines && stillThere(lines, f);
    if (!line) {
      if (i >= goals) continue;
      if (await told(i + 1, lines === null)) closed.push(i + 1);
      // Назвали нарушение в том же файле — место могло остаться в другом виде: исправленным его не считаем, но ответ есть.
      else if (!flaws.some((x) => x.file === f.file)) mute.push(i + 1);
      continue;
    }
    if (flaws.some((x) => same(x, { ...f, line }))) { if (!f.doubt) put(flaws, { ...f, line }); continue; }
    let gone = false;
    for (const x of raw?.fixed ?? []) {
      const e = x.n === i + 1 ? await proven(x, check, reader) : '';
      if (typeof e === 'string') continue;
      if (!same({ what: '', harm: false, file: x.file, quote: x.quote, line: e.line! }, { ...f, line }) || repairs(x.quote, f)) gone = true;
    }
    if (gone) { if (i < goals) closed.push(i + 1); continue; }
    if (f.doubt) { doubted.push({ ...f, line }); continue; }
    silent.push(i + 1);
    flaws.push({ ...f, line });
  }
  const places: string[] = [];
  for (const p of raw?.places ?? []) if (places.length < PLACES && await reader.lines(p.file)) places.push(p.what ? `${p.file}: ${p.what}` : p.file);

  const was = first.verdict;
  const searched = fresh.length > 0 || heard || (raw?.outcome === 'clean' && places.length > 0);
  const rest = { searched, raw: raw && { ...raw, flaws: fresh }, ...(mute.length > 0 ? { mute } : {}), ...(goals > 0 ? { closed } : {}) };
  const unsaid = mute.length > 0 ? `Не сказано, исправлены ли места задания: ${mute.map((n) => `№${n}`).join(', ')}. Прежней строки там нет. Осталось нарушение — назови его в flaws, исправлено — дай в fixed номер и строку, которая стоит там теперь` : '';
  const agreed = still.map((flaw): Sorted => ({ flaw, taken: true }));
  const old = doubted.length > 0 ? { doubted: doubted.slice(0, FLAWS) } : {};
  /** Находок в силе нет. Принятые помним: вернут — ответ станет ниже. */
  const quiet = (about: Probe): Answer => settled({ ...about, ...old });
  const settled = (probe: Probe): Answer => (agreed.length > 0 ? tally(first, named, agreed, check, { ...probe, ...(raw?.cut ? { cut: raw.cut } : {}) }) : { ...first, probe });
  if (flaws.length > 0) {
    const at = await Promise.all(flaws.map(async (f): Promise<Flaw> => { const lines = await reader.lines(f.file); return lines ? { ...f, near: nearOf(lines, f, hide) } : f; }));
    return {
      ...rest,
      answer: tally(first, named, [...at.map((flaw) => ({ flaw, taken: false })), ...agreed], check, { outcome: 'found', was, places, flaws: [], ...old, ...(raw?.cut ? { cut: raw.cut } : {}), ...(searched ? {} : { note: raw ? 'модель не закончила просмотр' : failure || 'поиск не удался' }) }),
      ...(raw && (silent.length > 0 || unsaid) ? { problem: [silent.length > 0 ? `Не сказано о прежних исключениях: ${silent.map((n) => `№${n}`).join(', ')}. Каждое назови снова или покажи исправление в fixed` : '', unsaid].filter(Boolean).join('. ') } : {}),
    };
  }
  const skipped = (note: string, problem?: string): Weighed => ({ ...rest, answer: quiet({ outcome: 'skipped', was, places, flaws: [], note }), ...(problem ? { problem } : {}) });
  if (!raw) return skipped(failure || 'поиск не удался');
  if (raw.outcome === 'late') return skipped('модель не успела просмотреть всё', 'Просмотр не закончен: досмотри оставшееся, начиная с самых важных мест, и назови эти места в places. «Не нашёл» — только если досмотрел');
  if (raw.outcome === 'found' && !(heard && refused.length === 0)) return skipped(`модель назвала исключение, но не подтвердила его: ${(refused[0]?.replace(/^\d+-е — /, '') ?? 'нет цитаты').toLowerCase()}`, `${refused.length > 1 ? 'Исключения не приняты' : 'Исключение не принято'}: ${refused.join('; ') || 'нет цитаты'}`);
  if (places.length === 0 && !heard) return skipped('модель не назвала, что просмотрела', 'В places нет ни одного файла из снимка');
  return { ...rest, answer: quiet({ outcome: 'clean', was, places, flaws: [] }), ...(unsaid ? { problem: unsaid } : {}) };
}

import { gradeOf, isMinor, rankBy, rankOf } from '../core/rank.ts';
import type { Goals } from '../core/quest.ts';
import { isFlawList, samePlace } from '../core/refute.ts';
import type { Answer, Evidence, Flaw, Probe } from '../core/types.ts';
import { T } from './texts.ts';

/** Опасно ли место и почему: слова отдельной перепроверки. Обычная мелочь без неё пометки не получает. */
export const harmText = (f: Flaw): string | null => (f.recheck ? (f.harm ? T.stat.harm : T.stat.harmless)(f.recheck.why) : f.harm ? T.stat.harmRaw : null);

const RANKED = { critical: 0, important: 1, minor: 2 } as const;
/** Критичные первыми, остальные в прежнем порядке. */
export const byRank = (list: readonly Flaw[]): Flaw[] => [...list].sort((a, b) => RANKED[rankOf(a)] - RANKED[rankOf(b)]);
export interface RankTag { word: string; bad: boolean }
/** Метка находки. Важность не узнали — так и говорим: важной считаем из осторожности. */
export const rankTag = (f: Flaw): RankTag => { const r = rankOf(f); return { word: r === 'important' && !gradeOf(f) ? T.stat.rankless : T.stat.ranks[r], bad: r === 'critical' }; };
/** Почему важность такая: сценарий, оба ответа и чего они ещё ждут. У старых находок — слова прежней перепроверки. */
export function rankWhy(f: Flaw): string[] {
  const g = gradeOf(f);
  if (!g) return [harmText(f)].filter((x) => x !== null);
  const S = T.stat;
  const moved = rankBy(g) !== rankOf(f);
  return [g.story, [`${S.ways[g.way]}, ${S.costs[g.cost]}.`, f.recheck?.why, f.harm && !f.recheck && S.rankRaw, moved && (isMinor(f) ? S.rankSoft : f.floor ? S.rankFloor : S.rankLoss)].filter(Boolean).join(' ')];
}
/** Что нашлось, числом по важности. Важности нет ни у одной — прежние слова. */
export function foundText(p: Pick<Probe, 'flaws' | 'minor'>): string {
  const n = (f: (x: Flaw) => boolean): number => p.flaws.filter(f).length;
  if (!p.flaws.some(gradeOf) && !p.minor?.length) return T.stat.flaws(p.flaws.length);
  return T.stat.found(n((f) => rankOf(f) === 'critical'), n((f) => rankOf(f) !== 'critical' && !!gradeOf(f)), n((f) => rankOf(f) !== 'critical' && !gradeOf(f)), p.minor?.length ?? 0);
}

/** Исключение как доказательство: место и цитата. */
export const proofOf = (f: Flaw): Evidence & { rank: RankTag | null; under: string[] } => ({ kind: 'quote', file: f.file, ...(f.line ? { line: f.line } : {}), quote: f.quote, status: 'verified', note: f.what, rank: rankTag(f), under: rankWhy(f) });

/** На чём ответ держится помимо найденных исключений: у них своё место на экране. */
export function restOfProofs(a: Answer): Evidence[] {
  const found = a.probe?.outcome === 'found' ? a.probe.flaws : [];
  return a.evidence.filter((e) => !found.some((f) => f.what === e.note && f.file === e.file && f.quote === e.quote));
}

/** Все исключения ответа, даже те, чьи цитаты не вошли в доказательства. `listed` — объяснение ответа и есть их перечень. */
export function flawsOf(a: Answer | undefined): { flaws: Flaw[]; listed: boolean } {
  const flaws = a?.probe?.outcome === 'found' ? a.probe.flaws : [];
  return { flaws, listed: flaws.length > 0 && isFlawList(a!.why) };
}
/** Места, которые просит исправить само задание, и сколько у проверки других. Своих не осталось — показываем все: ответ держат они. */
export function goalFlaws(a: Answer | undefined, goals: Goals | undefined): { flaws: Flaw[]; listed: boolean; apart: number } {
  const all = flawsOf(a);
  const own = a && goals?.[a.id]?.length ? all.flaws.filter((f) => goals[a.id]!.some((p) => samePlace(p, f))) : [];
  return own.length > 0 ? { ...all, flaws: own, apart: all.flaws.length - own.length } : { ...all, apart: 0 };
}

/** Код, по которому ответили, ещё без коммита. «Сделано» говорим, только когда сделано: рядом с находкой это читалось бы как «уже исправлено». */
export const uncommittedText = (a: Answer): string | null => (!a.uncommitted ? null : a.verdict === 'no' || a.verdict === 'almost' ? T.stat.foundUncommitted : T.stat.uncommitted);

/** Чего о причине отказа ещё не сказано в самих проверках: одно и то же дважды не показываем. */
export const restOf = (reason: string, whys: readonly string[]): string => whys.reduce((s, w) => (w ? s.replace(w, '') : s), reason).replace(/\s+/g, ' ').trim();

const indent = (l: string): number => l.length - l.trimStart().length;
/** Цитату модель начинает с первого слова, а дальше оставляет отступы файла: без правки вторая строка улетает вправо. Меняются только пробелы. */
export function aligned(quote: string): string {
  const [first = '', ...rest] = quote.split('\n');
  const rows = rest.filter((l) => l.trim());
  if (rows.length === 0) return quote.trim();
  const least = Math.min(...rows.map(indent));
  // Отступ первой строки на месте — просто сдвигаем всё к краю.
  if (indent(first) > 0) { const cut = Math.min(indent(first), least); return [first, ...rest].map((l) => l.slice(cut)).join('\n').trimEnd(); }
  const inside = /[{([:]$/.test(first.trimEnd()) && !/^[\])}]/.test(rows.find((l) => indent(l) === least)!.trimStart());
  return [first, ...rest.map((l) => (l.trim() ? (inside && least > 0 ? '  ' : '') + l.slice(least) : ''))].join('\n').trimEnd();
}

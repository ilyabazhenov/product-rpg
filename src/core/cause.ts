import { weightOf, type Kit } from './checks.ts';
import { filesOf, ofProgram } from './change.ts';
import { isMark } from './marks.ts';
import { FACTS_DIR } from './evidence.ts';
import { isFresh, POINTS, shift, statLevel } from './levels.ts';
import { STAT_LETTERS } from './names.ts';
import { gradeOf, higher, isMinor, rankOf } from './rank.ts';
import { sameText, union } from './refute.ts';
import { STAGES, STATS, type Answer, type Answers, type Check, type Flaw, type Stage, type Stat, type Verdict } from './types.ts';

/** Почему сменился ответ. Имена остаются в файлах героев: старое не переиспользуем. */
export const CAUSES = ['said', 'form', 'proved', 'rules', 'strict', 'trial', 'split', 'lost', 'code', 'search', 'missed', 'learned', 'data', 'judge', 'unsure', 'again', 'cut', 'rank'] as const;
export type Cause = (typeof CAUSES)[number];
export type Group = 'you' | 'rules' | 'cut' | 'trial' | 'code' | 'model' | 'data' | 'unsure' | 'rank';
const GROUP: Record<Cause, Group> = {
  said: 'you', form: 'you', proved: 'data', rules: 'rules', strict: 'rules', search: 'rules', cut: 'cut', trial: 'trial', code: 'code',
  split: 'model', missed: 'model', judge: 'model', again: 'model', lost: 'data', learned: 'data', data: 'data', unsure: 'unsure', rank: 'rank',
};

export const CODE = ['same', 'apart', 'touched'] as const;
/** Код с прошлого ответа: не менялся, менялся в стороне, менялся в связанных файлах. */
export type CodeState = (typeof CODE)[number];

/** Причины, которые знает сам сценарий: искать их не нужно. */
export type Said = 'said' | 'form' | 'rules' | 'rank';
export interface ChangeItem { check: string; from: Verdict; to: Verdict; cause: Cause }
/** Как изменился уровень. `items` нет — причину не записывали: запись старая или это первая оценка. Пустой список — ответы прежние, сменился вес проверок или, если есть `stage`, их набор: продукт теперь для неё. `run` — номер запуска: его записи на экране одно событие; в старых записях нет. */
export interface Change { at: string; stat: Stat; from: number | null; to: number | null; note: string; code?: CodeState; items?: ChangeItem[]; stage?: Stage; run?: string; /** Уровень посчитан по проверенному. Нет — по старой формуле, где «неизвестно» весило как «нет». */ scale?: 2 }

/** Чем нынешний код отличается от того, по которому дан прежний ответ. */
export interface Compared { /** null — сравнить нельзя. Файлов, где правка прошла мимо процитированного, здесь нет. */ changed: readonly string[] | null; /** Такие файлы были: код менялся, но в стороне. */ aside?: boolean; /** Найденное сейчас исключение было и в прежнем коде. */ old: boolean; /** Правка задела файлы, по которым считает программа. Нет — неизвестно, по каким. */ near?: boolean }
const NOTHING: Compared = { changed: null, old: true };

/** Место ответа для сравнения «стало ниже»; «не подходит» ни с чем не сравниваем. */
export const lower = (a: Verdict, b: Verdict): boolean => a !== 'na' && b !== 'na' && POINTS[a] < POINTS[b];
const isCode = (f: string | undefined): boolean => f !== undefined && !f.includes(FACTS_DIR);
/** Файлы ответа. Расчёт называет их и в тексте замера: «4000 src/big.ts». */
const placesOf = (a: Answer): string[] => [...filesOf(a), ...(a.judge.by === 'program' ? a.evidence.flatMap((e) => e.output?.split(/\s+/) ?? []) : [])];
export const touches = (list: readonly (Answer | undefined)[], c: Compared): boolean => c.changed !== null && c.changed.length > 0 && (c.near === true || list.some((a) => a !== undefined && placesOf(a).some((f) => c.changed!.includes(f))));
/** Известно, на каких файлах держится ответ: только тогда о правке можно сказать, что она в стороне. */
const placed = (list: readonly (Answer | undefined)[], c: Compared): boolean => c.changed !== null && (c.changed.length === 0 || c.near !== undefined || list.some((a) => a?.evidence.some((e) => isCode(e.file))));

/** Сменилась только важность: прежние места все целы, а нового ничего не нашли. Исправлено хоть одно — это уже работа. */
export function byRank(p: Answer | undefined, n: Answer): boolean {
  // Поиск не закончен: ответ сдвинула не только важность.
  if (!p?.probe || !n.probe || n.probe.note || p.judge.by !== 'model' || n.judge.by !== 'model' || p.verdict === 'unknown' || n.verdict === 'unknown') return false;
  const [was, now] = [union(p.probe).map((x) => x.flaw), union(n.probe).map((x) => x.flaw)];
  const next = (f: Flaw): Flaw | undefined => now.find((x) => sameText(x, f));
  if (p.probe.flaws.some((f) => !next(f))) return false;
  if (lower(n.verdict, p.verdict)) {
    return n.probe.flaws.every((f) => was.some((x) => sameText(x, f))) && was.some((f) => { const x = next(f); return x !== undefined && gradeOf(x) !== undefined && higher(rankOf(x), rankOf(f)); });
  }
  if (!lower(p.verdict, n.verdict)) return false;
  // «Почти» держалось на исключениях, которые оказались мелочами.
  if (lower(n.probe.was, n.verdict)) return now.some(isMinor);
  return !lower(p.probe.was, n.verdict) && p.probe.flaws.some((f) => higher(rankOf(f), rankOf(next(f)!)));
}

/** Причина ищется по ответам программы: слово пользователя лежит поверх них. */
export function causeOf(was: Answer | undefined, now: Answer | undefined, check: Pick<Check, 'strict'>, seen: Compared = NOTHING): Cause {
  const [p, n] = [ofProgram(was), ofProgram(now)];
  if (!n) return 'lost';
  if (isMark('outdated', n.why) || isMark('outdated', p?.why) || (p && p.checkVersion !== n.checkVersion)) return 'rules';
  if (p && was?.judge.by === 'user' && p.verdict === n.verdict) return 'proved';
  if (n.judge.by === 'trial') return 'trial';
  // Файл могли и править: место цело, значит, ответ сдвинула не правка.
  if (byRank(p, n)) return 'rank';
  if (check.strict && p?.verdict === 'almost' && n.verdict === 'no') return 'strict';
  if (n.verdict === 'unknown') return isMark('split', n.second) ? 'split' : 'lost';
  const flaws = n.probe?.outcome === 'found' ? n.probe.flaws : [];
  if (p && flaws.length > 0 && lower(n.verdict, n.probe!.was) && lower(n.verdict, p.verdict)) {
    if (!seen.old) return 'code';
    if (!p.probe || p.probe.outcome === 'skipped') return 'search';
    // Прежнего кода не видно: пропустили исключение тогда или его добавили потом, не узнать.
    if (seen.changed === null) return 'unsure';
    // То же исключение, но теперь названо опасным: ничего нового не нашли.
    return flaws.some((f) => !p.probe!.flaws.some((x) => sameText(x, f))) ? 'missed' : 'again';
  }
  const fresh = !p || p.verdict === 'unknown';
  if (p && touches([p, n], seen)) return 'code';
  if (fresh) return 'learned';
  if (n.judge.by === 'program') return placed([p, n], seen) ? 'data' : 'unsure';
  if (p.judge.by === 'model' && n.judge.by === 'model' && p.judge.model !== n.judge.model) return 'judge';
  // Подготовленных данных, адресов и коммитов в сравнении кода нет: сменились они или мнение, не узнать.
  if (seen.changed === null || ![...p.evidence, ...n.evidence].some((e) => isCode(e.file))) return 'unsure';
  return 'again';
}

const verdictOf = (a: Answer | undefined): Verdict => a?.verdict ?? 'unknown';

/** Какие ответы характеристики сменились и почему. `said` — причину уже знает сценарий: так решил пользователь или сменились условия. */
export function explain(kit: Kit, stat: Stat, before: Answers, after: Answers, seen: ReadonlyMap<string, Compared> = new Map(), said?: Said): Pick<Change, 'code' | 'items'> {
  const first = statLevel(kit, stat, before);
  if (isFresh(first)) return {};
  const moved = kit.of(stat).filter((c) => verdictOf(before[c.id]) !== verdictOf(after[c.id]));
  if (moved.length === 0) return {};
  const items = moved.map((c): ChangeItem => ({ check: c.id, from: verdictOf(before[c.id]), to: verdictOf(after[c.id]), cause: said ?? causeOf(before[c.id], after[c.id], c, seen.get(c.id)) }));
  const all = moved.map((c) => seen.get(c.id) ?? NOTHING);
  // Хоть один ответ сравнить не с чем — о коде молчим.
  if (said || all.some((x) => x.changed === null)) return { items };
  const pairs = moved.map((c, i) => [[ofProgram(before[c.id]), ofProgram(after[c.id])], all[i]!] as const);
  if (pairs.some(([a, s]) => touches(a, s))) return { items, code: 'touched' };
  if (!pairs.every(([a, s]) => placed(a, s))) return { items };
  return { items, code: all.some((x) => x.changed!.length > 0 || x.aside) ? 'apart' : 'same' };
}

/** Ответы на проверки, которых больше нет: из счёта они ушли. Характеристику узнаём по букве номера. */
export function cut(kit: Kit, stat: Stat, before: Answers): ChangeItem[] {
  return Object.entries(before).filter(([id, a]) => id.startsWith(STAT_LETTERS[stat]) && !kit.get(id) && a.verdict !== 'na').map(([check, a]) => ({ check, from: a.verdict, to: 'na', cause: 'cut' }));
}

export interface Headline { /** Главная причина группы: по ней выбирается фраза. */ causes: Cause[]; /** Ждёт новой оценки. */ wait: boolean; /** Сколько сменившихся ответов относится к этим группам. */ count: number; total: number }

/** Что сильнее всего двигало уровень в сторону изменения. Второе называем, если оно весит не меньше половины первого. */
export function headline(c: Pick<Change, 'from' | 'to' | 'items' | 'scale'>): Headline {
  const items = c.items ?? [];
  const level = (c.from ?? c.to ?? 0) / 10;
  const way = c.from === null || c.to === null ? 0 : Math.sign(c.to - c.from);
  // Вклад с точностью до общего множителя. «Не подходит» убирает проверку из счёта: сравниваем её с уровнем остальных.
  const pull = (x: ChangeItem): number => { const d = c.scale ? shift(x.from, x.to, level) : x.to === 'na' ? level - POINTS[x.from] : x.from === 'na' ? POINTS[x.to] - level : POINTS[x.to] - POINTS[x.from]; return way === 0 ? 1 : d * way * weightOf(x.check); };
  const sums = new Map<Group, { sum: number; best: ChangeItem; top: number }>();
  for (const x of items) {
    const d = pull(x);
    if (d <= 0) continue;
    const g = sums.get(GROUP[x.cause]);
    if (!g) sums.set(GROUP[x.cause], { sum: d, best: x, top: d });
    else { g.sum += d; if (d > g.top) { g.best = x; g.top = d; } }
  }
  const list = [...sums].sort((a, b) => b[1].sum - a[1].sum);
  const main = list.filter(([, g], i) => i < 2 && g.sum * 2 >= list[0]![1].sum);
  const groups = main.map(([g]) => g);
  const first = main[0]?.[1].best;
  // Условия сменились, а уровень пошёл в другую сторону: его сдвинул вес, это тоже новые условия.
  const none: Cause = items.length > 0 && items.every((x) => x.cause === 'rules' || x.cause === 'cut') ? 'rules' : 'unsure';
  return { causes: main.length > 0 ? main.map(([, g]) => g.best.cause) : [none], wait: first?.cause === 'rules' && first.to === 'unknown', count: items.filter((x) => groups.includes(GROUP[x.cause])).length, total: items.length };
}

/** Как дела называют свои записи. По названиям лента узнаёт старые записи, поэтому прежние не переименовываем. */
export const NOTES = { assess: 'Оценка', trial: 'Испытание', recheck: 'Задание', again: 'Пересчёт', /** Спросили о важности находок, а продукт заново не оценивали. */ rank: 'Важность находок', /** Ответы формы владельца. */ form: 'С ваших слов', /** Уровень стали считать только по проверенному. */ scale: 'Новый подсчёт', /** Пересчёт сразу после смены условий сливается с ней. */ rules: 'Новые условия', /** Человек сменил, что прокачивать: набор проверок другой, а ответы прежние. */ picked: 'Сменили, что прокачивать' } as const;
/** Пересчёт позже этого — уже отдельная запись: падение успели увидеть. */
export const SOON = 5 * 60_000;

/** Соединить смену условий и пересчёт сразу после неё: провала между ними человек не видел. null — уровень вернулся. */
export function join(was: Change, now: Change): Change | null {
  if (was.from === now.to) return null;
  const items = new Map((was.items ?? []).map((x) => [x.check, x]));
  for (const x of now.items ?? []) { const old = items.get(x.check); items.set(x.check, old ? { ...old, to: x.to } : x); }
  return { ...now, from: was.from, items: [...items.values()].filter((x) => x.from !== x.to) };
}

/** Столько последних записей храним, причины — у каждой: на экране можно открыть и старые. */
const KEEP = 200;
export const trim = (list: readonly Change[]): Change[] => list.slice(-KEEP);

const VERDICTS: readonly unknown[] = Object.keys(POINTS);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLevel = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10);
/** Сменившаяся проверка из файла. */
export const isItem = (x: unknown): x is ChangeItem => isObj(x) && typeof x.check === 'string' && x.check.length <= 10 && VERDICTS.includes(x.from) && VERDICTS.includes(x.to) && typeof x.cause === 'string';
/** История из файла. Испорченная причина отбрасывается, сама запись остаётся. */
export function savedChanges(v: unknown): Change[] {
  return (Array.isArray(v) ? v : []).flatMap((c: unknown): Change[] => {
    if (!isObj(c) || typeof c.at !== 'string' || typeof c.note !== 'string' || !(STATS as readonly unknown[]).includes(c.stat) || !isLevel(c.from) || !isLevel(c.to)) return [];
    const row: Change = { at: c.at, stat: c.stat as Stat, from: c.from, to: c.to, note: c.note, ...((STAGES as readonly unknown[]).includes(c.stage) ? { stage: c.stage as Stage } : {}), ...(typeof c.run === 'string' && c.run.length <= 60 ? { run: c.run } : {}), ...(c.scale === 2 ? { scale: 2 as const } : {}) };
    const items = Array.isArray(c.items) ? c.items.slice(0, 20) : [];
    if (Array.isArray(c.items) && items.length === 0) return [{ ...row, items: [] }];
    if (items.length === 0 || !items.every(isItem)) return [row];
    // Причину из более новой версии не знаем: точную назвать нельзя.
    row.items = items.map(({ check, from, to, cause }) => ({ check, from, to, cause: CAUSES.includes(cause) ? cause : 'unsure' }));
    if ((CODE as readonly unknown[]).includes(c.code)) row.code = c.code as CodeState;
    return [row];
  });
}

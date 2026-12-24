import type { Kit } from './checks.ts';
import { ofProgram, SPLIT } from './change.ts';
import { covered } from './cover.ts';
import { countOf } from './quest.ts';
import { concluded, isFlawList, listed, MASK, nearOf, PARTIAL, sameText, sorted, spots, tally, unfinished, union, type Sorted } from './refute.ts';
import { gradeOf, isMinor } from './rank.ts';
import type { Answer, Answers, Check, Evidence, Flaw } from './types.ts';

/** Почему находка не считается: так задумано, она неверна или человек проверил это сам. Для уровня виды одинаковы. */
export const KINDS = ['meant', 'wrong', 'checked'] as const;
export type Kind = (typeof KINDS)[number];

/** Находка, которую принял человек. Пока место узнаётся, ответ она не понижает. */
export interface Accepted { check: string; /** Условия проверки, при которых её приняли. */ version: number; flaw: Flaw; kind: Kind; why: string; at: string; /** Предложил агент: как он себя назвал. */ agent?: string }
/** Возражение агента. Ничего не меняет, пока человек не ответил. `flaw: null` — на весь ответ. */
export interface Objection { check: string; version: number; flaw: Flaw | null; kind: Kind; why: string; at: string; agent: string; decided?: 'yes' | 'no' }

/** Столько принятых помним у героя. */
export const ACCEPTED = 100;
/** Столько возражений ждёт ответа и столько решённых помним. */
export const WAITING = 20;
export const DECIDED = 100;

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

/** Где принятое место стоит теперь. null — его там нет, его изменили или не отличить от такого же рядом. */
export function placeNow(lines: readonly string[], f: Flaw, hide: (s: string) => string): Flaw | null {
  const all = spots(lines, f.quote);
  const at = all.map((line): Flaw => ({ ...f, line, near: nearOf(lines, { quote: f.quote, line }, hide) })).filter((x) => !isSealed(x));
  if (!f.near) return all.length === 1 ? at[0] ?? null : null;
  return at.find((x) => isSpot(x, f)) ?? null;
}

const inAnswer = (a: Pick<Answer, 'id' | 'checkVersion'>) => (x: Accepted): boolean => x.check === a.id && x.version === a.checkVersion;
/** Принятое, которое относится к этому ответу. Сменились условия проверки — человека спросим заново. */
export const acceptedFor = (a: Pick<Answer, 'id' | 'checkVersion'>, list: readonly Accepted[] | undefined): Accepted[] => (list ?? []).filter(inAnswer(a));

const cites = (list: readonly Sorted[]) => (e: Evidence): boolean => list.some(({ flaw: f }) => f.what === e.note && f.file === e.file && f.quote === e.quote);

const SMALL = 'Показанные находки оказались мелочами, но доказательств, что остальное в порядке, в старом ответе нет: проверьте заново';
/** В старом ответе не сохранено, каким он был до поиска. Где основания не видно, лучше «неизвестно». */
function byOld(a: Answer, full: NonNullable<Answer['probe']>['full'] & object, list: readonly Sorted[], check: Check): Pick<Answer, 'verdict' | 'why' | 'evidence'> {
  const was = a.probe!.was;
  const evidence = full.evidence.filter((e) => !cites(list)(e));
  const cut = countOf({ ...a, why: full.why }, list.map((x) => x.flaw)) - list.length;
  const rest = list.filter((x) => !x.taken && !isMinor(x.flaw)).map((x) => x.flaw);
  if (rest.length > 0) {
    const { flaws: _, ...said } = concluded({ ...a, verdict: was, why: full.why, evidence }, 0, rest, check, cut);
    // Сколько исключений первый ответ назвал сам, уже не узнать: лучше прежнего не делаем.
    return { verdict: was === 'yes' ? said.verdict : full.verdict, why: isFlawList(full.why) ? listed(rest, cut) : full.why, evidence: said.evidence };
  }
  if (was === 'no' || (was === 'almost' && full.verdict === 'almost' && cut === 0 && !isFlawList(full.why))) return { verdict: was, why: full.why, evidence };
  // Ничего не принимали: остались одни мелочи. «Да» держится на доказательствах первого ответа, а нет их — не знаем.
  const calm = !list.some((x) => x.taken) && cut === 0;
  if (calm && was === 'yes' && evidence.some((e) => e.status !== 'failed')) return { verdict: 'yes', why: 'Выполнено, остались только мелочи.', evidence };
  return { verdict: 'unknown', why: calm ? SMALL : PARTIAL, evidence };
}

/** Находки, о важности которых ещё не спрашивали. Часть находок не сохранили — по остальным ответ не пересчитать, их важность узнает новая оценка. */
export const unranked = (kit: Pick<Kit, 'checks'>, answers: Answers): { check: Check; flaw: Flaw }[] => kit.checks.flatMap((check) => {
  const a = ofProgram(answers[check.id]);
  if (!check.hunt || !isArguable(a) || a.checkVersion !== check.version || a.probe?.outcome !== 'found' || a.probe.cut) return [];
  return a.probe.flaws.filter((f) => !gradeOf(f)).map((flaw) => ({ check, flaw }));
});
/** Тот же ответ, когда о находках узнали важность. Что из них принял человек, учтёт запись. */
export function regraded(a: Answer, next: (f: Flaw) => Flaw | undefined, check: Check): Answer {
  const p = a.probe;
  const was = p ? union(p) : [];
  const list = was.map(({ flaw }): Sorted => ({ flaw: next(flaw) ?? flaw, taken: false }));
  if (!p || list.every((x, i) => x.flaw === was[i]!.flaw)) return a;
  const { full, taken: _, minor: __, ...bare } = p;
  if (!p.first) {
    const [flaws, minor] = [list.filter((x) => !isMinor(x.flaw)).map((x) => x.flaw), list.filter((x) => isMinor(x.flaw)).map((x) => x.flaw)];
    const said = byOld(a, full ?? { verdict: a.verdict, why: a.why, evidence: a.evidence }, list, check);
    return unfinished(a.verdict, was.map((x) => x.flaw), { ...a, ...said, probe: { ...bare, outcome: flaws.length > 0 ? 'found' : p.note ? 'skipped' : 'clean', flaws, ...(minor.length > 0 ? { minor } : {}) } }, check);
  }
  const { why, evidence, named } = p.first;
  const t = tally({ ...a, verdict: p.was, why, evidence }, named, list, check, bare);
  return unfinished(a.verdict, was.map((x) => x.flaw), p.map ? covered(t, p.map.total, p.map.missed, p.map.left) : t, check);
}

/** Пометить в памяти ответа места, которые человек принял. Решает только список принятого: вернули находку — пометки нет. */
export function remarked(a: Answer, accepted: readonly Accepted[] | undefined): Answer {
  if (!a.known) return a.before?.known ? { ...a, before: remarked(a.before, accepted) } : a;
  const mine = acceptedFor(ofProgram(a)!, accepted);
  return { ...a, ...(a.before ? { before: remarked(a.before, accepted) } : {}), known: a.known.map(({ agreed: _, ...f }) => (mine.some((x) => isSpot(x.flaw, f)) ? { ...f, agreed: true } : f)) };
}

/** Ответ программы за вычетом принятого. Считается заново каждый раз, поэтому вернуть находку — значит просто убрать её из списка. */
export function judged(raw: Answer, accepted: readonly Accepted[] | undefined, check: Check | undefined): Answer {
  const a = remarked(raw, accepted);
  const p = a.probe;
  const was = p && a.judge.by === 'model' ? union(p) : [];
  if (!p || !check || was.length === 0) return a;
  const mine = acceptedFor(a, accepted);
  const list = was.map(({ flaw }): Sorted => ({ flaw, taken: mine.some((x) => isSpot(x.flaw, flaw)) }));
  if (list.every((x, i) => x.taken === was[i]!.taken)) return a;
  const { full: _, taken: __, minor: ___, ...bare } = p;
  const full = p.full ?? { verdict: a.verdict, why: a.why, evidence: a.evidence };
  // Возвращённая мелочь уходит к мелочам: ответ она не меняет.
  const minor = list.flatMap((x) => (!x.taken && isMinor(x.flaw) ? [x.flaw] : []));
  const [own, split] = [list.filter((x) => x.taken || !isMinor(x.flaw)), minor.length > 0 ? { minor } : {}];
  if (!list.some((x) => x.taken)) return { ...a, ...full, probe: { ...bare, outcome: own.length > 0 ? 'found' : p.note ? 'skipped' : 'clean', flaws: own.map((x) => x.flaw), ...split } };
  const outcome = own.some((x) => !x.taken) ? 'found' as const : p.note ? 'skipped' as const : 'clean' as const;
  const probe = { ...bare, outcome, ...sorted(own), ...split, full };
  // Три запуска ответили по-разному: принятая находка этого не решает.
  if (a.second === SPLIT) return { ...a, probe };
  if (!p.first) return { ...a, ...byOld(a, full, list, check), probe };
  const { why, evidence, named } = p.first;
  const t = tally({ ...a, verdict: p.was, why, evidence }, named, list, check, { ...bare, outcome });
  const { verdict, why: said, evidence: shown } = p.map ? covered(t, p.map.total, p.map.missed, p.map.left) : t;
  return { ...a, verdict, why: said, evidence: shown, probe };
}

/** Та же находка среди тех, что понижают ответ. Цитата могла стать другой длины, а строка — сдвинуться. */
export function inForce(a: Answer | undefined, f: Flaw): Flaw | undefined {
  const all = a?.probe?.flaws ?? [];
  return all.find((x) => x.file === f.file && x.quote === f.quote && x.line === f.line) ?? all.find((x) => isSpot(x, f));
}
/** С таким ответом есть о чём спорить: его дала модель, и он не «да». */
export const isArguable = (a: Answer | undefined): a is Answer => a?.judge.by === 'model' && (a.verdict === 'no' || a.verdict === 'almost');
/** Ждёт ли возражение ответа человека. */
export const isPending = (o: Objection): boolean => o.decided === undefined;
/** Что уже сказано об этой находке, а с `null` — обо всём ответе. */
export const objectionTo = (h: { objections?: Objection[] }, a: Answer, f: Flaw | null): Objection | undefined =>
  h.objections?.findLast((o) => o.check === a.id && o.version === a.checkVersion && (f && o.flaw ? inForce({ ...a, probe: { ...a.probe!, flaws: [f] } }, o.flaw) !== undefined : f === o.flaw));

/** Без того, о чём спорить больше не о чем: находка пропала, условия сменились, ответ стал «да» или человек ответил сам. */
export function standing(list: readonly Objection[], answers: Answers): Objection[] {
  return list.filter((o) => {
    if (!isPending(o)) return true;
    const a = answers[o.check];
    return isArguable(a) && a.checkVersion === o.version && (o.flaw === null || inForce(a, o.flaw) !== undefined);
  });
}

/** Ответ держится и на словах человека: часть находок он принял. */
export const isAgreed = (a: Answer | undefined): boolean => (a?.probe?.taken?.length ?? 0) > 0;

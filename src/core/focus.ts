import { inForce } from './accepted.ts';
import type { Kit } from './checks.ts';
import { heldBack, type HeldFrom } from './held.ts';
import { questFor, quests, type QuestPlan } from './quest.ts';
import { gradeOf, rankOf, remembered } from './rank.ts';
import { CLOSE, MASK, samePlace, sameWords } from './refute.ts';
import type { Answer, Flaw } from './types.ts';

/** Столько мест просим закончить первыми. */
export const TOP = 5;
/** Больше двух мест одной проверки по правилам не берём: остальное вытеснило бы другие беды. */
const PER_CHECK = 2;

/** Отобранное место. `flaw: null` — мест проверка не назвала, отобрана она целиком. `checks` — вся связка: её закрывает одна работа. */
export interface Pick { check: string; checks?: string[]; flaw: Flaw | null }
/** Выбор модели. Что из него осталось, считаем каждый раз из ответов, как и уровень. */
export interface Focus {
  at: string;
  /** Сколько мест было, когда выбирали. */
  of: number;
  /** Метка версии каждого источника. Нет — не смотрели. */
  tags?: Record<string, string>;
  picks: Pick[];
  /** Критичное, которого модель не выбрала. Другое критичное появилось уже потом. */
  passed?: Pick[];
}

/** `fresh` — появилось после отбора, `unsure` — критичность не подтвердил отдельный запуск, `blank` — проверка больше не отвечает «да» или «нет». */
export type FocusMark = 'fresh' | 'unsure' | 'blank';
export interface FocusRow {
  /** Задание только на эти места. */
  plan: QuestPlan;
  places: Record<string, Flaw[]> | null;
  /** Сколько мест в строке. 0 — их не назвали. */
  size: number;
  marks: FocusMark[];
  /** Задания на эти места не дать: проверка без ответа или её задание уже выше. Строка ведёт на саму проверку. */
  link?: true;
}
export interface FocusView {
  by: 'model' | 'rules';
  /** Из скольких мест выбрали, сколько выбрали и сколько из них осталось. */
  of: number; picked: number; left: number;
  top: FocusRow[];
  /** Критичное сверх отобранного: спрятать его отбор не может. */
  critical: FocusRow[];
  aside: FocusRow[];
}

/** Место, из которого выбираем. `heavy` — критичное или ранение. */
export interface Candidate { plan: QuestPlan; check: string; flaw: Flaw | null; heavy: boolean }
/** Что о герое нужно расчёту. */
export interface FocusFrom extends HeldFrom { focus?: Focus }

const flawsIn = (a: Answer | undefined): Flaw[] => (a?.probe?.outcome === 'found' ? a.probe.flaws : []);
/** Одно место, названное двумя проверками. Со спрятанным секретом слова не сравнить. */
const twin = (a: Candidate, b: Candidate): boolean => a.check !== b.check && a.flaw !== null && b.flaw !== null && !MASK.test(a.flaw.quote) && !MASK.test(b.flaw.quote) && Math.abs((a.flaw.line ?? 0) - (b.flaw.line ?? 0)) <= CLOSE && sameWords(a.flaw, b.flaw);

/** Сначала критичное, потом редкая потеря, обычная помеха, без оценки, помеха при сбое. Мест нет вовсе — в конце. */
function weight({ flaw, heavy, plan }: Candidate): number {
  if (heavy) return 0;
  if (!flaw) return plan.shelf === 'rest' ? 6 : 5;
  const g = gradeOf(flaw);
  return !g ? 3 : g.cost === 'loss' ? 1 : g.way === 'work' ? 2 : 4;
}

/** Все места, которые можно исправить, самые важные первыми. Повторы между проверками ещё на месте. */
function candidates(kit: Kit, h: FocusFrom, attack: boolean): Candidate[] {
  const plans = quests(kit, h.answers, heldBack(kit, h)).filter((q) => q.key !== 'К6' || attack);
  return plans.flatMap((plan): Candidate[] => {
    // Связку закрывает одна работа: это одно место.
    const flaws = plan.checks.length > 1 ? [] : flawsIn(h.answers[plan.checks[0]!]);
    if (flaws.length === 0) return [{ plan, check: plan.checks[0]!, flaw: null, heavy: plan.shelf === 'critical' }];
    // Ранение без критичных мест: важность не узнали или сохранили не всё. Тогда держат все.
    const some = flaws.some((f) => rankOf(f) === 'critical');
    return flaws.map((flaw) => ({ plan, check: plan.checks[0]!, flaw, heavy: plan.shelf === 'critical' && (!some || rankOf(flaw) === 'critical') }));
  }).map((c, i) => ({ c, i })).sort((a, b) => weight(a.c) - weight(b.c) || a.i - b.i).map((x) => x.c);
}
/** Каждое место один раз: остаётся то, что в списке раньше. Критичное за неважным двойником не прячем. */
const once = (list: readonly Candidate[]): Candidate[] => list.reduce<Candidate[]>((out, c) => (out.some((x) => twin(x, c) && (x.heavy || !c.heavy)) ? out : [...out, c]), []);
/** Из чего выбирает модель. `attack` — есть ли пробитое место, которое ещё не закрывают. */
export const choices = (kit: Kit, h: FocusFrom, attack: boolean): Candidate[] => once(candidates(kit, h, attack));

/** Отобранное место в нынешнем ответе. Строка могла сдвинуться, а цитата — стать другой длины. */
function seek(a: Answer, f: Flaw): Flaw | undefined {
  return inForce(a, f) ?? [...flawsIn(a), ...remembered(a)].find((x) => samePlace(x, f));
}
const checksOf = (p: Pick): readonly string[] => p.checks ?? [p.check];
/** Что с местом в одном ответе: null — его больше нет. */
function stateIn(a: Answer | undefined, p: Pick): 'open' | 'blank' | null {
  if (!a || a.verdict === 'unknown') return 'blank';
  if (a.verdict !== 'no' && a.verdict !== 'almost') return null;
  // Мест ответ не назвал: исправлено ли это, он не говорит.
  return !p.flaw || seek(a, p.flaw) || flawsIn(a).length === 0 ? 'open' : null;
}

/** Что с отобранным местом. Связка держится, пока открыта хоть одна её проверка. */
function stateOf(answers: HeldFrom['answers'], p: Pick, ids = checksOf(p)): 'open' | 'blank' | null {
  const all = ids.map((id) => stateIn(answers[id], p));
  return all.includes('open') ? 'open' : all.includes('blank') ? 'blank' : null;
}

/** Места больше нет: исправили, приняли или оно стало мелочью. */
export const isGone = (answers: HeldFrom['answers'], p: Pick): boolean => stateOf(answers, p) === null;

/** Обновить места выбора по новым ответам: сдвинулась строка, сменилась важность. Ушедшие помним: вернут находку — вернётся и место. */
export function followed(focus: Focus, answers: HeldFrom['answers']): Focus {
  const follow = (p: Pick): Pick => { const a = answers[p.check]; const flaw = a && p.flaw ? seek(a, p.flaw) : undefined; return flaw ? { ...p, flaw } : p; };
  return { ...focus, picks: focus.picks.map(follow), ...(focus.passed ? { passed: focus.passed.map(follow) } : {}) };
}

/** Записать выбор. `numbers` — номера из ответа модели: чужие, повторные и лишние отбрасываем. */
export function chosen(list: readonly Candidate[], numbers: readonly number[], at: string, tags?: Record<string, string>): Focus {
  const nums = [...new Set(numbers)].filter((n) => Number.isInteger(n) && n >= 1 && n <= list.length).slice(0, TOP);
  const own = nums.map((n) => list[n - 1]!);
  const bare = ({ plan, check, flaw }: Candidate): Pick => ({ check, ...(plan.checks.length > 1 ? { checks: [...plan.checks] } : {}), flaw: flaw && structuredClone(flaw) });
  const passed = list.filter((c) => c.heavy && !own.includes(c)).map(bare);
  return { at, of: list.length, ...(tags ? { tags } : {}), picks: own.map(bare), ...(passed.length > 0 ? { passed } : {}) };
}

/** Что исправить первым, что критично сверх того и что можно сделать попутно. null — исправлять нечего и выбора не было. */
export function focusOf(kit: Kit, from: FocusFrom, attack: boolean): FocusView | null {
  // Всё отобранное выключили или оно от другой ступени: показываем отбор по правилам, а не «срочного нет».
  const open = from.focus?.picks.filter((p) => !isGone(from.answers, p)) ?? [];
  const away = open.length > 0 && !open.some((p) => checksOf(p).some((id) => kit.get(id)));
  const { focus: _, ...bare } = from;
  const h: FocusFrom = away ? bare : from;
  const raw = candidates(kit, h, attack);
  const held = heldBack(kit, h);
  const own = (c: Candidate, p: Pick): boolean => c.plan.checks.some((id) => checksOf(p).includes(id)) && (!p.flaw || !c.flaw || c.flaw === seek(h.answers[p.check]!, p.flaw));
  let picked: Candidate[] = [];
  const blank: string[] = [];
  let [all, left] = [0, 0];
  if (h.focus) {
    for (const p of h.focus.picks) {
      // Проверка другой ступени или то, что ждёт человека или выпуска: в счёт не идёт, пока не вернётся.
      const ids = checksOf(p).filter((id) => kit.get(id) && !held.has(id));
      if (ids.length === 0) continue;
      all += 1;
      const state = stateOf(h.answers, p, ids);
      if (state === 'blank') { left += 1; const id = ids.find((x) => stateIn(h.answers[x], p) === 'blank')!; if (!blank.includes(id)) blank.push(id); }
      if (state !== 'open') continue;
      const mine = raw.filter((c) => own(c, p) && !picked.includes(c));
      if (mine.length === 0) continue;
      left += 1;
      picked.push(...mine);
    }
  }
  // Исправленное критичное из выключенного в набор уже не входит, но сделано оно по отбору.
  if (h.focus && all === 0 && open.length === 0) all = h.focus.picks.length;
  // Места отбора первыми: повтор уступает им, а не они ему.
  const list = once([...picked, ...raw.filter((c) => !picked.includes(c))]);
  picked = picked.filter((c) => list.includes(c));
  if (!h.focus) {
    for (const c of list) if (picked.length < TOP && picked.filter((x) => x.plan === c.plan).length < PER_CHECK) picked.push(c);
    all = left = picked.length;
  }
  if (list.length === 0 && all === 0) return null;
  const known = h.focus && [...h.focus.picks, ...(h.focus.passed ?? [])];
  const isFresh = (c: Candidate): boolean => known !== undefined && !known.some((p) => own(c, p));
  /** Строка: места одной проверки вместе. Второго задания на неё не заводим, поэтому критичное той же проверки входит в него же. */
  const row = (plan: QuestPlan, mine: readonly Candidate[]): FocusRow => {
    const flaws = mine.flatMap((c) => c.flaw ?? []);
    const id = plan.checks[0]!;
    const part = flaws.length > 0 && flaws.length < flawsIn(h.answers[id]).length ? { [id]: flaws } : null;
    const heavy = mine.filter((c) => c.heavy);
    return {
      plan: part ? questFor(kit, plan.checks, h.answers, plan.title, part) : plan, places: part, size: flaws.length,
      marks: [...(heavy.some(isFresh) ? ['fresh' as const] : []), ...(heavy.some((c) => c.flaw && !c.flaw.recheck) ? ['unsure' as const] : [])],
    };
  };
  const rows = (own: readonly Candidate[], more: (c: Candidate) => boolean): FocusRow[] => [...new Set(own.map((c) => c.plan))].map((plan) => row(plan, list.filter((c) => c.plan === plan && (own.includes(c) || more(c)))));
  const above = new Set(picked.map((c) => c.plan));
  const extra = list.filter((c) => c.heavy && !above.has(c.plan));
  const busy = new Set([...above, ...extra.map((c) => c.plan)]);
  const rest = list.filter((c) => !picked.includes(c) && !c.heavy);
  return {
    by: h.focus ? 'model' : 'rules', of: h.focus ? h.focus.of : list.length, picked: all, left,
    top: [...rows(picked, (c) => c.heavy), ...blank.filter((id) => !picked.some((c) => c.plan.checks.includes(id))).map((id): FocusRow => ({ plan: questFor(kit, [id], h.answers), places: null, size: 0, marks: ['blank'], link: true }))],
    critical: rows(extra, () => false),
    aside: [...new Set(rest.map((c) => c.plan))].map((plan) => ({ ...row(plan, rest.filter((c) => c.plan === plan)), marks: [], ...(busy.has(plan) ? { link: true as const } : {}) })),
  };
}

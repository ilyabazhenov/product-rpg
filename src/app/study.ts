import { STOPPED } from '../contract/api.ts';
import type { Effort, Hero, Only, Quest, RunEnd, RunRecord, Trial } from '../contract/state.ts';
import { placeNow } from '../core/accepted.ts';
import { kitFor, kitOf, withModel } from '../core/checks.ts';
import { unasked } from '../core/levels.ts';
import { lower, NOTES, touches, type Compared } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { firstOf, onRelease } from '../core/keep.ts';
import { same, sameText, stillThere, unfinished, union, untouched } from '../core/refute.ts';
import type { Answer, Check, Flaw, Stat } from '../core/types.ts';
import { STAT_ASKED } from '../core/names.ts';
import { ownerOnly } from '../core/usage.ts';
import { LOOK, MODEL_CHECKS, NEED_RULES } from '../facts/index.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { AT_ONCE, RunnerError } from '../runners/types.ts';
import { apply } from './apply.ts';
import { askChecks, factAnswer, merge, meter, pool, type AskContext } from './assess.ts';
import { compare, headsOf, pastOf, pinBase, related, wasThere } from './changes.ts';
import { confirm } from './confirm.ts';
import { allow, keepChoice, message, progress, runnerOf, startJob, stepped, turned, type Ctx, type Running } from './context.ts';
import { choose, isDue, PICKING } from './focus.ts';
import { refreshCopies } from './download.ts';
import { gather, type Material } from './material.ts';
import { askParts, gated } from './parts.ts';
import { Blocked, keptOf, matters, proofNow, reread, type Reread } from './reread.ts';
import { recheck, reopened } from './recheck.ts';
import { refute, type Area } from './refute.ts';
import { begin, cutOf, finish } from './runs.ts';
import { recount } from './usage.ts';
import { paysOf } from './spend.ts';
import { W } from './words/index.ts';

/** Что приложение узнало испытанием: исполнителю, чтобы он не гадал о тестах. */
export function trialNotes(h: Hero, now?: Trial): Record<string, string> {
  const t = now ?? h.trials.at(-1);
  if (!t || t.refused) return {};
  const lines = [
    `# Последний запуск тестов приложением ProductRPG, ${t.at.slice(0, 10)}`, '', `Команда: ${t.command}`, `Тестов: ${t.tests}, один прогон ${Math.round(t.oneRunMs / 1000)} с`,
    `Всегда падают: ${t.broken.join(', ') || 'нет'}`, `Падают через раз: ${t.flaky.join(', ') || 'нет'}`,
  ];
  return { 'tests.md': lines.join('\n') };
}

/** Прежние находки по нынешним путям: добавили или убрали источник — у файлов появилась или пропала папка части. */
async function located(flaws: readonly Flaw[], m: Material): Promise<Flaw[]> {
  return Promise.all(flaws.map(async (f) => {
    if (await m.reader.lines(f.file)) return f;
    const rest = f.file.split('/').slice(1).join('/');
    for (const file of [...m.parts.map((p) => `${p.sub}/${f.file}`), rest, ...m.parts.map((p) => `${p.sub}/${rest}`)]) {
      const lines = await m.reader.lines(file);
      if (lines && stillThere(lines, f)) return { ...f, file };
    }
    return f;
  }));
}

/** Принятые человеком места, которые ещё на месте. Путь мог смениться вместе с источниками, а соседей в старой записи нет: дописываем. */
async function agreedNow(h: Hero, { id, version }: Check, m: Material): Promise<Flaw[]> {
  const out: Flaw[] = [];
  for (const x of h.accepted ?? []) {
    if (x.check !== id || x.version !== version) continue;
    const f = (await located([x.flaw], m))[0]!;
    const lines = await m.reader.lines(f.file);
    const now = lines && placeNow(lines, f, hideSecrets);
    if (!now) continue;
    if (f.file !== x.flaw.file || !x.flaw.near) x.flaw = { ...now, near: x.flaw.near ?? now.near! };
    out.push(now);
  }
  return out;
}

/** Проверки исполнителя, на которые сначала пробует ответить расчёт. */
const FIRST: readonly string[] = [...NEED_RULES, ...MODEL_CHECKS, LOOK];

/** Пересчёт обещал обойтись без исполнителя, а код тем временем изменился. */
const NOT_FREE = W.study.notFree;
/** Код тот же, но ответ держался не только на нём. */
const NOT_SAME = W.study.notSame;

/** Характеристику не спрашивали, потому что меняться ей было не от чего. */
const SAME = W.study.same;

export interface Studied { answers: Answer[]; summary: string; unreleased: boolean | null; asked: boolean; /** Чем код отличается от того, по которому даны прежние ответы. */ seen: Map<string, Compared>; /** Места задания по нынешним путям и какие из них исправлены. */ goals?: Map<string, Goal>; /** На что ответа не вышло: прежний ответ остаётся, а характеристика ждёт «Продолжить». `why` — почему. */ undone?: { ids: string[]; why: string }; /** Сколько ответов спросили и сколько оставили прежними, когда читают только изменения. */ again: number; kept: number }
/** Места одной проверки, за которые отвечает задание. `closed` — номера исправленных; нет — о них не спрашивали. */
/** Был ли выпуск. Посмотреть не вышло — прежнее «выпусков нет» больше не довод. */
export function lookedOut(h: Hero, m: Material): void { if (m.release) h.release = m.release; else if (m.release === null) delete h.release; }

export interface Goal { places: Flaw[]; closed?: readonly number[]; /** Почему слова нового ответа о местах не в счёт. */ held?: string }

/** Где искать исключения, если прежний поиск закончен: в изменённом, которое есть в снимке. Удалённое модель видит в правке. */
async function areaOf(h: Hero, m: Material, plan: Reread, ids: readonly string[], asked: (id: string) => number): Promise<Area | null> {
  if (ids.length === 0) return null;
  const all = [...new Set(ids.flatMap((id) => plan.since.get(id)!.changed))].filter(matters);
  const here = await Promise.all(all.map((f) => m.reader.lines(f)));
  return { ids: new Set(ids), files: all.filter((_, i) => here[i]), diff: plan.diff, asked, was: (id) => ofProgram(h.answers[id])?.probe };
}

/** Ответы на проверки: что можно, считает программа, остальное читает исполнитель. «Да» пробует опровергнуть новый запуск, спорное идёт на второе мнение. */
export async function answer(c: Pick<Ctx, 'git' | 'dataDir' | 'github'>, h: Hero, stat: Stat, ids: readonly string[], asker: AskContext | null, m: Material, places: Quest['places'] | null = null, plan: Reread | null = null): Promise<Studied> {
  const quest = places !== null;
  // Единственный фильтр: на что отвечает форма владельца, исполнитель не узнаёт ни вопросом, ни числом.
  const kit = kitOf(h.type);
  const named = { id: stat, name: STAT_ASKED[stat] };
  const checks = ids.filter((id) => !ownerOnly(id, h.usage)).map((id) => kit.get(id)!).map((k) => (m.models.length > 0 ? withModel(k) : k));
  const facts = await m.facts(checks.filter((k) => k.by === 'program' || FIRST.includes(k.id)));
  const own = checks.flatMap((k) => { const f = facts.get(k.id); return f ? [factAnswer(k, f)] : []; });
  const fate = (id: string): string => plan?.fates.get(id) ?? 'ask';
  const kept0 = await Promise.all(checks.filter((k) => !facts.get(k.id) && fate(k.id) === 'keep').map((k) => keptOf(h, stat, k.id, m, plan!.since.get(k.id)!.changed.length === 0)));
  const ask = checks.filter((k) => !facts.get(k.id) && fate(k.id) !== 'keep');
  const seen = await compare(c, h, stat, checks.map((k) => k.id), m);
  const heads = headsOf(m);
  // Ответ новый или заново подтверждён: прежняя пометка «не задет» к нему не относится.
  const stamped = (list: readonly Answer[]): Answer[] => list.map(({ kept: _, ...a }) => ({ ...a, base: heads, ...(m.tag !== null && a.judge.by === 'model' && onRelease(kit.get(a.id)!) ? { tag: m.tag } : {}) }));
  const tally = { again: asker ? ask.length : 0, kept: kept0.length };
  if (ask.length === 0) return { ...tally, answers: [...stamped(own), ...kept0], summary: '', unreleased: null, asked: false, seen };
  if (!asker && plan) return { ...tally, answers: [...stamped(own), ...kept0], summary: '', unreleased: null, asked: false, seen, undone: { ids: ask.map((k) => k.id), why: ask.some((k) => plan.since.get(k.id)?.changed.length) ? NOT_FREE : NOT_SAME } };
  if (!asker) throw new Error(W.study.noConsent);
  const still = new Map(await Promise.all(ask.map(async (k) => [k.id, await agreedNow(h, k, m)] as const)));
  const x: AskContext = { ...asker, agreed: (id) => still.get(id) ?? [] };
  /** Без того, что человек принял: спрашивать об этом незачем. */
  const open = async (id: string, list: readonly Flaw[]): Promise<Flaw[]> => {
    const all = await Promise.all((await located(list, m)).map(async (f) => { const lines = await m.reader.lines(f.file); return { f, line: lines && stillThere(lines, f) }; }));
    return all.filter(({ f, line }) => !line || !still.get(id)!.some((s) => same(s, { ...f, line }))).map(({ f: { agreed: _, ...f } }) => f);
  };
  const goals = new Map((await Promise.all(ask.filter((k) => places?.[k.id]?.length).map(async (k) => [k.id, { places: await open(k.id, places![k.id]!) } as Goal] as const))));
  // Все места задания человек принял: исправлять в нём больше нечего.
  for (const g of goals.values()) if (g.places.length === 0) g.closed = [];
  // Места задания идут первыми: о каждом модель должна сказать прямо.
  const count = new Map<string, number>();
  const prior = new Map(await Promise.all(ask.map(async (k) => {
    const was = ofProgram(h.answers[k.id]);
    const own = goals.get(k.id)?.places ?? [];
    const known = await open(k.id, was?.probe?.flaws ? [...union(was.probe).map((f) => f.flaw), ...was.probe.doubted ?? []] : was?.known ?? []);
    const rest = known.filter((f) => !own.some((p) => sameText(p, f)));
    // Ищем только в изменённом — о том, что не менялось, не спрашиваем: такие места идут последними.
    const moved = fate(k.id) === 'hunt' ? plan!.since.get(k.id)!.changed : null;
    const near = moved ? rest.filter((f) => [f.file, f.recheck?.file ?? f.file].some((p) => moved.includes(p))) : rest;
    count.set(k.id, own.length + near.length);
    return [k.id, [...own, ...near, ...rest.filter((f) => !near.includes(f))].map((f) => reopened(f, seen.get(k.id)?.changed))] as const;
  })));
  /** Первый ответ у них прежний: заново только ищем исключения. */
  const again = ask.filter((k) => fate(k.id) === 'hunt');
  const firsts = await Promise.all(again.map(async (k): Promise<Answer> => { const a = firstOf(ofProgram(h.answers[k.id])!)!; return { ...a, evidence: await proofNow(m, a.evidence), at: new Date().toISOString() }; }));
  const fresh = ask.filter((k) => !again.includes(k));
  const r = fresh.length > 0 ? await askParts(x, named, fresh) : { answers: [], named: new Map(), summary: '', unreleased: null };
  const first = [...r.answers, ...firsts];
  const area = plan && await areaOf(h, m, plan, again.map((k) => k.id), (id) => count.get(id) ?? 0);
  const closed = new Map<string, readonly number[]>();
  const hunt = { goals: new Map([...goals].map(([id, g]) => [id, g.places.length])), closed, checks: new Map(ask.map((k) => [k.id, k])), named: r.named, prior: (id: string) => prior.get(id) ?? [], must: quest, steady: (id: string, f: Flaw) => { const moved = seen.get(id)?.changed; return !!moved && ![f.file, f.recheck?.file ?? f.file].some((x) => moved.includes(x)); } };
  const before = pastOf(c, m);
  /** Находки, которых прежний ответ не знал, хотя его код и само место те же: до понижения их подтверждает отдельный запуск. */
  const unseen = async (a: Answer): Promise<Flaw[]> => {
    const [was, s] = [ofProgram(h.answers[a.id]), seen.get(a.id)];
    if (was?.judge.by !== 'model' || was.checkVersion !== a.checkVersion || !s?.base || !s.changed || !lower(a.verdict, was.verdict)) return [];
    const [base, changed] = [s.base, s.changed];
    if (touches([was], { ...s, changed: await related(before(base), m, changed, was, was) })) return [];
    const known = prior.get(a.id)!.filter((f) => !f.doubt);
    const list = await Promise.all(a.probe!.flaws.filter((f) => !known.some((k) => same(k, f) || sameText(k, f))).map(async (f) => {
      if (!changed.includes(f.file)) return [f];
      const [then, now] = await Promise.all([before(base)(f.file), m.reader.lines(f.file)]);
      return then && now && untouched(then, now, f) ? [f] : [];
    }));
    return list.flat();
  };
  const found = await recheck(x, await refute(x, first, { ...hunt, map: () => m.dangers(), ...(area ? { area } : {}) }), { ...hunt, first });
  const judged = (await confirm(x, found, { ...hunt, first, unseen })).map((a) => unfinished(ofProgram(h.answers[a.id])?.verdict, prior.get(a.id)!.filter((f) => !f.doubt), a, hunt.checks.get(a.id)!));
  // Первый ответ у них из памяти, поэтому без законченного поиска нового кода не видел никто: «да» так не появляется, остаётся прежний ответ.
  const blind = quest ? [] : judged.filter((a) => again.some((k) => k.id === a.id) && a.probe?.note && (a.probe.outcome === 'skipped' || (a.verdict === 'yes' && lower(ofProgram(h.answers[a.id])!.verdict, a.verdict))));
  const tried = judged.filter((a) => !blind.includes(a));
  // Задание сделали ради этого ответа: там правка файла — уже причина, и спорить с ней второму мнению незачем.
  const near = new Map(quest ? [] : await Promise.all(tried.map(async (a) => {
    const [was, s] = [ofProgram(h.answers[a.id]), seen.get(a.id)];
    const moved = was?.judge.by === 'model' && was.verdict !== a.verdict && s?.base && s.changed ? await related(before(s.base), m, s.changed, was, a) : s?.changed;
    return [a.id, moved ?? null] as const;
  })));
  const answers = await merge(h.answers, [...own, ...tried], (id) => near.get(id) ?? seen.get(id)?.changed ?? null, async (doubt) => {
    x.onMode?.('second');
    try {
      const second = (await askChecks(x, named, ask.filter((k) => doubt.includes(k.id)), 'second')).answers;
      // Ответило, но без верного доказательства — для задания это тот же сбой: работу так никто и не рассудил.
      if (quest && second.some((s) => s.verdict === 'unknown' && [...own, ...tried].find((a) => a.id === s.id)?.verdict !== 'unknown')) throw new RunnerError('failed', W.study.noSecond);
      return second;
    } catch (e) {
      // Сбой второго мнения не отменяет остальных ответов: спорные останутся прежними. Задание без него не решить: это наш сбой, а не работа агента.
      if (x.signal.aborted || quest) throw e;
      return [];
    }
  });
  // Три разных ответа дают «неизвестно»: находку при этом не забываем.
  const all = answers.map((a) => (a.verdict === 'unknown' && !a.probe?.flaws.length && prior.get(a.id)?.length ? { ...a, known: prior.get(a.id)! } : a)).map((a) => (still.get(a.id)?.length && !a.probe?.taken ? { ...a, known: [...(a.known ?? []).filter((f) => !still.get(a.id)!.some((s) => sameText(s, f))), ...still.get(a.id)!] } : a));
  const kept = await Promise.all(all.map(async (a): Promise<Answer> => {
    if (!a.known) return a;
    // Строки больше нет — место исправили или убрали: помнить нечего.
    const here = await Promise.all(a.known.map(async (f) => { const lines = await m.reader.lines(f.file); return lines !== null && stillThere(lines, f) !== null; }));
    const { known, ...rest } = a;
    const list = known!.filter((_, i) => here[i]);
    return list.length > 0 ? { ...rest, known: list } : rest;
  }));
  for (const a of kept) {
    const s = seen.get(a.id);
    // Известное раньше не в счёт: ответ понизило то, чего прежний ответ не знал, и прежде всего опасное.
    const fresh = a.probe?.flaws.filter((f) => !prior.get(a.id)?.some((x) => same(x, f))) ?? [];
    const flaws = fresh.some((f) => f.harm) ? fresh.filter((f) => f.harm) : fresh;
    if (s?.base && s.changed && flaws.length > 0) s.old = (await Promise.all(flaws.map(async (f) => !s.changed!.includes(f.file) || wasThere(c, s.base!, m, f)))).some(Boolean);
    const rest = near.get(a.id);
    if (s?.changed && rest && rest.length < s.changed.length) Object.assign(s, { changed: rest, aside: true });
  }
  for (const [id, g] of goals) {
    if (closed.has(id)) g.closed = closed.get(id)!;
    const [said, a] = [tried.find((t) => t.id === id), kept.find((t) => t.id === id)];
    // Второе мнение оставило прежний ответ: вместе с ним остались и его места, что бы ни сказал новый.
    if (said && a && a.verdict !== said.verdict && a.verdict !== 'unknown') Object.assign(g, { closed: [], ...(a.second ? { held: a.second } : {}) });
  }
  return { ...tally, answers: [...stamped(kept), ...kept0], summary: r.summary, unreleased: r.unreleased, asked: true, seen, goals, ...(blind.length > 0 ? { undone: { ids: blind.map((a) => a.id), why: hideSecrets(W.study.unfinished(blind[0]!.probe!.note!)) } } : {}) };
}

/** Чем запуск отличается от полного: так его помнят герой и история. */
const markOf = (only: Only | undefined): Pick<RunRecord, 'missing' | 'changes'> => (only === 'missing' ? { missing: true } : only ? { changes: true } : {});
/** Как продолжить прерванное: тем же способом. */
export const onlyOf = (left: NonNullable<Hero['left']>): Only | undefined => (left.missing ? 'missing' : left.changes ? 'changes' : undefined);

export function startAssess(c: Ctx, h: Hero, stats: readonly Stat[], by: Effort, agreed: boolean, only?: Only): void {
  const kit = kitFor(h);
  const open = new Set(unasked(kit, h.answers).map((k) => k.stat));
  const list = kit.assessed.filter((s) => stats.includes(s) && (only !== 'missing' || open.has(s)));
  if (list.length === 0) throw new Error(only === 'missing' ? W.study.answered : W.study.choose);
  if (h.sources.length === 0) throw new Error(W.common.noSources);
  // Пересчёт никого не спрашивает: ни готовности исполнителя, ни согласия на чтение кода ему не нужно.
  if (only !== 'free') allow(c, h, by, agreed);
  startJob(c, 'assess', h.id, only === 'free' ? null : by, list, (r) => run(c, h, list, by, r, only));
}

async function run(c: Ctx, h: Hero, stats: readonly Stat[], by: Effort, r: Running, only: Only | undefined): Promise<void> {
  const mark = markOf(only);
  const free = only === 'free';
  const log = begin(h, r, 'assess', { asked: stats.length, ...mark, ...(free ? {} : paysOf(c, by)) });
  let end: RunEnd = { how: 'done' };
  /** Файлы, которые изменились с прежних ответов, и что с этими ответами стало. */
  const again = { files: new Set<string>(), again: 0, kept: 0 };
  // Записано до начала: если приложение закроют, останется «Продолжить».
  const full = kitFor(h).assessed.every((s) => stats.includes(s)) || (h.left?.full === true && h.left.stats.every((s) => stats.includes(s))) ? { full: true as const } : {};
  h.left = { stats: [...stats], by, why: W.study.closed, until: null, ...mark, ...full };
  if (!free) c.settings.last = by;
  await Promise.all([c.save(h), ...(free ? [] : [keepChoice(c)])]);
  let m: Material | null = null;
  const spent = meter();
  const done: Stat[] = [];
  const undone: string[] = [];
  // Всё уже прочитано — остановка опоздала: оценка закончена.
  const close = (): void => finish(h, log, end.how === 'done' ? end : cutOf(r) ?? end, { stats: done, ...(mark.changes && done.length > 0 ? { reread: { files: again.files.size, again: again.again, kept: again.kept } } : {}), ...spent.total(), ...spent.kinds() });
  try {
    r.view.note = W.common.snapshot;
    c.changed();
    const old = await refreshCopies(c, h, r);
    m = await gather(c, h, { net: c.settings.net, notes: trialNotes(h), signal: r.stop.signal });
    lookedOut(h, m);
    const material = m;
    const width = free ? AT_ONCE : runnerOf(c, by.runner).atOnce ?? AT_ONCE;
    const runner = free ? null : gated(spent.of(runnerOf(c, by.runner)), width);
    let plan: Reread | null = null;
    if (mark.changes) {
      r.view.note = W.common.looking;
      c.changed();
      plan = await reread(c, h, stats, by, m, runner && { runner, by, material, signal: r.stop.signal });
    }
    r.view.note = old;
    c.changed();
    for (const s of plan?.since.values() ?? []) for (const f of s.changed) again.files.add(f);
    const same = plan !== null && plan.since.size > 0 && [...plan.since.values()].every((s) => s.changed.length === 0);
    const { left, error } = await pool(stats, width, async (stat) => {
      if (r.stop.signal.aborted) throw new Error(STOPPED);
      const ids = kitFor(h).asks(stat).filter((k) => k.by !== 'trial' && (only !== 'missing' || !h.answers[k.id])).map((k) => k.id);
      progress(c, r, stat, { state: 'running', step: free ? W.study.counting : W.study.reading });
      const x: AskContext | null = runner && { runner, by, material, signal: r.stop.signal, onStep: (what, why) => stepped(c, r, stat, what, why), onMode: (mode) => progress(c, r, stat, turned(mode)) };
      try {
        const a = await answer(c, h, stat, ids, x, material, null, plan);
        if (stat === 'rel' && a.unreleased !== null) h.unreleased = a.unreleased;
        again.again += a.again; again.kept += a.kept;
        apply(h, a.answers, { scene: false, note: NOTES.assess, title: '', seen: a.seen, run: r.view.id });
        // Узнали, что версия не выходила, или форму сохранили посреди оценки.
        recount(h, Date.now(), true, r.view.id);
        const at = new Date().toISOString();
        // Часть проверок о характеристике целиком не скажет: прежние слова, коммиты и день оценки остаются.
        const whole = only === undefined || (only === 'missing' && h.assessedHeads[stat] === undefined);
        // У выключенной спросили не обо всём: слова о ней целиком останутся прежними.
        const all = kitFor({ ...h, off: [] }).of(stat).every((k) => k.by === 'trial' || ids.includes(k.id));
        const full = whole && (all || only === 'missing');
        const every = full || (all && a.asked && ids.every((id) => plan?.fates.get(id) === 'ask'));
        if (a.summary && (every || !h.summaries[stat])) h.summaries[stat] = hideSecrets(a.summary); else if (!a.asked && full) delete h.summaries[stat];
        if (whole) {
          pinBase(h, stat, ids);
          h.assessedHeads[stat] = material.heads;
          h.readAt = { ...h.readAt, [stat]: at };
        }
        if (a.undone) {
          // Остальные ответы характеристики уже верны: теряться им незачем.
          undone.push(...a.undone.ids);
          await c.save(h);
          throw new Error(a.undone.why);
        }
        if (only !== 'missing' || h.assessedAt === null) h.assessedAt = at;
        h.left = { ...h.left!, stats: h.left!.stats.filter((s) => s !== stat) };
        done.push(stat);
        progress(c, r, stat, { state: 'done', note: plan && !a.asked ? (same ? SAME : W.study.untouched) : null });
        await c.save(h);
      } catch (e) {
        // Остановка — не сбой: недочитанное снова ждёт.
        progress(c, r, stat, r.stop.signal.aborted ? { state: 'waiting' } : { state: 'failed', note: message(e) });
        throw e;
      }
    });
    const why = error?.message ?? r.view.stats.find((s) => s.state === 'failed')?.note ?? W.study.partly;
    h.left = left.length > 0 ? { stats: left, by, why: r.stop.signal.aborted ? W.study.stopped : why, until: error?.until ?? null, ...mark, ...full, ...(undone.length > 0 ? { ask: undone } : {}) } : null;
    if (left.length > 0) end = { how: 'failed', why };
    // Ответы уже записаны: сорвётся выбор — оценка всё равно закончена.
    if (runner && !r.stop.signal.aborted && isDue(h, m.tags, full.full === true)) {
      r.view.note = PICKING;
      // Закроют программу, пока модель выбирает, — оценка в истории всё равно законченная.
      close();
      await c.save(h);
      await choose(c, h, m.tags, { runner, by, signal: r.stop.signal });
    }
  } catch (e) {
    const { changes, ...rest } = h.left!;
    // Только изменения прочитать нельзя: «Продолжить» значит прочитать всё, и причина об этом говорит.
    h.left = { ...rest, ...(changes && !(e instanceof Blocked) ? { changes } : {}), why: r.stop.signal.aborted ? W.study.stopped : message(e) };
    end = { how: 'failed', why: message(e) };
  } finally {
    close();
    await m?.dispose();
    await c.save(h);
  }
}

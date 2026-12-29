import { STOPPED } from '../contract/api.ts';
import type { Attack, CheckPhase, Effort, Fault, Hero, HeroView, LessonView, Quest, Work } from '../contract/state.ts';
import { inForce, isSpot } from '../core/accepted.ts';
import { kitFor, kitOf, said, type Kit } from '../core/checks.ts';
import { mayRead } from '../core/consent.ts';
import { focusOf, type FocusRow, type FocusView } from '../core/focus.ts';
import { isSettled } from '../core/goal.ts';
import { heldBack, isBlind } from '../core/held.ts';
import { NOTES, type Compared } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { lessons, type Lesson } from '../core/mentor.ts';
import { about, citedIn, inWork, needs, onlyGoals, OUR_MARKS, plain, QUEST_MARK, quests, questFor, questText, planNow, takenBy, type Goals, type LessonSource, type QuestPlan } from '../core/quest.ts';
import type { Answer, Flaw, Stat } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { chatLink } from '../link/link.ts';
import { isDirectory } from '../platform/files.ts';
import { apply, stage, trifling, TRIFLES } from './apply.ts';
import { meter, type AskContext } from './assess.ts';
import { headsOf } from './changes.ts';
import { allow, bound, busy, doing, folders, hero, message, progress, startJob, turned, type Ctx, type Running } from './context.ts';
import { lastFight, openAttacks, replay, rerun } from './fight.ts';
import { refreshCopies } from './download.ts';
import { judgeGoal, placesAt } from './goal.ts';
import { gather, repoDir, workPlace, type Material } from './material.ts';
import { gated } from './parts.ts';
import { near } from './reread.ts';
import { AT_ONCE, RunnerError } from '../runners/types.ts';
import { begin, cutOf, finish } from './runs.ts';
import { answer, lookedOut, trialNotes, type Goal } from './study.ts';
import { recount } from './usage.ts';
import { paysOf } from './spend.ts';
import { shoot, type Shot } from './shot.ts';
import { look, remember } from './watch.ts';
import { linesOf, locate, root } from './where.ts';
import { W } from './words/index.ts';

const newQuest = (plan: QuestPlan, text: string): Quest => ({ id: `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, plan, text, state: 'open', openedAt: null, base: {} });

/** Сколько просто прочитанных заданий помним у героя: их тексты уходят в окно с каждым обновлением. */
const LOOKED = 20;
const GONE = W.tasks.gone;

const looked = (c: Ctx, h: Hero): Quest[] => c.looked.get(h.id) ?? [];
const forget = (c: Ctx, h: Hero, q: Quest): void => { c.looked.set(h.id, looked(c, h).filter((x) => x.id !== q.id && about(x) !== about(q))); };

/** Задание этого героя по номеру из окна: взятое, черновик или просто открытое. */
function find(c: Ctx, h: Hero, id: string): Quest {
  const q = h.tasks.find((x) => x.id === id) ?? looked(c, h).find((x) => x.id === id);
  if (!q || c.heroes.get(h.id) !== h) throw new Error(GONE);
  return q;
}

/** Задание стало черновиком или ушло в работу: теперь оно хранится с героем. Засчитанные живут до этой минуты. */
function enlist(c: Ctx, h: Hero, q: Quest): void {
  if (h.tasks.includes(q)) return;
  h.tasks = [...h.tasks.filter((x) => x.state !== 'done'), q];
  forget(c, h, q);
}

/** Показать задание. Такое уже взяли или правили — покажем его, а не новое. Открытое раньше собираем заново: после оценки причина могла смениться. На диск ничего не пишем. */
function show(c: Ctx, h: Hero, q: Quest): string {
  const same = h.tasks.find((x) => x.state !== 'done' && about(x) === about(q));
  if (same) return same.id;
  const list = looked(c, h);
  const was = list.find((x) => about(x) === about(q));
  const now = was ? { ...q, id: was.id } : q;
  c.looked.set(h.id, [...list.filter((x) => x !== was), now].slice(-LOOKED));
  c.changed();
  return now.id;
}

/** Что исправить первым, по нынешним ответам. */
export const focusNow = (h: Hero): FocusView | null => focusOf(kitFor(h), h, openAttacks(h).length > 0);
/** Отобранная строка с этим ключом: её задание — только на эти места. */
export const rowOf = (f: FocusView | null, key: string): FocusRow | undefined => (f ? [...f.top, ...f.critical, ...f.aside].find((r) => !r.link && r.plan.key === key) : undefined);
/** Сколько мест этой проверки в строку не вошло. */
const apartOf = (h: Hero, row: FocusRow | undefined): number => Object.entries(row?.places ?? {}).reduce((n, [id, l]) => n + (h.answers[id]?.probe?.flaws.length ?? 0) - l.length, 0);

export function showQuest(c: Ctx, h: Hero, key: string): string {
  const kit = kitOf(h.type);
  const row = rowOf(focusNow(h), key);
  const plan = row?.plan ?? quests(kitFor(h), h.answers).find((q) => q.key === key) ?? (kit.get(key) ? questFor(kit, [key], h.answers) : undefined);
  if (!plan || plan.checks.some((id) => kit.get(id)?.by === 'owner')) throw new Error(GONE);
  // «Научить тесты замечать поломку» — это всегда конкретная пробитая атака.
  if (key === 'К6') {
    const missed = freeAttack(h) ?? openAttacks(h)[0];
    if (!missed) throw new Error(W.tasks.closed);
    return showAttack(c, h, missed.id);
  }
  // Места запоминаем вместе с текстом: список до начала работы может смениться, а судим по тому, что написано.
  const places = { ...placesAt(h, plan.checks), ...structuredClone(row?.places ?? {}) };
  const text = questText(kit, h.name, plan, onlyGoals(h.answers, row?.places ?? undefined), { others: apartOf(h, row) });
  return show(c, h, { ...newQuest(plan, text), places, list: citedIn(text) });
}

/** Первая правка делает открытое задание черновиком. */
export async function edit(c: Ctx, h: Hero, id: string, text: string): Promise<void> {
  const q = find(c, h, id);
  if (text === q.text) return;
  q.text = text.slice(0, 4900);
  q.edited = true;
  enlist(c, h, q);
  await c.save(h);
}

/** Убрать задание из работы или черновик. */
export async function drop(c: Ctx, h: Hero, id: string): Promise<void> {
  const q = find(c, h, id);
  if (c.queue.some((w) => w.q === q)) throw new Error(W.tasks.unqueue);
  if (q.state === 'checking') throw new Error(W.tasks.stop);
  if (!h.tasks.includes(q)) { forget(c, h, q); c.changed(); return; }
  if (q.state !== 'done') c.dropped.set(q.id, { hero: h.id, quest: q });
  h.tasks = h.tasks.filter((x) => x !== q);
  c.works.delete(q.id);
  await c.save(h);
}

/** Вернуть именно то задание, которое убрали. */
export async function bringBack(c: Ctx, h: Hero, id: string): Promise<void> {
  const q = c.dropped.get(id);
  if (q?.hero !== h.id) throw new Error(W.tasks.nothingBack);
  if (h.tasks.some((x) => about(x) === about(q.quest))) throw new Error(W.tasks.twin);
  c.dropped.delete(id);
  h.tasks = [...h.tasks, q.quest];
  forget(c, h, q.quest);
  await c.save(h);
}

const settled = (h: Hero, q: Quest, id: string): boolean => isSettled(h.answers[id], [...q.places?.[id] ?? [], ...q.left?.[id] ?? []]);
/** Задания, которые закроет ваш ответ: вы оспорили последнее, что держало их открытыми. `taken` — и взятое, которое ещё не проверяли: вы решили судьбу самой находки, и исправлять в нём больше нечего. */
export function closedBy(h: Hero, check: string, taken: boolean): Quest[] {
  return h.tasks.filter((q) => !q.attackId && (q.state === 'failed' || (taken && q.state === 'sent')) && q.plan.checks.includes(check) && q.plan.checks.every((id) => settled(h, q, id)));
}

/** Засчитать с ваших слов. `at` — шаг пути, который это записал. */
export function closeBy(q: Quest, at: string): void {
  q.was = { state: q.state === 'sent' ? 'sent' : 'failed', ...(q.reason === undefined ? {} : { reason: q.reason }), ...(q.print === undefined ? {} : { print: q.print }) };
  q.state = 'done'; q.byUser = true; q.saidAt = at;
  delete q.run;
}

/** Вернули ответ проверки: задания, засчитанные с ваших слов, снова такие, какими были. */
export function reopen(h: Hero, check: string): void {
  for (const q of h.tasks) {
    if (q.state !== 'done' || !q.byUser || !q.plan.checks.includes(check) || q.plan.checks.every((id) => settled(h, q, id))) continue;
    const { state = 'failed', reason, print } = q.was ?? {};
    q.state = state;
    if (reason !== undefined) q.reason = reason;
    if (print !== undefined) q.print = print;
    delete q.byUser; delete q.saidAt; delete q.was;
  }
}

/** Проверка сорвалась не по вине агента: попытку возвращаем. Запуск в суточном пределе остаётся, а сбои исполнителя подряд считаем. */
const OURS: readonly Fault[] = ['closed', 'unqueued', 'stopped', 'limit', 'login', 'missing', 'old', 'setup'];
function faulted(q: Quest, fault: Fault): void {
  if (!q.agent?.sent) return;
  q.fault = fault;
  q.agent.runs = Math.max(0, q.agent.runs - 1);
  if (!OURS.includes(fault)) q.agent.faults = (q.agent.faults ?? 0) + 1;
}

/** Задание сдал агент: попытка занята сразу, чтобы упавшая программа о ней не забыла. */
export function enroll(q: Quest, who: string): void {
  q.agent = { ...q.agent, name: who, runs: (q.agent?.runs ?? 0) + 1, sent: true, sentAt: new Date().toISOString() };
  fresh(q);
}
/** Проверить решил человек: прошлая сдача агента к этому запуску не относится. */
export function renew(q: Quest): void {
  if (q.agent) { delete q.agent.sent; delete q.agent.sentAt; delete q.agent.faults; }
  fresh(q);
}
function fresh(q: Quest): void { delete q.stopped; delete q.fault; delete q.reason; q.state = 'checking'; }

/** Сдачу сняли из очереди, до проверки не дошло. `human` — снял человек: как и остановленную, снова запустит её только он. */
export function release(q: Quest, why: string, human: boolean, fault: Fault = 'unqueued'): void {
  q.state = 'sent';
  q.reason = why;
  faulted(q, fault);
  if (human) { q.stopped = true; delete q.fault; }
}

/** Проверки, которой мы не ведём, у задания быть не может: программу закрыли или героя удалили посреди неё. */
export function wake(h: Hero, why: string): void {
  for (const q of h.tasks) if (q.state === 'checking') { q.state = 'sent'; q.reason = W.tasks.cut(why); faulted(q, 'closed'); }
}

/** Набор проверок сменился: из заданий уходят те, которых больше нет; других не было — уходит и задание. Ключ новый: по нему список узнаёт взятое. */
export function renewTasks(h: Hero): void {
  const kit = kitOf(h.type);
  const rank = (q: Quest): number => (inWork(q) ? 2 : q.state === 'open' ? 1 : 0);
  const out: Quest[] = [];
  for (const q of h.tasks) {
    const left = q.plan.checks.filter((id) => kit.get(id));
    if (left.length === 0) continue;
    if (left.length < q.plan.checks.length) q.plan = questFor(kit, left, h.answers, left.length > 1 ? q.plan.title : undefined);
    // Два задания стали одинаковыми: остаётся то, где сделано больше.
    const i = out.findIndex((x) => about(x) === about(q));
    if (i < 0) out.push(q); else if (rank(q) > rank(out[i]!)) out[i] = q;
  }
  h.tasks = out;
}

/** Первая из них, которую ещё не взяли и не правили: у черновика своя строка. */
export const freeAttack = (h: Hero): Attack | undefined => openAttacks(h).find((a) => !h.tasks.some((q) => q.state !== 'done' && q.attackId === a.id));

/** Задание по пробитой атаке. */
function attackTask(h: Hero, attack: Attack): { plan: QuestPlan; text: string } {
  const kit = kitOf(h.type);
  const plan: QuestPlan = { ...questFor(kit, ['К6'], h.answers), title: W.tasks.attack(attack.title), why: W.tasks.attackWhy(attack.file), gains: [] };
  return { plan, text: questText(kit, h.name, plan, {}, { attack }) };
}

export interface OpenTask { plan: QuestPlan; text: string; /** Его уже делают, вот оно. */ quest: Quest | null; /** Не вся проверка, а только эти её места. */ places?: Record<string, Flaw[]>; /** Исправить первым его не просим. */ aside?: true }
/** Агенту текст идёт ответом, а не ссылкой: места в нём называем все. */
const AGENT_LIMIT = 24_000;
/** За какие места задание отвечает сейчас: без принятых человеком. После проверки — то, что она оставила, и те из прежних, что лежали принятыми, а теперь возвращены: судим и по ним. */
export function goalsOf(h: Hero, q: Pick<Quest, 'places' | 'left'> | null): Goals | undefined {
  if (!q) return undefined;
  return Object.fromEntries(Object.entries({ ...q.places, ...q.left }).map(([id, list]) => {
    const a = h.answers[id];
    const held = list.map((f) => inForce(a, f));
    const back = q.left?.[id] ? (q.places?.[id] ?? []).flatMap((p) => inForce(a, p) ?? []).filter((f, n, all) => !held.includes(f) && all.indexOf(f) === n) : [];
    return [id, [...back, ...list].filter((f) => !h.accepted?.some((x) => x.check === id && isSpot(x.flaw, f)))];
  }));
}

/** Задания героя для агента, вместе со взятыми. Каждая незакрытая атака — своя строка и свой ключ: он не сменит смысл, когда одну из них возьмут. Ничего не берёт и не записывает. */
export function openTasks(h: Hero): OpenTask[] {
  const taken = takenBy(h.tasks);
  const own = h.tasks.filter((q) => inWork(q) && plain(q));
  const doing = (plan: QuestPlan): Quest | null => (taken(plan) ? own.find((q) => q.plan.key === plan.key) ?? own.find((q) => q.plan.checks.includes(plan.checks[0]!)) ?? null : null);
  const kit = kitOf(h.type);
  const mine = kitFor(h);
  const open = Object.fromEntries(Object.entries(h.answers).filter(([, a]) => a.judge.by !== 'owner'));
  const focus = focusNow(h);
  const rows = quests(mine, h.answers, heldBack(mine, h)).flatMap((whole): OpenTask[] => {
    const own = doing(whole);
    // Все её места уже названы другой проверкой: второго задания на них нет и на экране.
    if (!own && focus && ![...focus.top, ...focus.critical, ...focus.aside].some((r) => r.plan.key === whole.key)) return [];
    const row = own ? undefined : rowOf(focus, whole.key);
    const plan = own ? planNow(kit, whole, h.answers, goalsOf(h, own)) : row?.plan ?? whole;
    return plan.key !== 'К6'
      ? [{ plan, text: questText(kit, h.name, plan, onlyGoals(h.answers, own ? goalsOf(h, own) : row?.places ?? undefined), { others: apartOf(h, row) }, AGENT_LIMIT), quest: own, ...(row?.places ? { places: row.places } : {}) }]
      : openAttacks(h).map((a) => { const t = attackTask(h, a); return { text: t.text, plan: { ...t.plan, key: `К6:${a.id}` }, quest: h.tasks.find((q) => inWork(q) && q.attackId === a.id) ?? null }; });
  });
  // Взятое, которого среди предложений нет: осталось от ступени выше или проверка ответила «неизвестно». Агент его ещё делает.
  const apart = own.filter((q) => !rows.some((r) => r.quest === q)).map((q): OpenTask => ({ plan: { ...(q.attackId ? q.plan : planNow(kit, q.plan, open)), gains: [] }, text: questText(kit, h.name, q.plan, onlyGoals(open, goalsOf(h, q)), {}, AGENT_LIMIT), quest: q }));
  // Сначала взятое, за ним — как на экране героя: отобранное, критичное и попутное.
  const first = focus ? [...focus.top, ...focus.critical].map((r) => r.plan.key) : [];
  const place = (t: OpenTask): number => { const i = first.indexOf(t.plan.key.replace(/^К6:.*/, 'К6')); return t.quest ? -1 : i < 0 ? first.length : i; };
  return [...rows, ...apart].map((t): OpenTask => (place(t) === first.length ? { ...t, aside: true } : t)).sort((a, b) => place(a) - place(b));
}

export function showAttack(c: Ctx, h: Hero, attackId: string): string {
  const attack = lastFight(h)?.attacks.find((a) => a.id === attackId);
  if (!attack || attack.outcome !== 'missed') throw new Error(W.tasks.noAttack);
  const { plan, text } = attackTask(h, attack);
  return show(c, h, { ...newQuest(plan, text), attackId });
}

/** Уроки от других героев владельца. */
export function lessonsOf(c: Ctx, h: Hero): LessonView[] {
  const others = [...c.heroes.values()].map((t) => ({ id: t.id, type: t.type, answers: t.answers, mayTeach: t.mayTeach }));
  return lessons({ id: h.id, type: h.type, stage: h.stage, off: h.off, answers: h.answers }, others, heldBack(kitFor(h), h)).map((l: Lesson): LessonView => {
    const check = kitOf(h.type).get(l.check)!;
    const t = c.heroes.get(l.teacher)!;
    return { key: l.key, check: l.check, title: said(check).title, todo: said(check).todo, teacher: t.id, teacherName: t.name, why: t.answers[l.check]!.why, wound: l.wound, gain: l.gain, stat: check.stat };
  });
}

export function noLessons(c: Ctx, h: Hero): HeroView['noLessons'] {
  const others = [...c.heroes.values()].filter((x) => x.id !== h.id);
  if (others.length === 0) return W.tasks.alone;
  if (!h.assessedAt) return W.tasks.studyFirst;
  const studied = others.filter((x) => x.assessedAt);
  if (studied.length === 0) return W.tasks.unstudied;
  if (!studied.some((x) => x.mayTeach)) return W.tasks.noTeachers;
  return W.tasks.learned;
}

const EXCERPT = 14;
export async function showLesson(c: Ctx, h: Hero, key: string): Promise<string> {
  const l = lessonsOf(c, h).find((x) => x.key === key);
  if (!l) throw new Error(W.tasks.noLesson);
  const t = hero(c, l.teacher);
  const a = t.answers[l.check]!;
  const proof = a.evidence.filter((e) => e.file && e.status === 'verified' && !e.file.includes('productrpg-facts'));
  const top = proof[0];
  const text = top?.file ? await linesOf(c, t, top.file).catch(() => null) : null;
  const from = Math.max(0, (top?.line ?? 1) - 3);
  const at = top?.file ? locate(t, top.file) : null;
  const kit = kitOf(h.type);
  const plan = questFor(kit, [l.check], h.answers);
  const lesson: LessonSource = {
    teacher: t.name, why: a.why, root: at ? root(at.source) : '',
    evidence: proof.map((e) => ({ ...e, file: locate(t, e.file!)?.file ?? e.file! })),
    excerpt: text ? hideSecrets(text.lines.slice(from, from + EXCERPT).map((s) => s.slice(0, 160)).join('\n')) : '',
  };
  return show(c, h, { ...newQuest({ ...plan, title: l.todo }, questText(kit, h.name, plan, h.answers, { lesson })), lesson: { teacher: t.id, check: l.check } });
}

/** Метку могли стереть вместе с текстом, а по ней чат с заданием не попадает в доказательства. */
const marked = (h: Hero, text: string): string => (OUR_MARKS.quest.some((m) => text.includes(m)) ? text : `${QUEST_MARK}: ${h.name}\n\n${text}`.slice(0, 4900));

/** Места исправлены, а «да» этой проверке без чатов не бывает. */
const PROVED = W.tasks.proved;
const DRAFT = W.tasks.draft;
/** Каким задание было, когда нажали кнопку. */
interface Asked { q: Quest; openedAt: string | null; state: Quest['state'] }
const asked = (q: Quest): Asked => ({ q, openedAt: q.openedAt, state: q.state });

/** Задание отдали в работу: запоминаем, что где лежало. Возвращаем его таким, каким оно ушло. `who` — его взял агент. */
async function handOver(c: Ctx, h: Hero, { q: read, openedAt, state }: Asked, signal: AbortSignal, who?: string): Promise<Quest> {
  const base = await remember(bound(c, signal), h);
  signal.throwIfAborted();
  // Пока ждали, задание могли поправить, убрать, начать ещё раз или отправить на проверку.
  const now = find(c, h, read.id);
  if (who && !c.settings.agentsSubmit) throw new Error(W.tasks.forbidden);
  if (who && now.state === 'open' && now.edited) throw new Error(DRAFT);
  if (now.openedAt !== openedAt || now.state !== state) return now;
  // Открытое успели собрать заново, а в работу уходит то, что человек прочитал.
  const q = h.tasks.includes(now) ? now : read;
  q.text = marked(h, q.text);
  // Начали ещё раз — судим всё равно от первого начала: иначе сломанное самой правкой сошло бы за давнее. Новые рабочие копии сверяем с папкой продукта.
  q.base = q.openedAt ? { ...Object.fromEntries(folders(h).flatMap((s) => (base[s.path] ? [[s.path, base[s.path]!]] : []))), ...Object.fromEntries(Object.entries(q.base).filter(([path, b]) => b.files !== undefined || !folders(h).some((s) => s.path === path))) } : base;
  q.begunAt ??= q.openedAt ?? new Date().toISOString();
  q.openedAt = new Date().toISOString();
  // Запоминаем один раз: после неудачной проверки ответ уже другой.
  q.gaps ??= Object.fromEntries(q.plan.checks.flatMap((x) => { const a = ofProgram(h.answers[x]); return a?.verdict === 'no' ? [[x, a.gaps ?? []]] : []; }));
  // В тексте прежних черновиков — вся проверка.
  q.places ??= placesAt(h, q.plan.checks);
  // Все его места успели принять, а у проверки есть другие: экран и текст просят исправить уже их, по ним и судим.
  const goals = goalsOf(h, q);
  for (const [id, own] of Object.entries(q.places)) if (own.length > 0 && goals?.[id]?.length === 0) q.places = { ...q.places, [id]: [...own, ...placesAt(h, [id])[id] ?? []] };
  q.state = 'sent';
  delete q.reason;
  delete q.stopped;
  delete q.fault;
  if (who) q.agent = { name: who, runs: 0 }; else if (q.agent) { delete q.agent.sent; delete q.agent.faults; }
  enlist(c, h, q);
  c.works.delete(q.id);
  await c.save(h);
  return q;
}

/** Задание унесут копированием в другую программу: для проверки это такая же работа. */
export async function copyOut(c: Ctx, h: Hero, id: string, signal: AbortSignal): Promise<string> {
  const q = find(c, h, id);
  if (q.state === 'open') return (await handOver(c, h, asked(q), signal)).text;
  if (q.text !== marked(h, q.text)) { q.text = marked(h, q.text); await c.save(h); }
  return q.text;
}

/** Задание берёт агент, по ключу из `openTasks`. Взятое не начинаем заново: точка отсчёта остаётся. */
export async function takeFor(c: Ctx, h: Hero, t: OpenTask, who: string, signal: AbortSignal): Promise<Quest> {
  if (t.quest) return t.quest;
  const attack = /^К6:(.+)$/.exec(t.plan.key)?.[1];
  const q = find(c, h, attack ? showAttack(c, h, attack) : showQuest(c, h, t.plan.key));
  if (h.tasks.includes(q) && q.state === 'open') throw new Error(DRAFT);
  return handOver(c, h, asked(q), signal, who);
}

/** Начать задание: отдаём ссылку на чат. */
export async function start(c: Ctx, h: Hero, id: string, signal: AbortSignal): Promise<string> {
  const q = find(c, h, id);
  if (q.state === 'checking') throw new Error(W.tasks.wait);
  if (q.state === 'done') throw new Error(W.tasks.done);
  const was = asked(q);
  const list = folders(h);
  const near = q.plan.checks.flatMap((x) => h.answers[x]?.evidence ?? []).map((e) => (e.file ? locate(h, e.file)?.source.id : undefined));
  const s = list.find((f) => near.includes(f.id)) ?? list[0];
  if (!s) throw new Error(W.tasks.download);
  if (!(await isDirectory(s.path))) throw new Error(W.tasks.moved(s.path));
  return chatLink(s.path, marked(h, (await handOver(c, h, was, signal)).text));
}

/** Последний исполнитель этого героя: перепроверяет тот же судья. */
export const lastJudge = (h: Pick<Hero, 'runs'>): Effort | null => { const done = h.runs.filter((r) => r.by && r.stats.length > 0); return (done.filter((r) => r.reason !== 'trial').at(-1) ?? done.at(-1))?.by ?? null; };

/** Изменения видны в нескольких местах, а в работе есть и другие задания: где чьё, знает только человек. Проверка не того места стоит денег. */
const mustPick = (c: Ctx, h: Hero, q: Quest): boolean => (c.works.get(q.id)?.length ?? 0) > 1 && h.tasks.some((x) => x !== q && inWork(x));
const PICK = W.tasks.pick;

export function check(c: Ctx, h: Hero, id: string, workPath: string | null, chosen: Effort | null, agreed: boolean): void {
  const q = find(c, h, id);
  if (q.state !== 'sent' && q.state !== 'failed') throw new Error(W.tasks.start);
  if (workPath === null && mustPick(c, h, q)) throw new Error(PICK);
  const works = c.works.get(q.id) ?? [];
  const work = works.find((w) => w.path === workPath) ?? (workPath ? null : defaultWork(h));
  if (workPath && !work) throw new Error(W.tasks.noCopy);
  const by = chosen ?? lastJudge(h) ?? c.settings.last;
  if (needs(kitOf(h.type), q).judge) {
    if (!by) throw new Error(W.tasks.judge);
    allow(c, h, by, agreed);
  }
  launch(c, h, q, work, workPath !== null, by);
}

/** Начать проверку. `who` — работу сдал агент. `shot` — она из очереди: согласия и пределы к этому времени проверены, а код снят. */
export function launch(c: Ctx, h: Hero, q: Quest, work: Work | null, picked: boolean, by: Effort | null, who?: string, shot?: Shot): void {
  const kit = kitOf(h.type);
  const stats = [...new Set(q.plan.checks.map((id) => kit.get(id)!.stat))];
  // До начала: первая же запись героя должна знать об этом запуске, иначе упавшая программа забыла бы его. Герой занят — откажет `startJob`.
  if (!busy(c, h.id) && !who) renew(q);
  const job = startJob(c, 'recheck', h.id, needs(kitOf(h.type), q).judge ? by : null, stats, (r) => recheck(c, h, q, work, picked, by, stats, r, shot));
  job.view.quest = q.id;
  if (who) job.view.agent = who;
  if (shot) job.queued = true;
}

const defaultWork = (h: Hero): Work | null => { const f = folders(h)[0]; return f ? { label: f.path, path: f.path, sourceId: f.id, kind: 'folder', committed: false } : null; };

/** Чтение кода, а за ним поиск исключений — только у проверок, где он бывает. */
const reading = (kit: Kit, q: Quest): CheckPhase[] => ['read', ...(q.plan.checks.some((id) => kit.get(id)!.hunt !== undefined) ? ['hunt' as const] : [])];

/** Этапы, которых ждём: у атаки только бой, у расчёта исполнителя нет. */
function planOf(kit: Kit, q: Quest, asked: boolean): CheckPhase[] {
  const ids = q.attackId ? [] : q.plan.checks;
  const byTrial = ids.filter((id) => { const k = kit.get(id)!; return k.by === 'trial' && !k.reads; });
  return ['look', ...(q.attackId || byTrial.length > 0 ? ['test' as const] : []), ...(asked ? reading(kit, q) : ids.length > byTrial.length ? ['count' as const] : [])];
}

/** Начался новый этап. Расчёт не справился — читает исполнитель, а за ним поиск исключений. Спорный ответ сразу идёт на второе мнение: поиск исключений, до которого не дошло, из плана уходит. */
function reach(c: Ctx, r: Running, h: Hero, q: Quest, at: CheckPhase): void {
  const now = r.view.check;
  if (!now || now.at === at) return;
  const rest = at === 'second' ? now.plan.filter((p) => p !== 'second' && (p !== 'hunt' || now.at === 'hunt')) : now.plan;
  const plan = rest.includes(at) ? rest : [...rest, ...(at === 'read' ? reading(kitOf(h.type), q) : [at])];
  r.view.check = { plan, at };
  c.changed();
}

/** `picked` — работу выбрали из найденных, а не взяли папку героя. */
async function recheck(c: Ctx, h: Hero, q: Quest, chosen: Work | null, picked: boolean, by: Effort | null, stats: readonly Stat[], r: Running, taken?: Shot): Promise<void> {
  const kit = kitOf(h.type);
  let m: Material | null = null;
  let shot: Shot | null = taken ?? null;
  /** Свежую версию с GitHub взять не вышло: о чём сказать рядом с ответом. */
  let old: string | null = null;
  const spent = meter();
  /** Что проверено до конца. Сорвалось — пусто: расход запишем, а судьёй такой запуск не считаем. */
  let judged: Stat[] = [];
  /** Что лежало в коде: правки, сделанные посреди проверки, уже новые. */
  let print: string | null = null;
  // Агента и задание называем сами: в самой работе они появятся, только когда она уже началась.
  const log = begin(h, r, 'recheck', { by, ...paysOf(c, by), quest: { id: q.id, title: q.plan.title }, ...(q.agent?.sent ? { agent: q.agent.name } : {}) });
  /** Проверка не состоялась: о сделанной работе это ничего не говорит. */
  let broke: string | null = null;
  try {
    r.view.check = { plan: planOf(kit, q, r.view.by !== null), at: 'look' };
    r.view.note = W.common.looking;
    await c.save(h);
    await look(c, h, r.stop.signal);
    if (r.stop.signal.aborted) throw new Error(STOPPED);
    // У работы из очереди место уже проверено, а код снят: что в нём теперь, неважно. Иначе человек выбирает из того, что видно на экране.
    const work = taken ? chosen : picked ? c.works.get(q.id)?.find((w) => w.path === chosen!.path) ?? null : chosen;
    if (!picked && mustPick(c, h, q)) throw new Error(PICK);
    if (picked && !work) throw new Error(W.tasks.noCopy);
    if (work?.kind === 'branch') {
      r.view.note = W.tasks.loading(work.path);
      const [repo] = work.path.split('#');
      await c.github.fetch(repo!, repoDir(c.dataDir, h.id, work.sourceId), { signal: r.stop.signal, onProgress: (n) => { r.view.done = n; c.changed(); } });
    } else old = await refreshCopies(c, h, r);
    r.view.note = null;
    r.view.done = null;
    for (const stat of stats) progress(c, r, stat, { state: 'running', step: W.tasks.step });
    reach(c, r, h, q, r.view.check.plan[1] ?? 'look');
    if (q.attackId) {
      const attack = h.trials.flatMap((t) => t.attacks).findLast((a: Attack) => a.id === q.attackId && a.outcome === 'missed');
      if (!attack) throw new Error(W.tasks.attackGone);
      const v = await replay(c, h, r, { ...attack, hidden: false }, work);
      if (r.stop.signal.aborted) throw new Error(STOPPED);
      if (v.outcome === 'blocked') {
        attack.defended = true;
        q.state = 'done';
        h.scenes.push({ stat: 'tst', from: null, to: null, healed: [], title: attack.title });
      } else { q.state = 'failed'; q.reason = v.outcome === 'missed' ? W.tasks.missed : v.by ?? W.tasks.failed; if (v.outcome !== 'missed') broke = q.reason; }
      return;
    }
    shot ??= await shoot(c, h, q, work, r.stop.signal);
    if (shot.frozen.own) shot = { ...shot, frozen: await shot.frozen.own(r.stop.signal) };
    print = shot.print;
    m = await gather(c, h, { net: c.settings.net, notes: trialNotes(h), signal: r.stop.signal, ...(work ? { work: workPlace(c.dataDir, h.id, work) } : {}) }, shot.frozen);
    lookedOut(h, m);
    const material = m;
    const part = m.parts.find((p) => p.source.id === work?.sourceId);
    const apart = work !== null && (part?.dirty === true || work.kind !== 'folder');
    const before = Object.fromEntries(q.plan.checks.map((id) => [id, h.answers[id]]));
    const left = apart && part ? { source: part.source.id, path: work.path, head: part.head, dirty: part.dirty, ...shot.files } : null;
    const got: Answer[] = [];
    const seen = new Map<string, Compared>();
    const goals = new Map<string, Goal>();
    for (const stat of stats) {
      const mine = q.plan.checks.filter((id) => kit.get(id)!.stat === stat);
      const runs = mine.filter((id) => { const k = kit.get(id)!; return k.by === 'trial' && !k.reads; });
      const rest = mine.filter((id) => !runs.includes(id));
      if (runs.length > 0) reach(c, r, h, q, 'test');
      if (runs.length > 0) got.push(...(await rerun(c, h, r, runs, work)).map((a) => ({ ...a, base: headsOf(material) })));
      if (rest.length > 0) {
        reach(c, r, h, q, r.view.by ? 'read' : 'count');
        // Расчёт мог передать вопрос исполнителю, а тому читать этот продукт ещё не разрешали, или его подключение уже удалили.
        const runner = by && mayRead(h, by.runner) ? c.runners.get(by.runner) : undefined;
        const x: AskContext | null = by && runner ? { runner: gated(spent.of(runner), runner.atOnce ?? AT_ONCE), by, material, signal: r.stop.signal, onStep: (what, why) => { if (r.view.check?.at === 'count') reach(c, r, h, q, 'read'); progress(c, r, stat, doing(what, why)); }, onMode: (mode) => { reach(c, r, h, q, mode); progress(c, r, stat, turned(mode)); } } : null;
        // Исключения, которые уже искали до конца, ищем снова только в изменённом.
        const plan = x && by ? await near(c, h, stat, rest, by, material) : null;
        const a = await answer(c, h, stat, rest, x, material, q.places ?? {}, plan);
        for (const [id, g] of a.goals ?? []) goals.set(id, g);
        if (stat === 'rel' && a.unreleased !== null) h.unreleased = a.unreleased;
        got.push(...a.answers);
        for (const [id, s] of a.seen) seen.set(id, s);
      }
      progress(c, r, stat, { state: 'done' });
    }
    if (r.stop.signal.aborted) throw new Error(STOPPED);
    for (const a of got) if (left && a.verdict !== 'unknown') { a.uncommitted = true; a.work = left; }
    // Коммита у ответа нет — помним сам код: по нему увидим, правили ли его потом.
    if (print) for (const a of got) if (a.base === null) a.print = print;
    q.judgeChanged = got.some((a) => { const was = before[a.id]?.judge; return a.judge.by === 'model' && was?.by === 'model' && was.model !== a.judge.model; });
    const mine = new Set(shot.mine ? q.plan.checks : []);
    // Сцену покажем вместе с итогом: рост уровня ещё не значит, что задание засчитано.
    const better = apply(h, got, { scene: false, note: NOTES.recheck, title: q.plan.title, quest: true, seen, run: r.view.id, mine });
    recount(h, Date.now(), true, r.view.id);
    // Мнение пользователя остаётся за ним, если проверить не вышло: причину берём из нового ответа.
    const rest = q.plan.checks.map((id) => ({ a: ofProgram(h.answers[id]), was: q.gaps?.[id] ?? (ofProgram(before[id])?.verdict === 'no' ? ofProgram(before[id])!.gaps : undefined) })).filter(({ a }) => a && a.verdict !== 'yes' && a.verdict !== 'na');
    // Плохого больше нет, а непроверенным осталось то же, что и до задания: работа сделана, но уровня за это не даём.
    const partly = rest.filter(({ a, was }) => a!.verdict === 'unknown' && was !== undefined && (a!.gaps?.length ?? 0) > 0 && a!.gaps!.every((f) => was.includes(f)));
    const judges = new Map(await Promise.all(rest.map(async ({ a }) => [a!.id, await judgeGoal(c, h, q, work, material, a!, goals.get(a!.id))] as const)));
    // Места задания исправлены, а среди других нет критичного от самой правки: работа принята, проверка «да» не становится.
    const open = rest.filter((x) => !partly.includes(x) && judges.get(x.a!.id)?.left.length !== 0).map(({ a }) => a!);
    q.left = Object.fromEntries(open.flatMap((a) => { const j = judges.get(a.id); return j ? [[a.id, j.left]] : []; }));
    q.others = open.length > 0 ? 0 : [...judges.values()].reduce((n, j) => n + (j?.others ?? 0), 0);
    if (!q.others) delete q.others;
    q.state = open.length === 0 ? 'done' : 'failed';
    stage(h, open.length === 0 ? better : better.map((s) => ({ ...s, refused: true })));
    if (open.length === 0) q.run = r.view.id;
    if (open.length === 0 && partly.length > 0) q.reason = W.tasks.calm(partly.map(({ a }) => a!.why).join(' '));
    if (open.length === 0 && rest.some(({ a }) => isBlind(a))) q.reason = PROVED;
    if (open.length === 0 && trifling(h, q)) q.reason = TRIFLES;
    const brought = [...judges.values()].map((j) => j?.brought).filter(Boolean).join(' ');
    if (open.length === 0 && brought) q.reason = [q.reason, brought].filter(Boolean).join(' ');
    if (open.length > 0) q.reason = open.map((a) => judges.get(a.id)?.why ?? a.why).join(' ');
    judged = [...stats];
    if (q.agent) delete q.agent.faults;
    // Расчёт не достучался до сети: с тем же кодом ответ может стать другим.
    if (print && !got.some((a) => a.verdict === 'unknown' && a.judge.by === 'program')) q.print = print; else delete q.print;
  } catch (e) {
    q.state = q.openedAt ? 'sent' : 'open';
    q.reason = r.stop.signal.aborted ? (r.view.stopping ? W.tasks.stopped : W.tasks.interrupted) : message(e);
    // Программу закрыли — это не решение человека.
    if (r.view.stopping) q.stopped = true;
    else {
      r.failed = { fault: r.stop.signal.aborted ? 'closed' : e instanceof RunnerError ? e.kind : 'other', by };
      const tries = q.agent?.runs;
      faulted(q, r.failed.fault);
      broke = [q.reason, ...(q.agent && q.agent.runs !== tries ? [W.tasks.returned] : [])].join('. ');
    }
  } finally {
    if (old && q.state === 'failed') q.reason = `${q.reason ?? ''} ${old}`.trim();
    const why = q.reason === undefined ? {} : { why: q.reason };
    // Ответ уже записан — остановка опоздала: итог настоящий.
    finish(h, log, (judged.length > 0 ? null : cutOf(r)) ?? (broke !== null ? { how: 'failed', why: broke } : { how: q.state === 'done' ? 'accepted' : 'refused', ...why }), { stats: judged, ...spent.total(), ...spent.kinds() });
    await (m ?? shot?.frozen)?.dispose();
    await c.save(h);
  }
}

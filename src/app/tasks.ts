import type { Attack, CheckPhase, Effort, Hero, HeroView, LessonView, Quest, Work } from '../contract/state.ts';
import { checkById } from '../core/checks.ts';
import type { Compared } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { lessons, type Lesson } from '../core/mentor.ts';
import { QUEST_MARK, quests, questFor, questText, type LessonSource, type QuestPlan } from '../core/quest.ts';
import type { Answer, Stat, Verdict } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { chatLink } from '../link/link.ts';
import { isDirectory } from '../platform/files.ts';
import { workFiles } from '../sources/repo.ts';
import { apply } from './apply.ts';
import { meter, type AskContext } from './assess.ts';
import { allow, bound, folders, hero, message, progress, startJob, type Ctx, type Running } from './context.ts';
import { lastFight, replay, rerun } from './fight.ts';
import { refreshCopies } from './download.ts';
import { gather, repoDir, repoOf, workPlace, type Material } from './material.ts';
import { HUNTING } from './refute.ts';
import { answer, headsOf, SECOND, trialNotes } from './study.ts';
import { recount } from './usage.ts';
import { look, remember, worked } from './watch.ts';
import { linesOf, locate, root } from './where.ts';

const newQuest = (plan: QuestPlan, text: string): Quest => ({ id: `q-${Date.now().toString(36)}`, plan, text, state: 'open', openedAt: null, base: {} });

const inWork = (q: Quest | null): q is Quest => q?.state === 'sent' || q?.state === 'failed';
const about = (q: Quest): string => [q.plan.key, q.attackId ?? '', q.lesson?.teacher ?? ''].join('|');

async function setQuest(c: Ctx, h: Hero, q: Quest): Promise<void> {
  if (h.quest?.state === 'checking') throw new Error('Дождитесь конца проверки прошлого задания');
  const same = h.quest !== null && h.quest.state !== 'done' && about(h.quest) === about(q);
  // То же задание уже взято: правленый текст и точка отсчёта остаются. Нетронутое берём заново: после оценки причина могла смениться.
  if (same && (inWork(h.quest) || h.quest!.edited)) return;
  if (h.quest && h.quest.state !== 'done' && !same) c.dropped.set(h.id, h.quest);
  h.quest = q;
  c.works.delete(h.id);
  await c.save(h);
}

export async function take(c: Ctx, h: Hero, key: string): Promise<void> {
  const plan = quests(h.type, h.answers).find((q) => q.key === key) ?? (checkById(key) ? questFor([key], h.answers) : undefined);
  if (!plan || plan.checks.some((id) => checkById(id)?.by === 'owner')) throw new Error('Этого задания уже нет');
  // «Научить тесты замечать поломку» — это всегда конкретная пробитая атака.
  if (key === 'К6') {
    const missed = openAttack(h);
    if (!missed) throw new Error('Все пробитые места уже закрыты тестами. Проведите новое испытание');
    return takeAttack(c, h, missed.id);
  }
  return setQuest(c, h, newQuest(plan, questText(h.name, plan, h.answers)));
}

export async function drop(c: Ctx, h: Hero): Promise<void> {
  if (h.quest?.state === 'checking') throw new Error('Сначала остановите проверку');
  if (h.quest && h.quest.state !== 'done') c.dropped.set(h.id, h.quest);
  h.quest = null;
  c.works.delete(h.id);
  await c.save(h);
}

/** Вернуть задание, от которого отказались или которое заменили другим. */
export async function bringBack(c: Ctx, h: Hero): Promise<void> {
  const q = c.dropped.get(h.id);
  if (!q) throw new Error('Вернуть нечего');
  if (h.quest?.state === 'checking') throw new Error('Сначала остановите проверку');
  c.dropped.delete(h.id);
  if (h.quest && h.quest.state !== 'done') c.dropped.set(h.id, h.quest);
  h.quest = q;
  c.works.delete(h.id);
  await c.save(h);
}

/** Задание, которое закроет ваш ответ: перепроверка его не засчитала, а вы оспорили последнее, что держало его открытым. */
export function closedBy(h: Hero, check: string, verdict: Verdict): Quest | null {
  const q = h.quest;
  const fine = (v: Verdict | undefined): boolean => v === 'yes' || v === 'na';
  return q && !q.attackId && q.state === 'failed' && q.plan.checks.includes(check) && q.plan.checks.every((id) => fine(id === check ? verdict : h.answers[id]?.verdict)) ? q : null;
}

/** Вернули ответ проверки: задание, засчитанное с ваших слов, снова не засчитано, с прежней причиной. */
export function reopen(h: Hero, check: string): void {
  const q = h.quest;
  if (q?.state === 'done' && q.byUser && q.plan.checks.includes(check)) { q.state = 'failed'; delete q.byUser; }
}

/** Пробитая атака последнего боя, которую ещё не закрыли тестом. */
export const openAttack = (h: Hero): Attack | undefined => lastFight(h)?.attacks.find((a) => a.outcome === 'missed' && !a.defended);

/** Задание по пробитой атаке. */
function attackTask(h: Hero, attack: Attack): { plan: QuestPlan; text: string } {
  const plan: QuestPlan = { ...questFor(['К6'], h.answers), title: `Закрыть тестом: ${attack.title}`, why: `Тесты не заметили ошибку в ${attack.file}`, gains: [] };
  return { plan, text: questText(h.name, plan, {}, { attack }) };
}

/** Задания героя. Все пробитые места закрыты: «Научить тесты замечать поломку» решает только новое испытание. */
export const openQuests = (h: Hero): QuestPlan[] => quests(h.type, h.answers).filter((q) => q.key !== 'К6' || openAttack(h) !== undefined);

/** Задание из списка и его полный текст. Ничего не берёт и не записывает. */
export function readTask(h: Hero, plan: QuestPlan): { plan: QuestPlan; text: string } {
  const attack = plan.key === 'К6' ? openAttack(h) : undefined;
  return attack ? attackTask(h, attack) : { plan, text: questText(h.name, plan, h.answers) };
}

export async function takeAttack(c: Ctx, h: Hero, attackId: string): Promise<void> {
  const attack = lastFight(h)?.attacks.find((a) => a.id === attackId);
  if (!attack || attack.outcome !== 'missed') throw new Error('Эта атака уже отбита или её нет');
  const { plan, text } = attackTask(h, attack);
  return setQuest(c, h, { ...newQuest(plan, text), attackId });
}

/** Уроки от других героев владельца. */
export function lessonsOf(c: Ctx, h: Hero): LessonView[] {
  const others = [...c.heroes.values()].map((t) => ({ id: t.id, type: t.type, answers: t.answers, mayTeach: t.mayTeach }));
  return lessons({ id: h.id, type: h.type, answers: h.answers }, others).map((l: Lesson): LessonView => {
    const check = checkById(l.check)!;
    const t = c.heroes.get(l.teacher)!;
    return { key: l.key, check: l.check, title: check.title, todo: check.todo, teacher: t.id, teacherName: t.name, why: t.answers[l.check]!.why, wound: l.wound, gain: l.gain, stat: check.stat };
  });
}

export function noLessons(c: Ctx, h: Hero): HeroView['noLessons'] {
  const others = [...c.heroes.values()].filter((x) => x.id !== h.id);
  if (others.length === 0) return 'Учиться пока не у кого: добавьте второго героя';
  if (!h.assessedAt) return 'Сначала изучите этого героя';
  const studied = others.filter((x) => x.assessedAt);
  if (studied.length === 0) return 'Другие герои ещё не изучены';
  if (!studied.some((x) => x.mayTeach)) return 'Ни одному герою не разрешено учить других. Разрешение — в настройках героя';
  return 'Всё, что умеют другие ваши герои, этот уже умеет';
}

const EXCERPT = 14;
export async function takeLesson(c: Ctx, h: Hero, key: string): Promise<void> {
  const l = lessonsOf(c, h).find((x) => x.key === key);
  if (!l) throw new Error('Этого урока уже нет');
  const t = hero(c, l.teacher);
  const a = t.answers[l.check]!;
  const proof = a.evidence.filter((e) => e.file && e.status === 'verified' && !e.file.includes('productrpg-facts'));
  const top = proof[0];
  const text = top?.file ? await linesOf(c, t, top.file).catch(() => null) : null;
  const from = Math.max(0, (top?.line ?? 1) - 3);
  const at = top?.file ? locate(t, top.file) : null;
  const plan = questFor([l.check], h.answers);
  const lesson: LessonSource = {
    teacher: t.name, why: a.why, root: at ? root(at.source) : '',
    evidence: proof.map((e) => ({ ...e, file: locate(t, e.file!)?.file ?? e.file! })),
    excerpt: text ? hideSecrets(text.lines.slice(from, from + EXCERPT).map((s) => s.slice(0, 160)).join('\n')) : '',
  };
  return setQuest(c, h, { ...newQuest({ ...plan, title: l.todo }, questText(h.name, plan, h.answers, { lesson })), lesson: { teacher: t.id, check: l.check } });
}

/** Метку могли стереть вместе с текстом, а по ней чат с заданием не попадает в доказательства. */
const marked = (h: Hero, text: string): string => (text.includes(QUEST_MARK) ? text : `${QUEST_MARK}: ${h.name}\n\n${text}`.slice(0, 4900));

/** Задание отдали в работу: запоминаем, что где лежало. */
async function handOver(c: Ctx, h: Hero, q: Quest, signal: AbortSignal): Promise<void> {
  const base = await remember(bound(c, signal), h);
  signal.throwIfAborted();
  q.text = marked(h, q.text);
  q.base = base;
  q.openedAt = new Date().toISOString();
  // Запоминаем один раз: после неудачной проверки ответ уже другой.
  q.gaps ??= Object.fromEntries(q.plan.checks.flatMap((id) => { const a = ofProgram(h.answers[id]); return a?.verdict === 'no' ? [[id, a.gaps ?? []]] : []; }));
  q.state = 'sent';
  delete q.reason;
  c.works.delete(h.id);
  await c.save(h);
}

/** Задание унесут копированием в другую программу: для проверки это такая же работа. */
export async function copyOut(c: Ctx, h: Hero, signal: AbortSignal): Promise<string> {
  const q = h.quest;
  if (!q) throw new Error('Задание не выбрано');
  if (q.state === 'open') await handOver(c, h, q, signal);
  else if (q.text !== marked(h, q.text)) { q.text = marked(h, q.text); await c.save(h); }
  return q.text;
}

/** Открыть задание: отдаём ссылку на чат. */
export async function start(c: Ctx, h: Hero, signal: AbortSignal): Promise<string> {
  const q = h.quest;
  if (!q) throw new Error('Задание не выбрано');
  const list = folders(h);
  const near = q.plan.checks.flatMap((id) => h.answers[id]?.evidence ?? []).map((e) => (e.file ? locate(h, e.file)?.source.id : undefined));
  const s = list.find((f) => near.includes(f.id)) ?? list[0];
  if (!s) throw new Error('Сначала скачайте репозиторий в папку: задание открывается в ней');
  if (!(await isDirectory(s.path))) throw new Error(`Папки ${s.path} больше нет. Укажите новую`);
  await handOver(c, h, q, signal);
  return chatLink(s.path, q.text);
}

/** Последний исполнитель этого героя: перепроверяет тот же судья. */
export const lastJudge = (h: Pick<Hero, 'runs'>): Effort | null => { const done = h.runs.filter((r) => r.by && r.stats.length > 0); return (done.filter((r) => r.reason !== 'trial').at(-1) ?? done.at(-1))?.by ?? null; };

export function check(c: Ctx, h: Hero, workPath: string | null, chosen: Effort | null, agreed: boolean): void {
  const q = h.quest;
  if (!q || (q.state !== 'sent' && q.state !== 'failed')) throw new Error('Сначала откройте задание');
  const works = c.works.get(h.id) ?? [];
  const work = works.find((w) => w.path === workPath) ?? (workPath ? null : defaultWork(h));
  if (workPath && !work) throw new Error('Этой копии проекта уже нет');
  const by = chosen ?? lastJudge(h) ?? c.settings.last;
  const ids = q.attackId ? [] : q.plan.checks;
  const ask = ids.filter((id) => { const k = checkById(id)!; return k.by === 'model' || k.reads === true; });
  if (ask.length > 0) {
    if (!by) throw new Error('Выберите исполнителя');
    allow(c, h, by, agreed);
  }
  const stats = [...new Set(q.plan.checks.map((id) => checkById(id)!.stat))];
  startJob(c, 'recheck', h.id, ask.length > 0 ? by : null, stats, (r) => recheck(c, h, q, work, workPath !== null, by, stats, r));
  q.state = 'checking';
  delete q.reason;
}

const defaultWork = (h: Hero): Work | null => { const f = folders(h)[0]; return f ? { label: f.path, path: f.path, sourceId: f.id, kind: 'folder', committed: false } : null; };

/** Чтение кода, а за ним поиск исключений — только у проверок, где он бывает. */
const reading = (q: Quest): CheckPhase[] => ['read', ...(q.plan.checks.some((id) => checkById(id)!.hunt !== undefined) ? ['hunt' as const] : [])];

/** Этапы, которых ждём: у атаки только бой, у расчёта исполнителя нет. */
function planOf(q: Quest, asked: boolean): CheckPhase[] {
  const ids = q.attackId ? [] : q.plan.checks;
  const byTrial = ids.filter((id) => { const k = checkById(id)!; return k.by === 'trial' && !k.reads; });
  return ['look', ...(q.attackId || byTrial.length > 0 ? ['test' as const] : []), ...(asked ? reading(q) : ids.length > byTrial.length ? ['count' as const] : [])];
}

/** Начался новый этап. Расчёт не справился — читает исполнитель, а за ним поиск исключений. Спорный ответ сразу идёт на второе мнение: поиск исключений, до которого не дошло, из плана уходит. */
function reach(c: Ctx, r: Running, q: Quest, at: CheckPhase): void {
  const now = r.view.check;
  if (!now || now.at === at) return;
  const rest = at === 'second' ? now.plan.filter((p) => p !== 'second' && (p !== 'hunt' || now.at === 'hunt')) : now.plan;
  const plan = rest.includes(at) ? rest : [...rest, ...(at === 'read' ? reading(q) : [at])];
  r.view.check = { plan, at };
  c.changed();
}

/** `picked` — работу выбрали из найденных, а не взяли папку героя. */
async function recheck(c: Ctx, h: Hero, q: Quest, chosen: Work | null, picked: boolean, by: Effort | null, stats: readonly Stat[], r: Running): Promise<void> {
  const started = Date.now();
  let m: Material | null = null;
  /** Свежую версию с GitHub взять не вышло: о чём сказать рядом с ответом. */
  let old: string | null = null;
  const spent = meter();
  /** Что проверено до конца. Сорвалось — пусто: расход запишем, а судьёй такой запуск не считаем. */
  let judged: Stat[] = [];
  try {
    r.view.check = { plan: planOf(q, r.view.by !== null), at: 'look' };
    r.view.note = 'Смотрю, что изменилось';
    await c.save(h);
    await look(c, h, r.stop.signal);
    if (r.stop.signal.aborted) throw new Error('Остановлено');
    const work = picked ? c.works.get(h.id)?.find((w) => w.path === chosen!.path) ?? null : chosen;
    if (picked && !work) throw new Error('Этой копии проекта уже нет');
    if (work?.kind === 'branch') {
      r.view.note = `Загружаю ${work.path.replace('#', ', ветка ')}`;
      const [repo] = work.path.split('#');
      await c.github.fetch(repo!, repoDir(c.dataDir, h.id, work.sourceId), { signal: r.stop.signal, onProgress: (n) => { r.view.done = n; c.changed(); } });
    } else old = await refreshCopies(c, h, r);
    r.view.note = null;
    r.view.done = null;
    for (const stat of stats) progress(c, r, stat, { state: 'running', step: 'смотрит сделанное' });
    reach(c, r, q, r.view.check.plan[1] ?? 'look');
    if (q.attackId) {
      const attack = h.trials.flatMap((t) => t.attacks).findLast((a: Attack) => a.id === q.attackId && a.outcome === 'missed');
      if (!attack) throw new Error('Этой атаки уже нет');
      const v = await replay(c, h, r, { ...attack, hidden: false }, work);
      if (r.stop.signal.aborted) throw new Error('Остановлено');
      if (v.outcome === 'blocked') {
        attack.defended = true;
        q.state = 'done';
        h.scenes.push({ stat: 'tst', from: null, to: null, healed: [], title: attack.title });
      } else { q.state = 'failed'; q.reason = v.outcome === 'missed' ? 'Тесты снова не заметили эту ошибку' : v.by ?? 'Проверить не удалось'; }
      return;
    }
    m = await gather(c, h, { net: c.settings.net, notes: trialNotes(h), signal: r.stop.signal, ...(work ? { work: workPlace(c.dataDir, h.id, work) } : {}) });
    const material = m;
    const part = m.parts.find((p) => p.source.id === work?.sourceId);
    const apart = work !== null && (part?.dirty === true || work.kind !== 'folder');
    const before = Object.fromEntries(q.plan.checks.map((id) => [id, h.answers[id]]));
    const source = h.sources.find((s) => s.id === work?.sourceId);
    const left = apart && part && source ? { source: source.id, path: work.path, head: part.head, dirty: part.dirty, ...(work.kind === 'branch' ? { base: null, files: {} } : await workFiles(c.git, await repoOf(c, h.id, source), work.path)) } : null;
    const got: Answer[] = [];
    const seen = new Map<string, Compared>();
    for (const stat of stats) {
      const mine = q.plan.checks.filter((id) => checkById(id)!.stat === stat);
      const runs = mine.filter((id) => { const k = checkById(id)!; return k.by === 'trial' && !k.reads; });
      const rest = mine.filter((id) => !runs.includes(id));
      if (runs.length > 0) reach(c, r, q, 'test');
      if (runs.length > 0) got.push(...(await rerun(c, h, r, runs, work)).map((a) => ({ ...a, base: headsOf(material) })));
      if (rest.length > 0) {
        reach(c, r, q, r.view.by ? 'read' : 'count');
        // Расчёт мог передать вопрос исполнителю, а тому читать этот продукт ещё не разрешали, или его подключение уже удалили.
        const runner = by && h.readers.includes(by.runner) ? c.runners.get(by.runner) : undefined;
        const x: AskContext | null = by && runner ? { runner: spent.of(runner), by, material, signal: r.stop.signal, onStep: (step) => { if (r.view.check?.at === 'count') reach(c, r, q, 'read'); progress(c, r, stat, { step }); }, onNote: (step) => { if (step === HUNTING) reach(c, r, q, 'hunt'); if (step === SECOND) reach(c, r, q, 'second'); progress(c, r, stat, { step }); } } : null;
        const a = await answer(c, h, stat, rest, x, material, true);
        if (stat === 'rel' && a.unreleased !== null) h.unreleased = a.unreleased;
        got.push(...a.answers);
        for (const [id, s] of a.seen) seen.set(id, s);
      }
      progress(c, r, stat, { state: 'done', step: null });
    }
    if (r.stop.signal.aborted) throw new Error('Остановлено');
    for (const a of got) if (left && a.verdict !== 'unknown') { a.uncommitted = true; a.work = left; }
    q.judgeChanged = got.some((a) => { const was = before[a.id]?.judge; return a.judge.by === 'model' && was?.by === 'model' && was.model !== a.judge.model; });
    const mine = new Set(await worked(c, q, work).catch(() => false) ? q.plan.checks : []);
    apply(h, got, { scene: true, note: 'Задание', title: q.plan.title, quest: true, seen, run: r.view.id, mine });
    recount(h, Date.now(), true, r.view.id);
    // Мнение пользователя остаётся за ним, если проверить не вышло: причину берём из нового ответа.
    const rest = q.plan.checks.map((id) => ({ a: ofProgram(h.answers[id]), was: q.gaps?.[id] ?? (ofProgram(before[id])?.verdict === 'no' ? ofProgram(before[id])!.gaps : undefined) })).filter(({ a }) => a && a.verdict !== 'yes' && a.verdict !== 'na');
    // Плохого больше нет, а непроверенным осталось то же, что и до задания: работа сделана, но уровня за это не даём.
    const partly = rest.filter(({ a, was }) => a!.verdict === 'unknown' && was !== undefined && (a!.gaps?.length ?? 0) > 0 && a!.gaps!.every((f) => was.includes(f)));
    const open = rest.filter((x) => !partly.includes(x)).map(({ a }) => a);
    q.state = open.length === 0 ? 'done' : 'failed';
    if (open.length === 0 && partly.length > 0) q.reason = `Опасного больше нет, но уровень пока не вырос. ${partly.map(({ a }) => a!.why).join(' ')}`;
    if (open.length > 0) q.reason = open.map((a) => a!.why).join(' ');
    judged = [...stats];
  } catch (e) {
    q.state = q.openedAt ? 'sent' : 'open';
    q.reason = r.stop.signal.aborted ? 'Вы остановили проверку' : message(e);
  } finally {
    await m?.dispose();
    if (judged.length > 0 || spent.any()) h.runs.push({ id: r.view.id, reason: 'recheck', at: new Date(started).toISOString(), ms: Date.now() - started, by, stats: judged, ...spent.total() });
    if (old && q.state === 'failed') q.reason = `${q.reason ?? ''} ${old}`.trim();
    await c.save(h);
  }
}

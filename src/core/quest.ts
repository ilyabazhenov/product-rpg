import { placeName } from './files.ts';
import { pick } from '../lang/index.ts';
import { said, type Kit } from './checks.ts';
import { inFacts } from './evidence.ts';
import { isFresh, levelAfter, lostBy, statLevel } from './levels.ts';
import { isMarked, mark, moreOf } from './marks.ts';
import { gradeOf, isWound, rankOf, remembered } from './rank.ts';
import { isFlawList, listed, samePlace } from './refute.ts';
import type { Answer, Answers, Evidence, Flaw, Stat } from './types.ts';
import { W } from './words/index.ts';

const Q = W.quest;

/** Проверки, которые чинятся одной работой: обновление платформы закрывает и уязвимость, и поддержку. */
const BUNDLES: { ids: string[]; title: string }[] = [
  { ids: ['Б2', 'Т1'], title: Q.bundle },
];

/** Так расчёт называет вредоносный пакет в объяснении: его удаляют, а не обновляют. */
export const EVIL = mark('evil');
const isEvil = (answers: Answers): boolean => answers['Б2']?.verdict === 'no' && isMarked('evil', answers['Б2'].why);

/** Сколько проверок одного задания, дошедших до конца, агенты могут получить. Каждая тратит подписку человека. */
export const AGENT_RUNS = 5;
/** После стольких сбоев исполнителя подряд сдаёт только человек: сама проверка, похоже, не работает. */
export const AGENT_FAULTS = 2;
/** Сколько проверок в сутки агенты могут запустить у всех героев вместе. Выбирает человек, null — без предела. */
export const AGENT_DAY = [20, 50, 100, null] as const;
export type AgentDay = (typeof AGENT_DAY)[number];
export const isAgentDay = (v: unknown): v is AgentDay => (AGENT_DAY as readonly unknown[]).includes(v);
/** Сдаст ли агент работу сам. Человек остановил проверку или сдач больше нет — дальше только человек. */
export const agentMay = (q: { stopped?: boolean; agent?: { runs: number; faults?: number } }): boolean => !q.stopped && (q.agent?.runs ?? 0) < AGENT_RUNS && (q.agent?.faults ?? 0) < AGENT_FAULTS;

/** Что понадобится проверке: запуск тестов в копии и модель, которая прочитает код. Отбитую атаку и расчёт проверяет программа. */
export function needs(kit: Kit, q: { plan: { checks: readonly string[] }; attackId?: string }): { tests: boolean; judge: boolean } {
  const list = q.attackId !== undefined ? [] : q.plan.checks.map((id) => kit.get(id)!);
  return { tests: q.attackId !== undefined || list.some((k) => k.by === 'trial' && !k.reads), judge: list.some((k) => k.by === 'model' || k.reads === true) };
}

/** null — у характеристики мало ответов, и числа нет ни до задания, ни после. */
export interface Gain { stat: Stat; from: number | null; to: number | null }
/** Прирост, который видно числом. */
export const grows = (g: Gain): g is Gain & { from: number; to: number } => g.from !== null && g.to !== null && g.to > g.from;

export interface QuestPlan {
  /** Постоянный ключ задания: проверки, по которым оно собрано. */
  key: string;
  checks: string[];
  title: string;
  why: string;
  wound: boolean;
  /** Раздел в списке. У заданий, взятых до появления важности, его нет. */
  shelf?: Shelf;
  /** Сценарий самой важной находки: что сделал человек и что потерял. */
  story?: string;
  gains: Gain[];
}
/** `rest` — мест проверка не назвала, и важность не известна: выдавать такие за важные нельзя. */
export const SHELVES = ['critical', 'important', 'rest'] as const;
export type Shelf = (typeof SHELVES)[number];

/** Отставшие библиотеки, все до одной названные в уязвимых или снятых с поддержки: их обновит то же задание. */
function sameUpdate(answers: Answers): boolean {
  const lines = (answers['Т2']?.evidence ?? []).filter((e) => e.kind === 'measure').flatMap((e) => (e.output ?? '').split('\n')).filter((l) => l.trim() !== '');
  const named = new Set(['Б2', 'Т1'].flatMap((id) => (answers[id]?.why ?? '').toLowerCase().split(/[\s,]+/)));
  return lines.length > 0 && lines.every((l) => { const m = /^(\S+) \S+ → /.exec(l); return m !== null && named.has(m[1]!.toLowerCase()); });
}

/** По чему узнаём то же задание: ключ плана, атака и учитель урока. Одинаковых у героя не бывает. */
export const about = (q: { plan: Pick<QuestPlan, 'key'>; attackId?: string; lesson?: { teacher: string } }): string => [q.plan.key, q.attackId ?? '', q.lesson?.teacher ?? ''].join('|');

/** Отдано в работу и ещё не засчитано. */
export const inWork = (q: { state: string }): boolean => q.state === 'sent' || q.state === 'checking' || q.state === 'failed';

/** Не урок и не пробитая атака: такое задание — то же, что предложение из списка. */
export const plain = (q: { attackId?: string; lesson?: unknown }): boolean => !q.lesson && !q.attackId;

/** Какие предложения уже делают: само задание или все его проверки в работе. Урок и атака предложение не занимают. */
export function takenBy(tasks: readonly { plan: Pick<QuestPlan, 'key' | 'checks'>; state: string; attackId?: string; lesson?: unknown }[]): (q: Pick<QuestPlan, 'key' | 'checks'>) => boolean {
  const own = tasks.filter((q) => inWork(q) && plain(q));
  const checks = new Set(own.flatMap((q) => q.plan.checks));
  return (q) => own.some((x) => x.plan.key === q.key) || q.checks.every((id) => checks.has(id));
}

const isOpen = (a: Answer | undefined): a is Answer => a !== undefined && (a.verdict === 'no' || a.verdict === 'almost');

/** Что задание даст при нынешних ответах. */
export function gainsOf(kit: Kit, ids: readonly string[], answers: Answers): Gain[] {
  // Взятое задание могло остаться от ступени выше: в уровень оно тогда не идёт.
  const stats = [...new Set(ids.flatMap((id) => kit.get(id)?.stat ?? []))];
  return stats.flatMap((stat) => {
    const now = statLevel(kit, stat, answers);
    return isFresh(now) || now.na ? [] : [{ stat, from: now.level, to: levelAfter(kit, stat, answers, ids) }];
  });
}

/** Раздел и сценарий по нынешним находкам. */
function shelfOf(kit: Kit, ids: readonly string[], answers: Answers): Pick<QuestPlan, 'shelf' | 'story'> {
  const flaws = ids.flatMap((id) => (answers[id] ? [...flawsOf(answers[id]), ...(isOpen(answers[id]) ? remembered(answers[id]) : [])] : []));
  const top = flaws.find((f) => rankOf(f) === 'critical');
  const wound = ids.some((id) => { const c = kit.get(id); return c !== undefined && isWound(c, answers[id]); });
  const story = (top ?? flaws.find((f) => gradeOf(f)?.story) ?? flaws[0]) as Flaw | undefined;
  return { shelf: top || wound ? 'critical' : flaws.length > 0 ? 'important' : 'rest', ...(story && gradeOf(story)?.story ? { story: gradeOf(story)!.story } : {}) };
}

/** Входят ли в задание все места его проверок. Не все — «да» оно не даст, и прирост обещать нельзя. */
const isWhole = (places: Goals, answers: Answers): boolean => Object.entries(places).every(([id, own]) => { const a = answers[id]; return !a || own.length === 0 || flawsOf(a).every((f) => own.some((p) => samePlace(p, f))); });

/** Одно задание на одну или несколько связанных проверок. `places` — только на эти их места. */
export function questFor(kit: Kit, ids: readonly string[], answers: Answers, title?: string, places?: Goals): QuestPlan {
  const own = onlyGoals(answers, places);
  const checks = ids.map((id) => kit.get(id)!);
  const wounds = new Set(checks.flatMap((c) => statLevel(kit, c.stat, answers).wounds));
  return {
    key: ids.join('+'),
    checks: [...ids],
    title: title ?? (ids[0] === 'Б2' && isEvil(answers) ? Q.evil : said(checks[0]!).todo),
    why: own[ids[0]!]?.why ?? '',
    wound: ids.some((id) => wounds.has(id)),
    ...shelfOf(kit, ids, own),
    gains: places && !isWhole(places, answers) ? [] : gainsOf(kit, ids, answers),
  };
}

/** План взятого задания по нынешним ответам: пометка, причина и прирост, сохранённые при взятии, могли устареть. Ответа нет — причина прежняя. */
export const planNow = (kit: Kit, { story: _, ...plan }: QuestPlan, answers: Answers, places?: Goals): QuestPlan => ({
  ...plan, ...shelfOf(kit, plan.checks, onlyGoals(answers, places)), why: onlyGoals(answers, places)[plan.checks[0]!]?.why ?? plan.why, gains: places && !isWhole(places, answers) ? [] : gainsOf(kit, plan.checks, answers),
  wound: plan.checks.some((id) => { const stat = kit.get(id)?.stat; return stat !== undefined && statLevel(kit, stat, answers).wounds.includes(id); }),
});

/**
 * Все задания героя: сначала критичное, потом важное, потом те, где мест нет. Внутри — обязательные: они держат «пока рано». Дальше то, из-за чего уровень теряет больше всего: вес × недоказанное.
 * «Неизвестно» заданием не становится: там сначала нужна проверка, а не правка. Форма владельца — тоже: кодом её не исправить. `held` — что сейчас исправить нельзя (`heldBack`).
 */
export function quests(kit: Kit, answers: Answers, held: ReadonlySet<string> = new Set()): QuestPlan[] {
  const open = kit.checks.filter((c) => c.by !== 'owner' && !held.has(c.id) && isOpen(answers[c.id])).map((c) => c.id);
  const left = new Set(open);
  const out: QuestPlan[] = [];
  for (const b of BUNDLES) {
    const ids = b.ids.filter((id) => left.has(id));
    // Вредоносный пакет ждать обновления платформы не должен.
    if (ids.length < 2 || (ids.includes('Б2') && isEvil(answers))) continue;
    // Ключ прежний, что бы ни добавилось: по нему узнаётся уже взятое задание.
    const key = ids.join('+');
    if (ids.includes('Б2') && ids.includes('Т1') && left.has('Т2') && sameUpdate(answers)) ids.push('Т2');
    ids.forEach((id) => left.delete(id));
    out.push({ ...questFor(kit, ids, answers, b.title), key });
  }
  for (const id of open) if (left.has(id)) out.push(questFor(kit, [id], answers));
  // Прирост характеристики для порядка не годится: чем меньше в ней проверок, тем он больше.
  const lost = (q: QuestPlan): number => q.checks.reduce((a, id) => a + lostBy(id, answers[id]!.verdict), 0);
  const must = (q: QuestPlan): boolean => q.checks.some((id) => kit.get(id)!.wound);
  const order = new Map(open.map((id, i) => [id, i]));
  return out.sort((a, b) =>
    SHELVES.indexOf(a.shelf!) - SHELVES.indexOf(b.shelf!)
    || Number(b.wound) - Number(a.wound)
    || Number(must(b)) - Number(must(a))
    || lost(b) - lost(a)
    || order.get(a.checks[0]!)! - order.get(b.checks[0]!)!);
}

/** Чужое одной строкой: с переносом слова из файла встали бы отдельной строкой, как наши указания. */
export const flat = (s: string): string => s.replace(/\p{Cf}/gu, '').replace(/[\p{C}\s]+/gu, ' ').trim();
export const short = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

const QUOTE = 160;
/** Место и цитата. `quote` — сколько знаков цитаты оставить, 0 — только место. */
function lineOf(e: Evidence, quote: number): string {
  // Там чужой текст: заголовок обращения или слова из чата. Агенту с правом писать файлы его не передаём.
  if (e.file && inFacts(e.file)) return flat(`${e.file}${e.line ? `:${e.line}` : ''}`);
  if (e.file) { const place = flat(placeName({ ...e, file: e.file })); return e.quote && quote > 0 ? Q.quoted(place, short(flat(e.quote), quote)) : place; }
  if (e.commit) return Q.commit(flat(e.commit));
  if (e.url) return flat(e.url);
  if (e.command) return `${flat(e.command)}${e.output ? ` → ${flat(e.output).slice(0, 160)}` : ''}`;
  return e.where?.length ? Q.looked(flat(e.where.join(', '))) : '';
}
/** Как доказательство выглядит в тексте задания. */
export const evidenceLine = (e: Evidence): string => lineOf(e, QUOTE);

/** Метка в тексте: по ней чат с заданием не попадёт в доказательства перепроверки. */
const QUEST_MARKS = { ru: 'Задание ProductRPG', en: 'ProductRPG task' };
export const QUEST_MARK = pick(QUEST_MARKS);
/** То же для остальных ответов агентам. */
const AGENT_MARKS = { ru: 'Ответ ProductRPG', en: 'ProductRPG reply' };
export const AGENT_MARK = pick(AGENT_MARKS);
/** Наши же тексты на всех языках: язык могли сменить, а разговор остался. */
export const OUR_MARKS = { quest: Object.values(QUEST_MARKS), agent: Object.values(AGENT_MARKS) };
/** Ссылка принимает до 5000 знаков. */
export const TEXT_LIMIT = 4600;

export interface LessonSource { teacher: string; why: string; evidence: Evidence[]; excerpt: string; root: string }
/** Что осталось сделать по заданию: места, названные при взятии, или те, что нашла последняя проверка. */
export type Goals = Readonly<Record<string, readonly Flaw[]>>;
/** Ответы, в которых остались только места задания: о чужих агенту знать незачем, их дадут отдельно. */
export const onlyGoals = (answers: Answers, goals: Goals | undefined): Answers => (goals ? { ...answers, ...Object.fromEntries(Object.entries(goals).flatMap(([id, flaws]) => { const a = answers[id]; return a && flaws.length > 0 && a.verdict !== 'yes' && a.verdict !== 'na' ? [[id, { ...a, why: isFlawList(a.why) ? listed(flaws) : a.why, probe: { outcome: 'found' as const, was: a.verdict, places: [], ...a.probe, flaws: [...flaws] } }]] : []; })) } : answers);

export interface AttackSource { title: string; file: string; before: string; after: string }

/** Пометка чужого текста. Каждая его строка начинается с неё, поэтому выдать себя за указание он не может. */
const MARK = '> ';
export const MATERIAL = Q.material(MARK.trim());
export const cited = (text: string): string[] => text.split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/).map((l) => `${MARK}${l.replace(/\p{Cf}/gu, '')}`.trimEnd());
const sizeOf = (lines: readonly string[]): number => lines.reduce((n, l) => n + l.length + 1, 0);
/** Строки, которые уместились целиком. Первая не влезла — её начало: пусто хуже, чем обрывок. */
function within(lines: readonly string[], room: number): string[] {
  let left = room;
  const n = lines.findIndex((l) => (left -= l.length + 1) < 0);
  if (n < 0) return [...lines];
  return n === 0 && room > 40 ? [short(lines[0]!, room - 1)] : lines.slice(0, n);
}

/** Столько знаков описания и цитаты на находку: от подробного к краткому. Место называем всегда. */
const SIZES = [[300, QUOTE], [220, 80], [220, 0], [110, 0]] as const;
/** Сколько исключений нашли, если сохранены не все: число пишет сама программа в конце объяснения. */
export function countOf(a: Answer, flaws: readonly Flaw[]): number {
  const more = isFlawList(a.why) ? moreOf(a.why) : 0;
  return Math.max(flaws.length, more ? 5 + more : 0);
}
/** Критичные первыми: с них и начинать. Под «да» человека лежат находки, которые он не признал: чинить их незачем. */
const flawsOf = (a: Answer): readonly Flaw[] => (a.probe?.outcome === 'found' && a.verdict !== 'yes' && a.verdict !== 'na' ? [...a.probe.flaws].sort((x, y) => Number(y.harm) - Number(x.harm)) : []);
/** Важность словами. Модель не ответила о ней — так и говорим: важной такую находку считаем из осторожности. */
const RANKS = Q.ranks;
const rankWord = (f: Flaw): string => (rankOf(f) === 'critical' ? `${RANKS.critical}${f.recheck ? '' : Q.unchecked}` : gradeOf(f) ? RANKS[rankOf(f)] : Q.unranked);
function whatOf(f: Flaw, max: number): string {
  const story = gradeOf(f)?.story;
  return `${rankWord(f)}: ${short(`${flat(f.what).replace(/\.$/, '')}${story ? `. ${flat(story)}` : ''}`, max)}`;
}

/** Что не так, по одному ответу. Исключения — все до одного: не названное агент не исправит, а проверка его снова найдёт. */
function finding(a: Answer, [what, quote]: readonly [number, number]): string[] {
  const flaws = flawsOf(a);
  if (flaws.length === 0) return [flat(a.why), ...a.evidence.filter((e) => e.status !== 'failed').map(evidenceLine).filter(Boolean).slice(0, 3).map((w) => `  ${w}`)];
  const more = countOf(a, flaws) - flaws.length;
  return [
    ...(isFlawList(a.why) ? [] : [flat(a.why)]),
    ...flaws.map((f, i) => `${i + 1}. ${whatOf(f, what)} — ${lineOf({ kind: 'quote', status: 'verified', file: f.file, quote: f.quote, ...(f.line ? { line: f.line } : {}) }, quote)}`),
    ...(more > 0 ? [Q.lost(more)] : []),
  ];
}

/** Столько знаков причины в списке: подробности агент спросит отдельно. */
const BRIEF = 220;
/** Причина одной строкой: первая находка или начало объяснения. */
export function brief(a: Answer): string {
  const top = flawsOf(a)[0];
  const first = isFlawList(a.why) || (top && gradeOf(top)) ? top : undefined;
  return `${MARK}${first ? whatOf(first, BRIEF) : short(flat(a.why), BRIEF)}`;
}
/** Причина целиком: все находки с местами или объяснение и где искали. */
export const details = (a: Answer): string[] => finding(a, SIZES[0]).map((l) => `${MARK}${l}`);
/** Объём работы. Без находок у какой-то из проверок его не узнать: часть вместо целого обманула бы. */
export function workSize(list: readonly Answer[]): string | null {
  const flaws = list.flatMap(flawsOf);
  if (list.length === 0 || list.some((a) => flawsOf(a).length === 0)) return null;
  const total = list.reduce((n, a) => n + countOf(a, flawsOf(a)), 0);
  const harm = flaws.filter((f) => f.harm).length;
  return Q.size(total, total > flaws.length, new Set(flaws.map((f) => f.file)).size, harm);
}

/** Находки под остаток места: сначала короче описания и цитаты, и только потом пропускаем целые строки и говорим сколько. */
function findings(list: readonly Answer[], room: number): string[] {
  let lines: string[] = [];
  for (const size of SIZES) {
    lines = list.flatMap((a) => finding(a, size)).map((l) => `${MARK}${l}`);
    if (sizeOf(lines) <= room) return lines;
  }
  const some = within(lines, room - 90);
  const lost = lines.length - some.length;
  return lost === 0 ? some : [...some, `${MARK}${Q.cut(lost)}`];
}

/** `limit` — предел длины: по умолчанию такой, чтобы текст прошёл в ссылку. */
export function questText(kit: Kit, hero: string, plan: QuestPlan, answers: Answers, extra: { lesson?: LessonSource; attack?: AttackSource; /** Сколько мест этой проверки в задание не вошло. */ others?: number } = {}, limit = TEXT_LIMIT): string {
  const checks = plan.checks.map((id) => kit.get(id)!);
  const now = checks.flatMap((c) => { const a = answers[c.id]; return a && a.verdict !== 'yes' ? [a] : []; });
  const top = [`${QUEST_MARK}: ${short(flat(hero), 100)}`, Q.goal(short(flat(plan.title), 300))];
  if (now.length > 0 || extra.attack || extra.lesson) top.push(MATERIAL);
  const end = [
    `${Q.done}\n${checks.map((c) => Q.condition(said(c).title, said(c).proof)).join('\n')}`,
    ...(now.some((a) => flawsOf(a).length > 0) ? [Q.counted] : []),
    ...(extra.others ? [Q.others(extra.others)] : []),
    Q.keep,
    Q.verify,
  ];
  // Материал ужимаем под остаток: условие готовности и запреты не обрезаем. 60 — заголовки и пустые строки между частями.
  let room = limit - [...top, ...end].join('\n\n').length - 60;
  const take = (lines: string[]): string => { room -= sizeOf(lines); return lines.join('\n'); };
  const middle: string[] = [];
  if (extra.attack) {
    const { title, file, before, after } = extra.attack;
    const ask = Q.attackAsk;
    room -= ask.length + 40;
    const place = take([...cited(short(flat(title), 300)), ...cited(Q.file(short(flat(file), 300)))]);
    const half = Math.floor(room / 2);
    middle.push(`${Q.attack}\n${place}\n${take(within(cited(Q.before(before.trim())), half))}\n${take(within(cited(Q.after(after.trim())), half))}\n${ask}`);
  }
  let lesson = '';
  if (extra.lesson) {
    const l = extra.lesson;
    const paths = l.evidence.flatMap((e) => (e.file ? [`${l.root}/${placeName({ ...e, file: e.file })}`] : []));
    const ask = Q.lessonAsk;
    const name = Q.lesson(short(flat(l.teacher), 100));
    room -= ask.length + name.length + 20;
    const about = take([...cited(short(flat(l.why), 400)), ...(paths.length ? cited(Q.lessonWhere(short(flat(paths.slice(0, 4).join(', ')), 600))) : [])]);
    lesson = `${name}\n${about}\n${ask}`;
  }
  // Сначала находки: без них задание не закрыть. Отрывку образца достаётся остаток.
  if (now.length > 0) middle.unshift(`${Q.found}\n${take(findings(now, room))}`);
  if (lesson && extra.lesson?.excerpt) {
    const part = within(cited(extra.lesson.excerpt), room - 20);
    if (part.length > 0) lesson = `${lesson}\n${Q.excerpt}\n${part.join('\n')}`;
  }
  if (lesson) middle.push(lesson);
  const text = [...top, ...middle, ...end].join('\n\n');
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/** Находки в тексте задания, который собрала программа: они идут подряд, и других строк с меткой в нём нет, если это не урок и не пробитая атака. */
export const citedIn = (text: string): string => text.split('\n').filter((l) => l.startsWith(MARK)).join('\n');
/** Правленый текст с новым списком находок. Меняем только строки, которые программа вписала сама (`list`), и целиком: тронул человек хоть одну — null. `was` и `now` — тексты программы до решения и после. */
export function relisted(text: string, list: string, was: string, now: string): string | null {
  const at = `\n${text}\n`.indexOf(`\n${list}\n`);
  if (!list || at < 0) return null;
  let out = text.slice(0, at) + citedIn(now) + text.slice(at + list.length);
  // Сколько мест осталось за пределами задания, тоже могло смениться: это отдельный абзац без меток.
  const [old, next] = [was, now].map((t) => t.split('\n\n').filter((p) => !p.split('\n').some((l) => l.startsWith(MARK)))) as [string[], string[]];
  for (const p of old) if (!next.includes(p)) out = out.replace(`\n\n${p}\n`, () => '\n');
  next.forEach((p, n) => { if (n > 0 && !old.includes(p) && !out.includes(p)) out = out.replace(`${next[n - 1]!}\n`, (before) => `${before}\n${p}\n`); });
  return out;
}
const wordsOf = (f: Flaw): string => flat(f.what).replace(/\.$/, '').slice(0, 60).trimEnd();
const spotOf = (f: Flaw): string => flat(placeName(f));
/** Говорит ли текст об этом месте: словами или строкой кода. `rest` — места, которые в нём и должны быть: сказанное о них не в счёт. */
export function mentions(text: string, f: Flaw, rest: readonly Flaw[]): boolean {
  if (text.includes(wordsOf(f)) && !rest.some((x) => flat(x.what).includes(wordsOf(f)))) return true;
  const spot = spotOf(f);
  return Boolean(f.line) && !rest.some((x) => spotOf(x) === spot) && new RegExp(`(?<![\\w./-])${spot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'u').test(text);
}

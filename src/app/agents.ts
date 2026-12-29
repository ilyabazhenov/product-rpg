import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import type { AgentSeen, AgentsView, Fault, Hero, Quest } from '../contract/state.ts';
import type { Cause } from '../core/cause.ts';
import { acceptedFor, isArguable, isPending, objectionTo } from '../core/accepted.ts';
import { kitFor, kitOf, said } from '../core/checks.ts';
import { gradeOf } from '../core/grade.ts';
import type { Pick as Spot } from '../core/focus.ts';
import { forOwner, forRelease, forWord } from '../core/held.ts';
import { ceiling, heroLevel, type HeroLevel } from '../core/levels.ts';
import { AGENT_FAULTS, AGENT_MARK, AGENT_RUNS, agentMay, brief, cited, details, flat, grows, MATERIAL, needs, onlyGoals, type Goals, workSize } from '../core/quest.ts';
import { STAGE_NAMES, STAT_NAMES, statNamed } from '../core/names.ts';
import { isWound } from '../core/rank.ts';
import { ship } from '../core/ship.ts';
import type { Answer, Answers, Check, Verdict } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { clientName, session } from '../mcp/protocol.ts';
import { lang, pick as speak } from '../lang/index.ts';
import { kindNamed, type Args } from '../mcp/tools.ts';
import { realPath } from '../platform/files.ts';
import { serveLines, type Line } from '../platform/socket.ts';
import { until } from '../platform/until.ts';
import { sameIn } from '../sources/repo.ts';
import { keyOf, objectTo } from './accept.ts';
import { inFlaw, worded } from './apply.ts';
import { busy, folders, message, type Ctx } from './context.ts';
import { placeOf } from './queue.ts';
import { BY_BUILD, byNumber, closedTo, mayWork, submit } from './submit.ts';
import { samePlace } from '../core/refute.ts';
import { goalsOf, openTasks, takeFor, type OpenTask } from './tasks.ts';
import { agents as en } from './words/agents.en.ts';
import { agents as ru } from './words/agents.ru.ts';

/** Подключений разом: каждый чат держит своё. Следующему честно отвечаем, что мест нет, а совсем лишних не слушаем. */
const LINKS = 32;
const LINKS_MAX = 64;
const LINE_MAX = 1_000_000;
/** Знаков в одном ответе: длинный клиенты обрезают или прячут в файл. */
const PAGE = 28_000;
/** Рабочие копии появляются посреди чата: список помним недолго. */
const COPIES_MS = 10_000;
/** Первая строка подключения: кто запустил `productrpg-mcp` и где. */
const HELLO = 'notifications/productrpg/hello';

/** Сколько показываем в окне, что агент взял или сдал, если дальше он только читает. */
const DEED_MS = 3_600_000;

/** Все слова для агента — отсюда. */
const W = speak({ ru, en });
const NAMES: Record<string, string> = { 'claude-code': 'Claude Code', 'codex-mcp-client': 'Codex', 'claude-ai': 'Claude Desktop' };

export interface Agents {
  view(): AgentsView;
  /** Открыть или закрыть доступ, как сказано в настройках. Не вышло — причина в `view`. */
  sync(): Promise<void>;
  close(): Promise<void>;
}

export const socketPath = (dataDir: string): string => join(dataDir, 'agents', 'mcp.sock');

/** Длинный ответ — страницами: куски целые, посреди задания не рвём. */
function paged(head: string, items: readonly string[], page: number): string {
  const pages: string[][] = [[]];
  let size = 0;
  for (const it of items.map((x) => x.slice(0, PAGE))) {
    if (size > 0 && size + it.length > PAGE) { pages.push([]); size = 0; }
    pages.at(-1)!.push(it);
    size += it.length + 2;
  }
  if (page > pages.length) throw new Error(W.page.past(pages.length));
  const more = pages.length > 1 ? W.page.foot(page, pages.length) : '';
  return [head, ...pages[page - 1]!, more].filter(Boolean).join('\n\n');
}

/** Ответы из формы владельца агенту не отдаём совсем: даже «нет» выдаёт, сколько у продукта пользователей. */
const shown = (h: Hero): { c: Check; a: Answer }[] => kitFor(h).checks.flatMap((c) => { const a = h.answers[c.id]; return a && c.by !== 'owner' && a.judge.by !== 'owner' ? [{ c, a }] : []; });
/** Уровень тоже считаем без них, будто эти проверки продукту не подходят: по точному числу и остальным ответам их можно вычислить. */
const levelOf = (h: Hero): HeroLevel => heroLevel(kitFor(h), openTo(h));
function openTo(h: Hero): Answers {
  const open = new Map(shown(h).map(({ a }) => [a.id, a]));
  const hidden = (c: Check): Answer => ({ id: c.id, verdict: 'na', why: '', evidence: [], judge: { by: 'owner' }, at: '', checkVersion: c.version });
  return Object.fromEntries(kitFor(h).checks.flatMap((c) => { const a = open.get(c.id) ?? (c.by === 'owner' || h.answers[c.id] ? hidden(c) : null); return a ? [[c.id, a]] : []; }));
}
/** Почему уровень не поднимется до ста: потолок считаем по тем же ответам, что и уровень для агента. */
function waitText(h: Hero): string[] {
  const waiting = forRelease(kitFor(h), h);
  const top = ceiling(kitFor(h), openTo(h), waiting);
  return top === null ? [] : [W.hero.waiting(waiting.join(', '), top)];
}
/** Что закроет только человек. */
function ownerText(h: Hero): string[] {
  const named = (ids: readonly string[]): string => ids.map((id) => W.check(id, said(kitFor(h).get(id)!).title)).join(', ');
  const [chats, word] = [forOwner(kitFor(h), h), forWord(kitFor(h), h)];
  return [...(chats.length > 0 ? [W.hero.byOwner(named(chats))] : []), ...(word.length > 0 ? [W.hero.byWord(named(word))] : [])];
}

function levelLine(h: Hero): string {
  const l = levelOf(h);
  const word = gradeOf(l);
  return word === null ? `${W.hero.unstudied}${offText(h)}` : `${W.hero.level(word, STAGE_NAMES[h.stage], { level: l.level, checked: l.checked, unknown: l.unknown, wounds: l.wounds.length })}${offText(h)}`;
}
/** Что человек выключил: без этого агент принял бы уровень за оценку всего продукта. */
function offText(h: Hero): string {
  const off = kitFor({ ...h, off: [] }).stats.filter((s) => h.off.includes(s));
  return off.length > 0 ? W.hero.off(off.map((s) => STAT_NAMES[s]).join(', ')) : '';
}

/** Ответы, которые сдвинули уровень с начала последней оценки. Смену «нет» на «неизвестно» путь не хранит, поэтому конец берём из нынешних ответов. Уровней здесь нет, и всё, чего касалась форма владельца, пропускаем: по ним её ответы можно вычислить. */
function changesText(h: Hero, checks: ReadonlySet<string>): string[] {
  const last = h.runs.findLast((r) => r.reason === 'assess' && r.stats.length > 0);
  if (!last) return [];
  const moved = new Map<string, { from: Verdict; to: Verdict; cause: Cause }>();
  const own = new Set<string>();
  for (const x of h.path.filter((s) => s.run === last.id || Date.parse(s.at) >= Date.parse(last.at)).flatMap((s) => s.items)) {
    if (x.cause === 'form') own.add(x.check);
    moved.set(x.check, { from: moved.get(x.check)?.from ?? x.from, to: x.to, cause: x.cause });
  }
  const lines = [...moved].flatMap(([id, x]) => {
    const now = h.answers[id]?.verdict;
    return now && checks.has(id) && !own.has(id) && x.from !== now ? [`- ${id}: ${W.verdicts[x.from]} → ${W.verdicts[now]}, ${W.causes[x.to === now ? x.cause : 'unsure']}`] : [];
  });
  return lines.length > 0 ? [W.hero.moved(last.at.slice(0, 10), lines.join('\n'))] : [];
}

function heroText(h: Hero, args: Args): string {
  const l = levelOf(h);
  // «Польза» держится на форме владельца.
  const stats = kitFor(h).stats.filter((s) => s !== 'use');
  const stat = args.stat === undefined ? undefined : statNamed(String(args.stat));
  if (args.stat !== undefined && !stats.some((s) => s === stat)) throw new Error(W.hero.noStat(h.name, stat ? STAT_NAMES[stat] : String(args.stat), stats.map((s) => STAT_NAMES[s]).join(', ')));
  const mine = shown(h).filter(({ c }) => stat === undefined || c.stat === stat);
  const list = mine.filter(({ a }) => args.all === true || (a.verdict !== 'yes' && a.verdict !== 'na'));
  const full = stat !== undefined;
  const waiting = new Set(forRelease(kitFor(h), h));
  const head = [
    `${AGENT_MARK}. ${h.name}: ${levelLine(h)}.${h.assessedAt ? W.hero.assessed(h.assessedAt.slice(0, 10)) : ''}`,
    ...(!l.studied ? [] : [W.hero.stats(stats.map((s) => `${STAT_NAMES[s]} ${l.stats[s].na ? W.hero.na : l.stats[s].thin ? W.hero.thin : l.stats[s].level ?? W.hero.fresh}`).join(', '))]),
    ...(!l.studied ? [] : waitText(h)),
    ...(!l.studied && list.length === 0 ? [] : [list.length === 0 ? W.hero.clean : `${W.hero.listed(args.all === true, full)} ${MATERIAL}`]),
  ].join('\n');
  const items = list.map(({ c, a }) => [
    `${c.id}. ${said(c).title}: ${waiting.has(c.id) ? W.hero.waits : W.verdicts[a.verdict]}${isWound(c, a) ? W.hero.wound : ''}${a.uncommitted ? W.hero.uncommitted : ''}`,
    // Отдельно «Пользу» не спросить: её уровень скрыт.
    ...(full || c.stat === 'use' ? details(a) : [brief(a), workSize([a]) ?? '']).filter(Boolean),
  ].join('\n'));
  return paged(head, [...changesText(h, new Set(mine.map(({ c }) => c.id))), ...items], Number(args.page ?? 1));
}

/** Править дальше или выпускать. Форму владельца не учитываем: по числу обязательных без ответа её можно вычислить. */
function shipText(h: Hero): string {
  const s = ship(kitFor(h), { ...h, answers: openTo(h) });
  if (!s || s.say === 'fix' || s.say === 'recheck') return '';
  if (s.say === 'ship') return ` ${W.ship.now}`;
  return ` ${W.ship.early(s.checks.map((c) => W.check(c.id, said(c).title)).join(', '))}`;
}

/** Почему задание есть и сколько в нём работы: по строке на проверку. */
function reasons(h: Hero, { plan: { key, checks, why }, places }: OpenTask): string[] {
  const answers = onlyGoals(h.answers, places);
  const open = key.startsWith('К6') ? [] : checks.flatMap((id) => { const a = answers[id]; return a && a.judge.by !== 'owner' && (a.verdict === 'no' || a.verdict === 'almost') ? [a] : []; });
  return open.length === 0 ? cited(why) : [...open.map(brief), workSize(open) ?? ''].filter(Boolean);
}

/** `may` — агентам разрешено сдавать работу. */
function tasksText(h: Hero, page: number, may: boolean, full = false): string {
  const list = openTasks(h);
  const apart = `${shipText(h)}${[...ownerText(h), ...waitText(h)].map((t) => ` ${t}`).join('')}`;
  if (list.length === 0) return `${AGENT_MARK}. ${h.name}: ${W.tasks.none}${apart} ${levelOf(h).studied ? W.tasks.allDone : W.tasks.unstudied}`;
  const order = `${list.every((t) => t.aside) ? W.tasks.calm : W.tasks.order}${list.some((t) => t.aside) ? W.tasks.asides : ''}`;
  const by = (t: OpenTask): string => (t.aside ? W.tasks.aside : '');
  const work = (q: Quest | null): string => (q ? W.tasks.inWork(may ? q.id : null) : '');
  if (full) return paged(`${AGENT_MARK}. ${h.name}: ${order} ${may ? W.tasks.take : W.tasks.byHand} ${MATERIAL}${apart}`, list.map((t, i) => { const { plan: q, quest, text } = t; return `${i + 1}${q.key.startsWith('К6') ? '' : W.shelves[q.shelf ?? 'rest']}${by(t)}${W.tasks.key(q.key)}${work(quest)}\n${text}`; }), page);
  return paged(`${AGENT_MARK}. ${h.name}: ${order} ${W.tasks.brief} ${MATERIAL}${apart}`, list.map((t, i) => {
    const { plan: q, quest } = t;
    const gains = q.gains.filter((g) => g.stat !== 'use').filter(grows).map((g) => W.tasks.gain(STAT_NAMES[g.stat], g.from, g.to));
    return [`${i + 1}. ${flat(q.title)}${W.tasks.key(q.key)}${quest?.attackId || q.key.startsWith('К6') ? '' : W.shelves[q.shelf ?? 'rest']}${q.wound ? W.tasks.wound : ''}${by(t)}${work(quest)}`, ...reasons(h, t), ...(gains.length ? [W.tasks.gains(gains.join(', '))] : [])].join('\n');
  }), page);
}

/** Сколько ждём итог по просьбе агента: свой предел у клиентов бывает и минута. */
const WAIT_MS = 45_000;

function taskAt(h: Hero, key: string): OpenTask {
  const list = openTasks(h);
  const task = list.find((t) => t.plan.key === key.trim());
  const no = task ? null : closedTo(h, { plan: { checks: [key.trim()] } });
  if (no) throw new Error(no);
  if (!task) throw new Error(W.tasks.noKey(h.name, list.map((t) => t.plan.key).join(', ')));
  return task;
}

/** В причине бывают слова модели и куски кода: своей строкой, с пометкой. */
const because = (s: string | undefined): string => (s ? `\n${cited(flat(s)).join('\n')}\n` : ' ');
const faultText = (f: string | undefined): string => (f === undefined ? '' : W.state.fault(W.faults[f as Fault] ?? W.faults.other));
/** Задание по местам, которых в прежнем не было. Ключ связки мог смениться: часть её проверок уже закрыта. За попутным не зовём. */
const nextOf = (h: Hero, q: Quest): string => { const key = openTasks(h).find((t) => !t.aside && !t.quest && t.plan.checks.some((x) => q.plan.checks.includes(x)))?.plan.key; return key ? W.state.apart(key) : ''; };
/** Что со взятым заданием. Кто сдаёт дальше, решаем в одном месте: совет не должен расходиться с отказом `submit_task`. */
function stateText(c: Ctx, h: Hero, q: Quest): string {
  const next = closedTo(h, q) !== null ? `${closedTo(h, q)}.` : needs(kitOf(h.type), q).tests ? W.state.tests
    : q.stopped ? W.state.stopped
      : (q.agent?.faults ?? 0) >= AGENT_FAULTS ? W.state.faults(AGENT_FAULTS)
      : !agentMay(q) ? W.state.spent(AGENT_RUNS) : null;
  switch (q.state) {
    case 'checking': { const n = placeOf(c, q); if (n > 0) return W.state.queued(n);
      const at = busy(c, h.id)?.view.check?.at; return W.state.checking(at ? W.phases[at] : null); }
    case 'done': if (q.others) return `${W.state.accepted(q.others)}${because(q.reason)}${nextOf(h, q)}${W.state.now(h.name, levelLine(h))}`;
      return `${W.state.done(q.byUser === true)}${because(q.byUser ? undefined : q.reason)}${W.state.now(h.name, levelLine(h))}`;
    case 'failed': return `${W.state.failed}${because(q.reason)}${next ?? W.state.again(AGENT_RUNS - (q.agent?.runs ?? 0))}`;
    default: return `${q.fault ? faultText(q.fault) : q.reason && !q.stopped ? W.state.unfinished : ''}${next ?? W.state.submit}`;
  }
}

/** Столько знаков из находки хватает, чтобы узнать её: полностью она в тексте задания. */
const HINT = 160;
/** Находки с ключами для `dispute_finding` и решения человека. Причин возражений здесь нет: их видит только он. Ключ считаем по сохранённой цитате, а показываем вычищенное. У задания на часть мест — только они. */
function findingsText(h: Hero, checks: readonly string[], clean: (s: string) => string, places?: Goals): string {
  const lines = checks.flatMap((id) => {
    const a = h.answers[id];
    if (!isArguable(a) || kitFor(h).get(id)?.by === 'owner') return [];
    const flaws = a.probe?.flaws ?? [];
    const line = (key: string, about: string, o = objectionTo(h, a, null)): string => `- ${key}: ${about}${!o ? '' : isPending(o) ? W.findings.pending : W.findings.refused}`;
    const taken = acceptedFor(a, h.accepted).length;
    return [
      ...(flaws.length === 0 ? [line(id, W.findings.whole)] : flaws.filter((f) => !places?.[id]?.length || places[id].some((p) => samePlace(p, inFlaw(f, clean)))).map((f) => line(keyOf(id, f, flaws), W.findings.place(flat(clean(f.what)).slice(0, HINT), `${clean(f.file)}${f.line ? `:${f.line}` : ''}`), objectionTo(h, a, f)))),
      ...(taken > 0 ? [`- ${id}: ${W.findings.taken(taken)}`] : []),
    ];
  });
  return lines.length === 0 ? '' : `\n\n${W.findings.keys}\n${lines.join('\n')}`;
}

function taskText(c: Ctx, h: Hero, key: string, findings: (checks: readonly string[], places?: Goals) => string): string {
  const may = c.settings.agentsSubmit;
  const known = may ? byNumber(h, key.trim()) : undefined;
  const task = known ? openTasks(h).find((t) => t.quest === known) : taskAt(h, key);
  const quest = known ?? task?.quest ?? null;
  // Правленый человеком текст агенту не показываем: только то, что задание уже делают.
  const text = task?.text ?? '';
  if (!may) return `${text}\n\n${quest ? '' : W.task.begin}${W.tasks.byHand}`;
  if (!quest) return `${text}${findings(task!.plan.checks, task!.places)}\n\n${W.task.take}`;
  const state = `${AGENT_MARK}. ${W.task.number(flat(quest.plan.title), quest.id)} ${stateText(c, h, quest)}`;
  // Пока проверяют и когда засчитали, прежний текст только собьёт.
  const all = quest.state === 'checking' || quest.state === 'done' || !text ? state : `${state}\n\n${text}${quest.attackId ? '' : findings(quest.plan.checks, goalsOf(h, quest))}`;
  return all.includes('\n> ') && !all.includes(MATERIAL) ? `${all}\n\n${MATERIAL}` : all;
}

/** Кто виден подключению: герои его папки и все доступные. */
interface Seen { mine: Hero[]; list: Hero[] }
/** Путь целиком: `/a/b` внутри `/a/b-old` — другая папка. */
const wholePath = (p: string): RegExp => new RegExp(`${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'gu');

export function createAgents(c: Ctx, version: string): Agents {
  let server: { close(): Promise<void> } | null = null;
  let problem: string | null = null;
  let last: AgentSeen | null = null;
  let links = 0;
  let closed = false;
  const copies = new Map<string, { at: number; list: Promise<string[]> }>();

  const copiesOf = (path: string): Promise<string[]> => {
    const known = copies.get(path);
    if (known && Date.now() - known.at < COPIES_MS) return known.list;
    const list = sameIn(c.git, path).then((l) => l.map((w) => w.path), () => []);
    copies.set(path, { at: Date.now(), list });
    return list;
  };
  /** Герои, в чьей папке работает агент: самое длинное совпадение. Рабочая копия одного продукта бывает и внутри папки другого. Несколько — когда папка у них общая. */
  async function heroesAt(cwd: string | null): Promise<Hero[]> {
    const here = cwd && isAbsolute(cwd) ? await realPath(cwd) : null;
    if (!here) return [];
    const all = await Promise.all([...c.heroes.values()].flatMap((h) => folders(h).map(async (f) => {
      const dirs = await Promise.all([f.path, ...(await copiesOf(f.path))].map(realPath));
      return dirs.flatMap((d) => (d && (here === d || here.startsWith(d.endsWith(sep) ? d : d + sep)) ? [{ h, length: d.length }] : []));
    })));
    const near = all.flat();
    const longest = Math.max(...near.map((x) => x.length));
    return [...new Set(near.filter((x) => x.length === longest).map((x) => x.h))];
  }

  /** Кто обратился последним. Взял или сдал задание — помним это, пока он только спрашивает про итог. */
  function met(who: string, did?: AgentSeen['did']): void {
    const now = Date.now();
    if (!did && last?.did && last.who === who && now - Date.parse(last.at) < DEED_MS) return;
    last = { who, at: new Date(now).toISOString(), ...(did ? { did } : {}) };
    c.changed();
  }
  /** Дождаться конца проверки, но не дольше срока и не дольше самого подключения. */
  async function settled(h: Hero, q: Quest, signal: AbortSignal): Promise<void> {
    const late = AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]);
    while (q.state === 'checking' && !late.aborted) {
      // Наша ещё ждёт — сначала закончится чужая.
      const job = [...c.jobs.values()].find((j) => j.view.quest === q.id) ?? [...c.jobs.values()].find((j) => j.queued) ?? busy(c, h.id);
      if (!job) return;
      await until(job.over, late).catch(() => undefined);
    }
  }

  /** Что видно этому подключению и какой герой имеется в виду. */
  async function access(cwd: string | null): Promise<Seen> {
    const mine = await heroesAt(cwd);
    return { mine, list: c.settings.agentsAll ? [...c.heroes.values()] : mine };
  }
  function pick({ mine, list }: Seen, asked: string | undefined): Hero {
    if (list.length === 0) throw new Error(c.settings.agentsAll ? W.who.empty : W.who.nobody);
    if (asked === undefined) {
      const some = mine.length > 0 ? mine : list;
      const one = some.length === 1 ? some[0] : undefined;
      if (!one) throw new Error(W.who.name(some.map((h) => h.name).join(', ')));
      return one;
    }
    const name = asked.trim().toLowerCase();
    const found = list.filter((h) => h.id === asked.trim() || h.name.toLowerCase() === name);
    if (found.length > 1) throw new Error(W.who.twins(found.map((h) => h.id).join(', ')));
    // Слова агента не повторяем: замена путей в ответе показала бы, какие папки стали героями.
    if (!found[0]) throw new Error(W.who.unknown(list.map((h) => h.name).join(', ')));
    return found[0];
  }

  async function run(tool: string, args: Args, seen: Seen, { who, cwd, signal, clean }: { who: string; cwd: string | null; signal: AbortSignal; clean: (text: string) => string }): Promise<string> {
    if (tool === 'list_heroes') {
      const { mine, list } = seen;
      if (list.length === 0) throw new Error(c.settings.agentsAll ? W.who.empty : W.who.nobody);
      return [W.who.heroes, ...list.map((h) => `${W.who.line(h.name, h.id, levelLine(h))}${mine.includes(h) ? W.who.here : ''}`)].join('\n');
    }
    const h = pick(seen, args.hero as string | undefined);
    // Чистим до обрезки: разрезанный ключ или путь потом уже не узнать.
    const places = (list: Quest['places']): Quest['places'] => list && Object.fromEntries(Object.entries(list).map(([id, l]) => [id, l.map((f) => inFlaw(f, clean))]));
    // Выбор сверяется с ответами по словам: чистим оба одинаково, иначе место из него потеряется.
    const picks = (list: readonly Spot[]): Spot[] => list.map((p) => ({ ...p, flaw: p.flaw && inFlaw(p.flaw, clean) }));
    const tidy = (): Hero => ({ ...h, ...(h.focus ? { focus: { ...h.focus, picks: picks(h.focus.picks), ...(h.focus.passed ? { passed: picks(h.focus.passed) } : {}) } } : {}), ...(h.accepted ? { accepted: h.accepted.map((x) => ({ ...x, flaw: inFlaw(x.flaw, clean) })) } : {}), ...(h.objections ? { objections: h.objections.map((x) => ({ ...x, flaw: x.flaw && inFlaw(x.flaw, clean) })) } : {}), tasks: h.tasks.map((q) => ({ ...q, ...(q.places ? { places: places(q.places)! } : {}), ...(q.left ? { left: places(q.left)! } : {}) })), answers: Object.fromEntries(Object.entries(h.answers).map(([id, a]) => [id, worded(a, clean)])), trials: h.trials.map((t) => ({ ...t, attacks: t.attacks.map((x) => ({ ...x, title: clean(x.title), file: clean(x.file), before: clean(x.before), after: clean(x.after) })) })) });
    const findings = (checks: readonly string[], of?: Goals): string => findingsText(h, checks, clean, of);
    if (tool === 'get_hero') return heroText(tidy(), args);
    if (tool === 'list_tasks') return tasksText(tidy(), Number(args.page ?? 1), c.settings.agentsSubmit, args.full === true);
    const task = String(args.task);
    if (tool === 'get_task') {
      const q = args.wait === true && c.settings.agentsSubmit ? byNumber(h, task.trim()) ?? openTasks(h).find((t) => t.plan.key === task.trim())?.quest : null;
      if (q?.state === 'checking') await settled(h, q, signal);
      // Засчитанного в списке заданий уже нет: о нём говорим по номеру.
      return taskText(c, tidy(), q?.id ?? task, findings);
    }
    if (tool === 'take_task') {
      mayWork(c);
      const t = taskAt(h, task);
      const q = await takeFor(c, h, t, who, signal);
      if (!t.quest) met(who, { what: 'take', title: q.plan.title, hero: h.name });
      return taskText(c, tidy(), q.id, findings);
    }
    if (tool === 'dispute_finding') {
      mayWork(c);
      const o = objectTo(h, { key: String(args.finding), kind: kindNamed(String(args.kind))!, why: String(args.why), who });
      await c.save(h);
      met(who, { what: 'object', title: said(kitFor(h).get(o.check)!).title, hero: h.name });
      return `${AGENT_MARK}. ${W.objected(o.check)}`;
    }
    if (tool === 'submit_task') {
      const q = await submit(c, h, { id: task.trim(), place: args.place as string | undefined, here: cwd && isAbsolute(cwd) ? await realPath(cwd) : null, who, signal });
      met(who, { what: 'submit', title: q.plan.title, hero: h.name });
      return `${AGENT_MARK}. ${W.submitted(q.id)}${placeOf(c, q) > 0 ? W.place(placeOf(c, q)) : ''}${q.plan.checks.some((x) => BY_BUILD.includes(x)) ? W.byBuild : W.byCode}`;
    }
    throw new Error(W.noTool);
  }

  /** Секреты и пути скрываем в одном месте: мимо него ни один ответ не проходит. Пути бывают в командах и выводе, которыми доказан ответ. */
  function cleaner(list: readonly Hero[]): (text: string) => string {
    const dirs = [...c.heroes.values()].flatMap((h) => folders(h).map((f) => ({ path: f.path, name: list.includes(h) ? W.folder.own(h.name) : W.folder.other }))).sort((a, b) => b.path.length - a.path.length);
    const all = [...dirs, { path: homedir(), name: '~' }].filter((d) => d.path.length > 1).map((d) => ({ path: wholePath(d.path), name: d.name }));
    return (text) => hideSecrets(all.reduce((t, d) => t.replace(d.path, () => d.name), text));
  }

  function open(line: Line): { take(text: string): void; close(): void } | null {
    if (closed || links >= LINKS_MAX) return null;
    links += 1;
    const crowded = links > LINKS;
    let first = true;
    let cwd: string | null = null;
    let who = W.who.stranger;
    const named = (name: string): void => { who = NAMES[name] ?? name; };
    const s = session({
      version, lang: lang(), met: named,
      async call(tool, args, signal) {
        if (crowded) { setTimeout(() => line.end(), 50); throw new Error(W.crowded(LINKS)); }
        met(who);
        const seen = await access(cwd);
        const clean = cleaner(seen.list);
        try { return clean(await run(tool, args, seen, { who, cwd, signal, clean })); } catch (e) { throw new Error(clean(message(e))); }
      },
    });
    return {
      take(text) {
        // Папку принимаем только первой строкой, от самой `productrpg-mcp`: дальше идут слова агента.
        const hello = first && text.includes(HELLO) ? hi(text) : null;
        first = false;
        if (hello) { cwd = hello.cwd; const name = clientName(hello.client); if (name) named(name); return; }
        void s.take(text).then((r) => { if (r) line.send(JSON.stringify(r)); }).catch((e: unknown) => console.error(message(e)));
      },
      close() { links -= 1; s.close(); },
    };
  }

  /** Включения и выключения идут друг за другом: последнее слово за настройками. */
  let queue: Promise<void> = Promise.resolve();
  async function settle(): Promise<void> {
    const want = c.settings.agents && !closed;
    if (want === (server !== null)) { if (!want) problem = null; return; }
    if (!want) { const s = server; server = null; problem = null; await s!.close(); return; }
    try {
      server = await serveLines(socketPath(c.dataDir), {
        open, max: LINE_MAX,
        failed(e) { problem = message(e); const s = server; server = null; void s?.close(); c.changed(); },
      });
      problem = null;
    } catch (e) { problem = reason(e); }
  }
  const sync = (): Promise<void> => (queue = queue.then(settle).catch((e: unknown) => { console.error(message(e)); }).finally(() => c.changed()));

  return {
    sync, view: () => ({ on: server !== null, problem, last }),
    close() { closed = true; return sync(); },
  };
}

function hi(text: string): { cwd: string | null; client: unknown } | null {
  try {
    const m = JSON.parse(text) as { method?: unknown; params?: { cwd?: unknown; client?: unknown } };
    if (m.method !== HELLO) return null;
    return { cwd: typeof m.params?.cwd === 'string' && m.params.cwd.length <= 4096 ? m.params.cwd : null, client: m.params?.client };
  } catch { return null; }
}

function reason(e: unknown): string {
  const code = (e as NodeJS.ErrnoException).code;
  return code === 'EACCES' || code === 'EPERM' ? W.shut.denied : code === 'ENOSPC' ? W.shut.full : code === 'EROFS' ? W.shut.readOnly : message(e);
}

import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import type { AgentSeen, AgentsView, CheckPhase, Hero, Quest } from '../contract/state.ts';
import { kitFor, kitOf } from '../core/checks.ts';
import { heroLevel, type HeroLevel } from '../core/levels.ts';
import { AGENT_MARK, AGENT_RUNS, agentMay, evidenceLine, needs } from '../core/quest.ts';
import { isPaper, STAGE_NAMES } from '../core/names.ts';
import type { Answer, Check, Verdict } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { clientName, session } from '../mcp/protocol.ts';
import type { Args } from '../mcp/tools.ts';
import { realPath } from '../platform/files.ts';
import { serveLines, type Line } from '../platform/socket.ts';
import { until } from '../platform/until.ts';
import { sameIn } from '../sources/repo.ts';
import { busy, folders, message, type Ctx } from './context.ts';
import { byNumber, mayWork, submit } from './submit.ts';
import { openTasks, takeFor, type OpenTask } from './tasks.ts';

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

const WORDS: Record<Verdict, string> = { yes: 'да', almost: 'почти', no: 'нет', unknown: 'неизвестно', na: 'не подходит' };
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
  if (page > pages.length) throw new Error(`Страниц всего ${pages.length}`);
  const more = pages.length > 1 ? `Страница ${page} из ${pages.length}.${page < pages.length ? ` Дальше: page = ${page + 1}` : ''}` : '';
  return [head, ...pages[page - 1]!, more].filter(Boolean).join('\n\n');
}

/** Ответы из формы владельца агенту не отдаём совсем: даже «нет» выдаёт, сколько у продукта пользователей. */
const shown = (h: Hero): { c: Check; a: Answer }[] => kitFor(h).checks.flatMap((c) => { const a = h.answers[c.id]; return a && c.by !== 'owner' && a.judge.by !== 'owner' ? [{ c, a }] : []; });
/** Уровень тоже считаем без них, будто эти проверки продукту не подходят: по точному числу и остальным ответам их можно вычислить. */
function levelOf(h: Hero): HeroLevel {
  const open = new Map(shown(h).map(({ a }) => [a.id, a]));
  const hidden = (c: Check): Answer => ({ id: c.id, verdict: 'na', why: '', evidence: [], judge: { by: 'owner' }, at: '', checkVersion: c.version });
  return heroLevel(kitFor(h), Object.fromEntries(kitFor(h).checks.flatMap((c) => { const a = open.get(c.id) ?? (c.by === 'owner' || h.answers[c.id] ? hidden(c) : null); return a ? [[c.id, a]] : []; })));
}

function levelLine(h: Hero): string {
  const l = levelOf(h);
  return l.level === null ? 'ещё не изучен' : `уровень ${l.level} из 100 ${STAGE_NAMES[h.stage].toLowerCase()}, проверок без ответа: ${l.unknown}, ранений: ${l.wounds.length}. Проверки, на которые отвечает сам владелец, сюда не входят, поэтому в ProductRPG уровень может быть другим`;
}

function heroText(h: Hero, args: Args): string {
  const l = levelOf(h);
  const { names, stats: all } = kitFor(h);
  // «Польза» держится на форме владельца. У слайдов и документов формы нет, и скрывать нечего.
  const stats = all.filter((s) => s !== 'use' || isPaper(h.type));
  if (args.stat !== undefined && !stats.some((s) => names[s] === args.stat)) throw new Error(`У «${h.name}» нет характеристики «${args.stat}». Есть: ${stats.map((s) => names[s]).join(', ')}`);
  const list = shown(h).filter(({ c, a }) => (args.stat === undefined || names[c.stat] === args.stat) && (args.all === true || (a.verdict !== 'yes' && a.verdict !== 'na')));
  const head = [
    `${AGENT_MARK}. ${h.name}: ${levelLine(h)}.${h.assessedAt ? ` Последняя оценка ${h.assessedAt.slice(0, 10)}.` : ''}`,
    ...(l.level === null ? [] : [`Характеристики, из 10: ${stats.map((s) => `${names[s]} ${l.stats[s].na ? 'не подходит' : l.stats[s].level ?? 'не оценена'}`).join(', ')}.`]),
    ...(l.level === null ? [] : [list.length === 0 ? 'Незасчитанных ответов нет.' : args.all === true ? 'Ответы проверок:' : 'Незасчитанные проверки:']),
  ].join('\n');
  return paged(head, list.map(({ c, a }) => [
    `${c.id}. ${c.title}: ${WORDS[a.verdict]}${a.verdict === 'no' && c.wound ? ', ранение' : ''}${a.uncommitted ? ' (по незакоммиченной работе)' : ''}`,
    `  ${a.why}`,
    ...a.evidence.filter((e) => e.status !== 'failed').map(evidenceLine).filter(Boolean).slice(0, 3).map((x) => `  ${x}`),
  ].join('\n')), Number(args.page ?? 1));
}

/** `may` — агентам разрешено сдавать работу. */
function tasksText(h: Hero, page: number, may: boolean): string {
  const list = openTasks(h);
  if (list.length === 0) return `${AGENT_MARK}. ${h.name}: заданий нет. ${levelOf(h).level === null ? 'Героя ещё не изучили: оценку запускает человек в ProductRPG' : 'Всё, что можно исправить кодом, засчитано'}.`;
  return paged(`${AGENT_MARK}. ${h.name}: задания по порядку, первое важнее. Полный текст даёт get_task.`, list.map(({ plan: q, quest }, i) => {
    const gains = q.gains.filter((g) => (g.stat !== 'use' || isPaper(h.type)) && g.to > g.from).map((g) => `${kitFor(h).names[g.stat]} с ${g.from} до ${g.to}`);
    return [`${i + 1}. ${q.title}. Ключ: ${q.key}${q.wound ? '. Ранение' : ''}${quest ? `. Уже в работе${may ? `, номер ${quest.id}` : ''}` : ''}`, `  ${q.why}`, ...(gains.length ? [`  Вырастет: ${gains.join(', ')}`] : [])].join('\n');
  }), page);
}

const PHASES: Record<CheckPhase, string> = { look: 'смотрит, что изменилось', read: 'читает код', count: 'считает ответ по файлам', test: 'запускает тесты', hunt: 'ищет исключения', second: 'сверяет со вторым мнением' };
/** Сколько ждём итог по просьбе агента: свой предел у клиентов бывает и минута. */
const WAIT_MS = 45_000;
const BY_HAND = 'Засчитывает работу ProductRPG: когда закончите, человек нажмёт там «Проверить работу».';

function taskAt(h: Hero, key: string): OpenTask {
  const list = openTasks(h);
  const task = list.find((t) => t.plan.key === key.trim());
  if (!task) throw new Error(`Задания с таким ключом у «${h.name}» нет. ${list.length ? `Ключи: ${list.map((t) => t.plan.key).join(', ')}` : 'Список пуст'}`);
  return task;
}

const dot = (s: string): string => (s === '' || /[.!?…]$/.test(s) ? s : `${s}.`);
/** Что со взятым заданием. Кто сдаёт дальше, решаем в одном месте: совет не должен расходиться с отказом `submit_task`. */
function stateText(c: Ctx, h: Hero, q: Quest): string {
  const human = 'попросите человека нажать «Проверить работу» в ProductRPG';
  const next = needs(kitOf(h.type), q).tests ? `Для проверки надо запускать тесты, поэтому, когда закончите, ${human}.`
    : q.stopped ? `Человек остановил проверку, и снова запустить её может только он: ${human}.`
      : !agentMay(q) ? `Агенты уже сдавали это задание ${AGENT_RUNS} раз, больше нельзя: ${human}.` : null;
  switch (q.state) {
    case 'checking': { const at = busy(c, h.id)?.view.check?.at; return `Работу проверяют${at ? `: проверка сейчас ${PHASES[at]}` : ''}. Итог ещё не готов, спросите снова с wait.`; }
    case 'done': return `Засчитано${q.byUser ? ' человеком' : ''}.${q.reason && !q.byUser ? ` ${dot(q.reason)}` : ''} Сейчас у «${h.name}» ${levelLine(h)}.`;
    case 'failed': return `Пока не засчитано. ${dot(q.reason ?? '')} ${next ?? `Исправьте и сдайте снова: submit_task. Агентам осталось попыток: ${AGENT_RUNS - (q.agent?.runs ?? 0)}.`}`;
    // Причину сбоя пишет и сам сервис, а в его словах бывает адрес подключения: она остаётся в окне.
    default: return `${q.reason && !q.stopped ? 'Прошлая проверка не дошла до конца, причину видит человек в ProductRPG. ' : ''}${next ?? 'Когда закончите, сдайте работу: submit_task.'}`;
  }
}

function taskText(c: Ctx, h: Hero, key: string): string {
  const may = c.settings.agentsSubmit;
  const known = may ? byNumber(h, key.trim()) : undefined;
  const task = known ? openTasks(h).find((t) => t.quest === known) : taskAt(h, key);
  const quest = known ?? task?.quest ?? null;
  // Правленый человеком текст агенту не показываем: только то, что задание уже делают.
  const text = task?.text ?? '';
  if (!may) return `${text}\n\n${quest ? '' : 'Лучше до правок попросите человека начать это задание в ProductRPG: программа запомнит, что где лежало. '}${BY_HAND}`;
  if (!quest) return `${text}\n\nДо первой правки возьмите задание: take_task.`;
  const state = `${AGENT_MARK}. ${quest.plan.title}. Номер задания: ${quest.id}. ${stateText(c, h, quest)}`;
  // Пока проверяют и когда засчитали, прежний текст только собьёт.
  return quest.state === 'checking' || quest.state === 'done' || !text ? state : `${state}\n\n${text}`;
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
  async function settled(h: Hero, signal: AbortSignal): Promise<void> {
    const job = busy(c, h.id);
    if (!job) return;
    const late = AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]);
    await until(job.over, late).catch(() => undefined);
  }

  /** Что видно этому подключению и какой герой имеется в виду. */
  async function access(cwd: string | null): Promise<Seen> {
    const mine = await heroesAt(cwd);
    return { mine, list: c.settings.agentsAll ? [...c.heroes.values()] : mine };
  }
  const NOBODY = 'В папке, где вы работаете, героя ProductRPG нет. Человек может добавить этот продукт в ProductRPG или разрешить агентам видеть всех героев: «Настройки → Агенты»';
  function pick({ mine, list }: Seen, asked: string | undefined): Hero {
    if (list.length === 0) throw new Error(c.settings.agentsAll ? 'В ProductRPG пока нет героев' : NOBODY);
    if (asked === undefined) {
      const some = mine.length > 0 ? mine : list;
      const one = some.length === 1 ? some[0] : undefined;
      if (!one) throw new Error(`Назовите героя: ${some.map((h) => h.name).join(', ')}`);
      return one;
    }
    const name = asked.trim().toLowerCase();
    const found = list.filter((h) => h.id === asked.trim() || h.name.toLowerCase() === name);
    if (found.length > 1) throw new Error(`Героев с таким названием несколько. Назовите номер: ${found.map((h) => h.id).join(', ')}`);
    // Слова агента не повторяем: замена путей в ответе показала бы, какие папки стали героями.
    if (!found[0]) throw new Error(`Героя с таким названием среди доступных вам нет. Есть: ${list.map((h) => h.name).join(', ')}`);
    return found[0];
  }

  async function run(tool: string, args: Args, seen: Seen, { who, cwd, signal }: { who: string; cwd: string | null; signal: AbortSignal }): Promise<string> {
    if (tool === 'list_heroes') {
      const { mine, list } = seen;
      if (list.length === 0) throw new Error(c.settings.agentsAll ? 'В ProductRPG пока нет героев' : NOBODY);
      return ['Герои ProductRPG:', ...list.map((h) => `- ${h.name}, номер ${h.id}: ${levelLine(h)}${mine.includes(h) ? '. Вы работаете в его папке' : ''}`)].join('\n');
    }
    const h = pick(seen, args.hero as string | undefined);
    if (tool === 'get_hero') return heroText(h, args);
    if (tool === 'list_tasks') return tasksText(h, Number(args.page ?? 1), c.settings.agentsSubmit);
    const task = String(args.task);
    if (tool === 'get_task') {
      const q = args.wait === true && c.settings.agentsSubmit ? byNumber(h, task.trim()) ?? openTasks(h).find((t) => t.plan.key === task.trim())?.quest : null;
      if (q?.state === 'checking') await settled(h, signal);
      // Засчитанного в списке заданий уже нет: о нём говорим по номеру.
      return taskText(c, h, q?.id ?? task);
    }
    if (tool === 'take_task') {
      mayWork(c);
      const t = taskAt(h, task);
      const q = await takeFor(c, h, t, who, signal);
      if (!t.quest) met(who, { what: 'take', title: q.plan.title, hero: h.name });
      return taskText(c, h, q.id);
    }
    if (tool === 'submit_task') {
      const q = await submit(c, h, { id: task.trim(), place: args.place as string | undefined, here: cwd && isAbsolute(cwd) ? await realPath(cwd) : null, who, signal });
      met(who, { what: 'submit', title: q.plan.title, hero: h.name });
      return `${AGENT_MARK}. Работа принята на проверку. Итог через несколько минут: get_task с task = ${q.id} и wait = true. Пока идёт проверка, код не меняйте.`;
    }
    throw new Error('Такого инструмента нет');
  }

  /** Секреты и пути скрываем в одном месте: мимо него ни один ответ не проходит. Пути бывают в командах и выводе, которыми доказан ответ. */
  function clean(text: string, list: readonly Hero[]): string {
    const dirs = [...c.heroes.values()].flatMap((h) => folders(h).map((f) => ({ path: f.path, name: list.includes(h) ? `<папка «${h.name}»>` : '<папка другого продукта>' }))).sort((a, b) => b.path.length - a.path.length);
    return hideSecrets([...dirs, { path: homedir(), name: '~' }].reduce((t, d) => (d.path.length > 1 ? t.replace(wholePath(d.path), () => d.name) : t), text));
  }

  function open(line: Line): { take(text: string): void; close(): void } | null {
    if (closed || links >= LINKS_MAX) return null;
    links += 1;
    const crowded = links > LINKS;
    let first = true;
    let cwd: string | null = null;
    let who = 'Неизвестный агент';
    const named = (name: string): void => { who = NAMES[name] ?? name; };
    const s = session({
      version, met: named,
      async call(tool, args, signal) {
        if (crowded) { setTimeout(() => line.end(), 50); throw new Error(`Слишком много подключений к ProductRPG: не больше ${LINKS}. Закройте лишние чаты и повторите`); }
        met(who);
        const seen = await access(cwd);
        try { return clean(await run(tool, args, seen, { who, cwd, signal }), seen.list); } catch (e) { throw new Error(clean(message(e), seen.list)); }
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
  return code === 'EACCES' || code === 'EPERM' ? 'нет права писать в папку данных' : code === 'ENOSPC' ? 'на диске нет места' : code === 'EROFS' ? 'папка данных открыта только для чтения' : message(e);
}

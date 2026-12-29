import { copyFile, readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { exists, readJson, removeDir, writeSafely } from '../platform/files.ts';
import { explain } from '../platform/trouble.ts';
import type { ApiLink, Batch, Hero, OwnPrice, Quest, QuestState, Settings } from '../contract/state.ts';
import { ACCEPTED, KINDS, remarked, type Accepted, type Kind, type Objection } from '../core/accepted.ts';
import { cleanOff } from '../core/checks.ts';
import { savedChanges } from '../core/cause.ts';
import { TOP, type Focus, type Pick as Picked } from '../core/focus.ts';
import { savedPath } from '../core/path.ts';
import { isPrice, OWN_PRICES, priceIn } from '../core/prices.ts';
import { about, isAgentDay } from '../core/quest.ts';
import { savedRank } from '../core/rank.ts';
import { BEASTS, HERO_TYPES, HUES, STAGES, type Answer, type Flaw, type HeroType, type Probe, type Stage } from '../core/types.ts';
import { savedUsage } from '../core/usage.ts';
import { add, mend, type Mending } from './archive.ts';
import { savedRuns } from './runs.ts';
import { W } from './words/index.ts';
import { choiceOf, isLang } from '../lang/index.ts';

/** 2 — у героя не-приложения есть ответы. Прежняя версия знает только проверки приложений и стёрла бы остальные, а так честно скажет, что файл новее. */
export const FORMAT = 2;
const formatOf = (h: Hero): number => (h.type !== 'app' && Object.keys(h.answers).length > 0 ? 2 : 1);
export const ID = /^[a-z0-9-]{8,40}$/;
/** Черновик записи, которую оборвали: сам файл героя рядом цел. */
const CUT = /^[a-z0-9-]{8,40}\.json\.[0-9a-f-]{36}\.tmp$/;

const EMPTY: Pick<Hero, 'about' | 'summaries' | 'unreleased' | 'assessedAt' | 'assessedHeads' | 'runs' | 'changes' | 'path' | 'scenes' | 'tasks' | 'trials' | 'mayTeach' | 'readers' | 'chats' | 'testCommand' | 'testConsent' | 'testInstall' | 'usage' | 'left'> = {
  about: '', summaries: {}, unreleased: false, assessedAt: null, assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: [], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null,
};
const LISTS = ['runs', 'changes', 'scenes', 'trials', 'readers'] as const;

const DEFAULTS: Settings = { version: 1, welcomed: false, last: null, language: 'system', net: true, updates: true, agents: false, agentsAll: false, agentsSubmit: false, agentsPerDay: 20, apis: [], prices: [] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Цены, которые вписал человек. Негодная строка выпадает одна. */
const savedPrices = (v: unknown): OwnPrice[] => (Array.isArray(v) ? (v as unknown[]) : []).flatMap((p) => (isObj(p) && isWord(p.host) && isWord(p.model) && isPrice(p) ? [{ host: p.host, model: p.model, ...priceIn(p) }] : [])).slice(0, OWN_PRICES);

const STATES: readonly QuestState[] = ['open', 'sent', 'checking', 'failed', 'done'];
const isWord = (v: unknown): v is string => typeof v === 'string' && v !== '';
const maybe = (v: unknown, type: 'string' | 'boolean'): boolean => v === undefined || typeof v === type;

function isTask(v: unknown): v is Quest {
  if (!isObj(v) || !isWord(v.id) || typeof v.text !== 'string' || !isObj(v.base) || !STATES.includes(v.state as QuestState) || !isObj(v.plan)) return false;
  const { plan: p, lesson: l } = v;
  return isWord(p.key) && isWord(p.title) && maybe(p.why, 'string') && Array.isArray(p.checks) && p.checks.length > 0 && p.checks.every(isWord) && Array.isArray(p.gains) && p.gains.every(isObj)
    && (v.openedAt === null || maybe(v.openedAt, 'string')) && maybe(v.begunAt, 'string') && maybe(v.reason, 'string') && maybe(v.fault, 'string') && maybe(v.attackId, 'string') && maybe(v.list, 'string') && (l === undefined || (isObj(l) && isWord(l.teacher) && isWord(l.check))) && (v.gaps === undefined || isObj(v.gaps));
}
/** Отметка агента держит пределы запусков. Испорченную не выбрасываем вместе с заданием, а считаем проверку остановленной: дальше сдаёт человек. */
function savedAgent(v: unknown): Pick<Quest, 'agent' | 'stopped'> {
  if (v === undefined) return {};
  if (isObj(v) && isWord(v.name) && Number.isInteger(v.runs) && (v.runs as number) >= 0) return { agent: { name: v.name, runs: v.runs as number, ...(v.sent === true ? { sent: true } : {}), ...(Number.isInteger(v.faults) && (v.faults as number) > 0 ? { faults: v.faults as number } : {}) } };
  return { agent: { name: isObj(v) && isWord(v.name) ? v.name : '?', runs: 1 }, stopped: true };
}

/** Места задания: по ним судят работу. Испорченный список не берём, и задание судим по самой проверке, как раньше. */
const isPlaces = (v: unknown): boolean => isObj(v) && Object.values(v).every((l) => Array.isArray(l) && l.every((f) => isObj(f) && ['what', 'file', 'quote'].every((k) => typeof f[k] === 'string') && typeof f.harm === 'boolean' && maybeNumber(f.line)));
const maybeNumber = (v: unknown): boolean => v === undefined || typeof v === 'number';
/** Места задания без негодной важности. */
const rankedIn = (v: Record<string, Flaw[]>): Record<string, Flaw[]> => Object.fromEntries(Object.entries(v).map(([id, l]) => [id, l.map(savedRank)]));
const savedPlaces = (q: Quest): Quest => { const { places, left, others, was, ...rest } = q; return { ...rest, ...(isObj(was) && (was.state === 'sent' || was.state === 'failed') && maybe(was.reason, 'string') && maybe(was.print, 'string') ? { was } : {}), ...(isPlaces(places) ? { places: rankedIn(places!) } : {}), ...(isPlaces(left) ? { left: rankedIn(left!) } : {}), ...(Number.isInteger(others) && others! > 0 ? { others: others! } : {}) }; };

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
/** Прерванная общая проверка. Негодную не берём: задания остаются в работе, и проверить их можно заново. */
function savedBatch(v: unknown): Batch | null {
  if (!isObj(v) || typeof v.work !== 'string' || !Array.isArray(v.left) || !v.left.every((x) => typeof x === 'string') || !isCount(v.accepted) || !isCount(v.refused) || !isCount(v.failed)) return null;
  const { by } = v;
  if (by !== null && !(isObj(by) && ['runner', 'model', 'effort'].every((k) => typeof by[k] === 'string'))) return null;
  return { by: by as unknown as Batch['by'], work: v.work, left: v.left as string[], accepted: v.accepted, refused: v.refused, failed: v.failed };
}

/** Из чего в файле героя выпала запись. Отбор модели и прерванная проверка не в счёт: их делают заново, а эти записи взять больше неоткуда. */
export type Lost = 'tasks' | 'accepted' | 'objections' | 'runs' | 'changes' | 'path';
/** Задание прочиталось вместе со своими местами. */
const wholeTask = (q: unknown): boolean => isTask(q) && [q.places, q.left].every((x) => x === undefined || isPlaces(x));
/** Прочитали меньше, чем лежит в файле. */
const fewer = (v: unknown, kept: number): boolean => (Array.isArray(v) ? kept < v.length : v !== undefined && v !== null);

/** Задания из файла. Негодная запись выпадает одна. Прежняя версия хранила одно задание в `quest`; открытое без правок взятым не было. */
function savedTasks(tasks: unknown, quest: unknown): Quest[] {
  let out: Quest[] = [];
  for (const q of [...(Array.isArray(tasks) ? (tasks as unknown[]) : []), quest]) {
    if (!isTask(q) || (q.state === 'open' && q.edited !== true)) continue;
    // Засчитанное уступает такому же, взятому заново в прежней версии.
    if (q.state !== 'done') out = out.filter((x) => x.state !== 'done' || about(x) !== about(q));
    if (!out.some((x) => x.id === q.id || about(x) === about(q))) out.push({ ...savedPlaces(q), openedAt: q.openedAt ?? null, ...savedAgent(q.agent) });
  }
  return out;
}

/** Место из файла героя: по нему сверяем код, и с ним же оно уходит в вопрос судье. */
const isFlaw = (f: unknown): f is Flaw => isObj(f) && ['what', 'file', 'quote'].every((k) => typeof f[k] === 'string') && typeof f.harm === 'boolean' && maybeNumber(f.line)
  && (f.near === undefined || (isObj(f.near) && Array.isArray(f.near.rows) && f.near.rows.every((r) => typeof r === 'string') && [f.near.up, f.near.down].every((x) => x === null || typeof x === 'string')));
/** Находка из файла без негодной важности. */
const flawsIn = (v: unknown): Flaw[] => (Array.isArray(v) ? (v as unknown[]).filter(isFlaw).map(savedRank) : []);
/** Ответ из файла: важность находок решает и ответ, и ранение, поэтому чужое слово в ней отбрасываем. */
function savedAnswer({ known, lang, ...own }: Answer): Answer {
  const old = flawsIn(known);
  const a: Answer = { ...own, ...(isLang(lang) ? { lang } : {}), ...(old.length > 0 ? { known: old } : {}) };
  const p: unknown = a.probe;
  if (!isObj(p)) return a.before ? { ...a, before: savedAnswer(a.before) } : a;
  const { minor, ...rest } = p as unknown as Probe;
  const small = flawsIn(minor);
  const probe: Probe = {
    ...rest, ...(Array.isArray(rest.flaws) ? { flaws: rest.flaws.map((f) => (isFlaw(f) ? savedRank(f) : f)) } : {}), ...(small.length > 0 ? { minor: small } : {}),
    ...(Array.isArray(rest.doubted) ? { doubted: rest.doubted.map((f) => (isFlaw(f) ? savedRank(f) : f)) } : {}), ...(Array.isArray(rest.taken) ? { taken: rest.taken.map((x) => (isObj(x) && isFlaw(x.flaw) ? { ...x, flaw: savedRank(x.flaw) } : x)) } : {}),
  };
  return { ...a, probe, ...(a.before ? { before: savedAnswer(a.before) } : {}) };
}
const isWordOf = (v: unknown): v is Accepted => isObj(v) && isWord(v.check) && Number.isInteger(v.version) && KINDS.includes(v.kind as Kind) && typeof v.why === 'string' && isWord(v.at) && maybe(v.agent, 'string');
/** Принятое и возражения. Негодная запись выпадает одна: герой от неё не пропадает. */
const savedAccepted = (v: unknown): Accepted[] => (Array.isArray(v) ? (v as unknown[]) : []).filter((x): x is Accepted => isWordOf(x) && isFlaw(x.flaw)).map((x) => ({ ...x, flaw: savedRank(x.flaw) }));
/** Выбор модели. Негодный отпадает целиком, негодное место — одно: герой от этого не пропадает. */
function savedFocus(v: unknown): Focus | undefined {
  if (!isObj(v) || !isWord(v.at) || !Number.isInteger(v.of) || (v.of as number) < 0 || !Array.isArray(v.picks)) return undefined;
  const picks = (list: unknown): Picked[] => (Array.isArray(list) ? (list as unknown[]) : []).flatMap((p) => (isObj(p) && isWord(p.check) && (p.flaw === null || isFlaw(p.flaw)) ? [{ check: p.check, ...(Array.isArray(p.checks) && p.checks.length > 0 && p.checks.every(isWord) ? { checks: p.checks } : {}), flaw: p.flaw && savedRank(p.flaw) }] : []));
  const passed = picks(v.passed);
  const tags = isObj(v.tags) ? Object.fromEntries(Object.entries(v.tags).filter((e): e is [string, string] => typeof e[1] === 'string')) : null;
  return { at: v.at, of: v.of as number, ...(tags ? { tags } : {}), picks: picks(v.picks).slice(0, TOP), ...(passed.length > 0 ? { passed } : {}) };
}
const savedObjections = (v: unknown): Objection[] => (Array.isArray(v) ? (v as unknown[]) : []).filter((x): x is Objection => { if (!isWordOf(x) || !isWord(x.agent)) return false; const o: { flaw: unknown; decided?: unknown } = x; return (o.flaw === null || isFlaw(o.flaw)) && (o.decided === undefined || o.decided === 'yes' || o.decided === 'no'); }).map((x) => (x.flaw ? { ...x, flaw: savedRank(x.flaw) } : x));

/** Файл из будущей версии не читаем и не перезаписываем. */
export class NewerFormat extends Error {}
/** Виды продуктов, которые программа больше не проверяет. Файл такого героя не трогаем. */
const GONE: readonly unknown[] = ['deck', 'doc'];
class GoneType extends Error {}

/** `lost` — сюда складываем, какие записи не прочитались: без копии файла следующая запись стёрла бы их насовсем. */
function readHero(v: unknown, id: string, lost: Lost[]): Hero | null {
  if (!isObj(v) || v.id !== id || !Array.isArray(v.sources) || !isObj(v.answers)) return null;
  const name = typeof v.name === 'string' ? v.name.slice(0, 100) : id;
  if (typeof v.version === 'number' && v.version > FORMAT) throw new NewerFormat(W.newer(name));
  if (GONE.includes(v.type)) throw new GoneType(W.gone(name));
  if (LISTS.some((k) => v[k] !== undefined && !Array.isArray(v[k])) || typeof v.name !== 'string' || typeof v.createdAt !== 'string' || !HERO_TYPES.includes(v.type as HeroType)) return null;
  // Поля, которых не было в прежнем файле, берём пустыми.
  const { quest, ...rest } = v;
  const h: Hero = { ...structuredClone(EMPTY), ...(rest as unknown as Hero), version: 1, stage: STAGES.includes(v.stage as Stage) ? v.stage as Stage : 'all', off: cleanOff(v.off), tasks: savedTasks(v.tasks, quest), usage: savedUsage(v.usage), answers: Object.fromEntries(Object.entries(v.answers).map(([id, a]) => [id, isObj(a) ? savedAnswer(a as unknown as Answer) : a as Answer])), runs: savedRuns(v.runs), changes: savedChanges(v.changes), path: savedPath(v.path) };
  const [taken, objections] = [savedAccepted(v.accepted), savedObjections(v.objections)];
  const accepted = taken.slice(-ACCEPTED);
  // Задания выпадают и по делу: открытое без правок и повтор. Считаем только негодные.
  if (fewer(v.tasks, Array.isArray(v.tasks) ? v.tasks.filter(wholeTask).length : 0) || (quest !== undefined && quest !== null && !wholeTask(quest))) lost.push('tasks');
  const read = { accepted: taken, objections, runs: h.runs, changes: h.changes, path: h.path };
  for (const k of ['accepted', 'objections', 'runs', 'changes', 'path'] as const) if (fewer(v[k], read[k].length)) lost.push(k);
  if (accepted.length > 0) h.accepted = accepted; else delete h.accepted;
  // Прежняя версия принятые места в памяти ответа не помечала.
  h.answers = Object.fromEntries(Object.entries(h.answers).map(([k, a]) => [k, isObj(a) ? remarked(a, accepted) : a]));
  if (objections.length > 0) h.objections = objections; else delete h.objections;
  const batch = savedBatch(v.batch);
  if (batch) h.batch = batch; else delete h.batch;
  const focus = savedFocus(v.focus);
  if (focus) h.focus = focus; else delete h.focus;
  if (!Number.isInteger(h.archived) || h.archived! <= 0) delete h.archived;
  if (!Array.isArray(h.githubReaders)) delete h.githubReaders;
  // Имена репозиториев уходят в запросы.
  const r = v.release;
  if (isObj(r) && typeof r.seen === 'boolean' && Array.isArray(r.repos) && r.repos.every((x) => typeof x === 'string' && /^[\w.-]+\/[\w.-]+$/.test(x))) h.release = { seen: r.seen, repos: r.repos as string[] }; else delete h.release;
  // Облик, которого мы не знаем, уронил бы рисунок.
  return { ...h, beast: BEASTS.includes(h.beast) ? h.beast : BEASTS[0], hue: HUES.includes(h.hue) ? h.hue : HUES[0] };
}

/** Герой на диске: и в отряде, и среди удалённых формат один. */
const textOf = (h: Hero): string => JSON.stringify({ ...h, version: formatOf(h) }, null, 1);

/** Единственный, кто пишет данные героев. Записи одного файла идут друг за другом. */
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  /** Что не удалось прочитать: показываем, но не трогаем. */
  readonly problems: string[] = [];
  /** Кого открыли из прежней копии: последние изменения могли пропасть, и молчать об этом нельзя. */
  readonly restored: string[] = [];
  /** Файлы героев и настроек, которые испорчены, пока их не заменили. `as` — под каким именем его отложить: оно одно на все попытки записи. `both` — отложить и прежнюю копию: пропавшая запись могла уцелеть только в ней. */
  private readonly spoiled = new Map<string, { as: string; both: boolean }>();
  /** Под каким именем отложить архив, если его придётся чинить. */
  private readonly asides = new Map<string, string>();
  private readonly dir: string;

  constructor(dir: string) { this.dir = dir; }

  private file(id: string): string {
    if (!ID.test(id)) throw new Error(W.badId);
    return join(this.dir, 'heroes', `${id}.json`);
  }

  /** Куда откладываем повреждённый файл. */
  private broken(path: string): string { return `${path}.broken-${new Date().toISOString().replaceAll(':', '-')}`; }

  /** Прочитать героя и запомнить, чего не хватает. `copy` — это прежняя копия, а основной файл испорчен. */
  private async read(id: string, copy = false): Promise<Hero | null> {
    const file = this.file(id);
    const lost: Lost[] = [];
    const hero = readHero(await readJson(copy ? `${file}.bak` : file), id, lost);
    if (!hero) return null;
    if (copy) this.restored.push(W.restored(hero.name));
    if (lost.length > 0) this.restored.push(W.dropped(hero.name, lost, copy ? `${file}.bak` : file));
    if (copy || lost.length > 0) this.spoiled.set(file, { as: this.broken(file), both: lost.length > 0 });
    return hero;
  }

  /** Отложить прежнюю копию, пока её не затёрли. До записи и копированием: оборвись мы посередине, герою ещё есть из чего открыться. */
  private async keepCopy(path: string): Promise<string | undefined> {
    const s = this.spoiled.get(path);
    if (s?.both && await exists(`${path}.bak`)) await copyFile(`${path}.bak`, `${s.as}.bak`);
    return s?.as;
  }

  /** Записать файл, а испорченный перед этим отложить. */
  private async put(path: string, text: string): Promise<void> {
    await writeSafely(path, text, await this.keepCopy(path));
    this.spoiled.delete(path);
  }

  private inLine<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async heroes(): Promise<Hero[]> {
    const names = await readdir(join(this.dir, 'heroes')).catch((e: unknown) => {
      // Папки ещё нет — это первый запуск. Остальное — беда: без объяснения герои выглядели бы пропавшими.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.problems.push(explain(e, 'reopen'));
      return [] as string[];
    });
    // Читаем один раз, при запуске: писать в эту папку ещё некому. Не убрался — не беда, уберём в другой раз.
    for (const n of names.filter((x) => CUT.test(x))) await removeDir(join(this.dir, 'heroes', n)).catch(() => undefined);
    const out: Hero[] = [];
    for (const n of names.filter((x) => x.endsWith('.json'))) {
      const id = n.slice(0, -5);
      if (!ID.test(id)) continue;
      try {
        // Основной файл испорчен — берём прежнюю копию.
        const hero = await this.read(id) ?? await this.read(id, true);
        if (hero) out.push(hero);
        else this.problems.push(W.unread(this.file(id)));
      } catch (e) { this.problems.push(e instanceof GoneType ? W.mayRemove(e.message, this.file(id)) : explain(e)); }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  saveHero(hero: Hero): Promise<void> {
    const text = textOf(hero);
    return this.inLine(() => this.put(this.file(hero.id), text));
  }

  /** Где лежат записи истории, которым не хватило места в файле героя. */
  archiveOf(id: string): string {
    if (!ID.test(id)) throw new Error(W.badId);
    return join(this.dir, 'archive', `${id}.jsonl`);
  }
  archive(h: Hero, lines: readonly string[]): Promise<void> {
    const path = this.archiveOf(h.id);
    return this.inLine(async () => { await add(path, lines, this.mending(h, path)); this.asides.delete(path); });
  }
  /** Проверить архивы, пока копия рядом цела: ждать следующей записи героя можно и месяц. Не прочитался — не трогаем, скажем при записи. */
  async checkArchives(list: readonly Hero[], alive: (h: Hero) => boolean = () => true): Promise<void> {
    for (const h of list.filter((x) => x.archived)) {
      if (!alive(h)) continue;
      const path = this.archiveOf(h.id);
      await this.inLine(async () => { await mend(path, this.mending(h, path)); this.asides.delete(path); }).catch((e: unknown) => { console.error('Архив истории не проверен:', (e as NodeJS.ErrnoException).code ?? 'ошибка'); });
    }
  }
  private mending(h: Hero, path: string): Mending {
    // Запись повторяют, пока не выйдет: имя одно на все попытки, иначе каждая оставляла бы ещё один файл.
    const aside = this.asides.get(path) ?? this.broken(path);
    this.asides.set(path, aside);
    return { aside, count: h.archived ?? 0, tell: (shape) => {
      const text = W.archive[shape](h.name, path);
      if (!this.restored.includes(text)) this.restored.push(text);
    } };
  }

  /** Удалённый герой уходит в `removed`: отмена возвращает его целиком. Берём его из памяти: на диске он мог отстать, если запись не удалась. */
  removeHero(hero: Hero): Promise<void> {
    const { id } = hero;
    const text = textOf(hero);
    return this.inLine(async () => {
      const to = join(this.dir, 'removed', `${id}.json`);
      await writeSafely(to, text);
      // Повреждённый файл обещали сохранить.
      const path = this.file(id);
      const aside = await this.keepCopy(path);
      if (aside && await exists(path)) await rename(path, aside); else await removeDir(path);
      await removeDir(`${path}.bak`);
      this.spoiled.delete(path);
    });
  }

  restoreHero(id: string): Promise<Hero | null> {
    return this.inLine(async () => {
      const from = join(this.dir, 'removed', `${id}.json`);
      const target = this.file(id);
      if (!(await exists(from))) return null;
      await rename(from, target);
      return this.read(id);
    });
  }

  private get settingsFile(): string { return join(this.dir, 'settings.json'); }

  async settings(): Promise<Settings> {
    const path = this.settingsFile;
    const main = await readJson(path);
    const v = isObj(main) ? main : await readJson(`${path}.bak`);
    const s: Settings = isObj(v) ? { ...DEFAULTS, ...(v as Partial<Settings>) } : { ...DEFAULTS };
    const whole = (a: unknown): a is ApiLink => isObj(a) && typeof a.id === 'string' && /^api-[a-z0-9]{4,20}$/.test(a.id) && [a.name, a.url, a.model].every((x) => typeof x === 'string' && x !== '');
    const [apis, prices] = [Array.isArray(s.apis) ? s.apis.filter(whole) : [], savedPrices(s.prices)];
    // Подключения и цены человек вписывал сам. Нет ни файла, ни копии — это первый запуск, говорить не о чем.
    const reset = !isObj(v) && (await exists(path) || await exists(`${path}.bak`));
    // На первом экране можно сменить язык, и настройки запишутся раньше, чем человек прочёл о сбросе: говорим, пока он не вошёл.
    const waits = isObj(main) && s.welcomed !== true && (await readdir(this.dir)).some((f) => f.startsWith('settings.json.reset-'));
    const lost = isObj(v) && (fewer(v.apis, apis.length) || fewer(Array.isArray(v.prices) ? v.prices.slice(0, OWN_PRICES) : v.prices, prices.length));
    if (reset || waits) this.restored.push(W.settings.reset(path)); else if (isObj(v) && !isObj(main)) this.restored.push(W.settings.restored(path));
    if (lost) this.restored.push(W.settings.dropped(isObj(main) ? path : `${path}.bak`));
    if (reset || lost || (isObj(v) && !isObj(main))) this.spoiled.set(path, { as: reset ? this.broken(path).replace('.broken-', '.reset-') : this.broken(path), both: reset || lost });
    // Доступ открываем только по точному «да»: испорченная запись его не включит и предел не снимет.
    const out: Settings = { ...s, language: choiceOf(v), agents: s.agents === true, agentsAll: s.agents === true && s.agentsAll === true, agentsSubmit: s.agents === true && s.agentsSubmit === true, agentsPerDay: isAgentDay(s.agentsPerDay) ? s.agentsPerDay : DEFAULTS.agentsPerDay, apis, prices };
    // Прочитанное записываем сразу, иначе говорили бы о той же порче при каждом запуске. Сброшенное не пишем: его человек ещё не видел.
    if (this.spoiled.has(path) && !reset) await this.saveSettings(out).catch((e: unknown) => { console.error('Настройки не записались:', (e as NodeJS.ErrnoException).code ?? 'ошибка'); });
    return out;
  }

  saveSettings(s: Settings): Promise<void> {
    return this.inLine(() => this.put(this.settingsFile, JSON.stringify(s, null, 1)));
  }

  /** Поменять и записать одним делом: не записалось — не действует. Иначе на экране «выключено», а программа уже ходит в сеть. */
  changeSettings(s: Settings, change: Partial<Settings>): Promise<void> {
    return this.inLine(async () => {
      const before = Object.fromEntries((Object.keys(change) as (keyof Settings)[]).map((k) => [k, s[k]]));
      Object.assign(s, change);
      try { await this.put(this.settingsFile, JSON.stringify(s, null, 1)); } catch (e) { Object.assign(s, before); throw e; }
    });
  }

  /** Дождаться записей перед выходом. */
  async flush(): Promise<void> { await this.queue; }
}

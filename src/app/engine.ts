import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { STOPPED, type Api } from '../contract/api.ts';
import type { AppState, Candidate, GithubView, Hero, HeroView, Only, RunnerView } from '../contract/state.ts';
import { isStale, OUTDATED } from '../core/change.ts';
import { cleanOff, kitFor, kitOf } from '../core/checks.ts';
import { mended } from '../core/evidence.ts';
import { gradeOf } from '../core/grade.ts';
import { forOwner, forRelease, forWord, heldBack } from '../core/held.ts';
import { ceiling, heroLevel } from '../core/levels.ts';
import { growth, recent } from '../core/path.ts';
import { gainsOf, isAgentDay, planNow, quests } from '../core/quest.ts';
import { criticalIn } from '../core/rank.ts';
import { isApi, STATS, type Answer, type RunnerId, type Verdict } from '../core/types.ts';
import { extraCommands } from '../trial/setup.ts';
import { tagged, type LangChoice } from '../lang/index.ts';
import { explain } from '../platform/trouble.ts';
import { removeDir } from '../platform/files.ts';
import { createGit } from '../platform/git.ts';
import { closeLeft } from '../platform/image.ts';
import { killAll } from '../platform/process.ts';
import { ignoredKeys, type Programs } from '../platform/programs.ts';
import { createClaude } from '../runners/claude.ts';
import { createCodex } from '../runners/codex.ts';
import type { Runner } from '../runners/types.ts';
import { createGithub, type Github } from '../sources/github.ts';
import { Store } from '../store/store.ts';
import { createAgents } from './agents.ts';
import { acceptFlaw, decide, reasonOf, returnFlaw, say } from './accept.ts';
import { markBlind, prune, rescale, trackRules } from './apply.ts';
import { createApis, memoryKeys, type Keys } from './api.ts';
import { write } from './archive.ts';
import { batchNow, batchOf, checkAll, forgetBatch, resumeBatch, stopAll } from './batch.ts';
import { bound, busy, hero, message, type Ctx } from './context.ts';
import { downloadTo, dropPart, leftDownload, loadCopies } from './download.ts';
import { dispute, finishReplacing, startTrial, testsOf, trialsDir } from './fight.ts';
import { repoDir } from './material.ts';
import { add, addSource, fromClaude, fromFolder, fromGithub, fromLink } from './people.ts';
import { changesOf } from './reread.ts';
import { retell } from './retell.ts';
import { onlyOf, startAssess } from './study.ts';
import { bringBack, check, copyOut, drop, edit, focusNow, freeAttack, goalsOf, lessonsOf, noLessons, renewTasks, showAttack, showLesson, showQuest, start, wake } from './tasks.ts';
import { byAgent, placeOf, pump, shotAt, unqueue } from './queue.ts';
import { createRefresher } from './refresh.ts';
import { alignStage, leftOf, readyOf, canRetype, recount, repick, restage, retype, setUsage } from './usage.ts';
import { choiceNow, startRank, unrankedOf } from './rank.ts';
import { respoken } from './reword.ts';
import { createSaving } from './saving.ts';
import { createWaits } from './waits.ts';
import { look, type Web } from './watch.ts';
import { setPrice, spending } from './spend.ts';
import { preview } from './where.ts';
import { LANGUAGE } from './words/language.ts';
import { W } from './words/index.ts';

/** Опрос GitHub прервали: сами его столько не повторяем, только смотрим папки. */
const HUSH = 5 * 60_000;
const VENDORS = { claude: { name: 'Claude Code', vendor: 'Anthropic' }, codex: { name: 'Codex', vendor: 'OpenAI' } };

/** Запросы окна, исполненные не сразу: каждый метод может вернуть обещание. */
export type AsyncApi = { [M in keyof Api]: (...a: Parameters<Api[M]>) => Promise<ReturnType<Api[M]>> };

export interface EngineOptions {
  dataDir: string;
  programs: Programs;
  onState: (s: AppState) => void;
  /** Подмена для тестов. */
  runners?: Partial<Record<RunnerId, Runner>>;
  github?: Github;
  /** Хранилище ключей; без него ключи живут до закрытия. */
  keys?: Keys;
  /** Версия программы: её видят агенты. */
  version?: string;
}

export interface Engine { api: AsyncApi; /** Остановить всё и записать. Ответ — почему последнее не записалось; позвать можно снова. */ close(): Promise<string | null>; idle(): Promise<void>; /** Записать язык. `over` — программу поднимут на другом: заканчиваем, если свободны. `why` — почему язык остаётся прежним; `over` в ответе — сценарии уже закончились. */ language(choice: LangChoice, over: boolean): Promise<{ over: boolean; why: string | null }> }

function renew(h: Hero): void {
  const kit = kitOf(h.type);
  for (const [id, a] of Object.entries(h.answers)) {
    const now = kit.get(id);
    // В прежних файлах под оспоренным ответом лежал неполный ответ программы.
    if (a.before && !Array.isArray(a.before.evidence)) a.before = { ...a.before, id, why: a.before.why ?? '', evidence: [], judge: a.before.judge ?? { by: 'program' }, at: a.before.at ?? a.at, checkVersion: a.checkVersion };
    for (const x of [a, a.before]) { if (x?.judge.by === 'model') x.why = mended(x.why); if (x) respoken(x); }
    if (!now) delete h.answers[id];
    // Ответ формы посчитаем заново при обходе героев.
    else if (a.judge.by === 'owner') {
      if (a.before) a.before = current(a.before, now.version);
      if (a.checkVersion !== now.version) { if (a.before) h.answers[id] = a.before; else delete h.answers[id]; }
    } else h.answers[id] = current(a, now.version, h.off.includes(now.stat) && !now.wound);
  }
  prune(h);
  renewTasks(h);
}

/** Ответ по прежним условиям проверки устарел. */
function current(a: Answer, version: number, off = false): Answer {
  if (a.checkVersion === version) return a;
  // О выключенном больше не спросят. Найденное критичное помним: без него и проверка ушла бы из набора, и выпуск стал бы свободен без правки кода.
  const known = off ? criticalIn(a) : [];
  const stale: Answer = { ...(a.base === undefined ? {} : { base: a.base }), id: a.id, verdict: 'unknown', why: OUTDATED, evidence: [], judge: { by: 'program' }, at: a.at, checkVersion: version, ...(known.length > 0 ? { known } : {}), ...tagged() };
  // Слово пользователя остаётся за ним: устарел только ответ программы под ним.
  return a.judge.by === 'user' ? { ...a, checkVersion: version, before: stale } : stale;
}

const MOVED = W.engine.moved;
const ASSESSED = W.engine.assessed;
const ONLY: readonly Only[] = ['missing', 'changes', 'free'];
const VERDICTS: readonly Verdict[] = ['yes', 'almost', 'no', 'unknown', 'na'];

export async function createEngine(o: EngineOptions): Promise<Engine> {
  const store = new Store(o.dataDir);
  const git = createGit(o.programs);
  const github = o.github ?? createGithub(o.programs, git);
  const list = await store.heroes();
  let timer: NodeJS.Timeout | null = null;
  let closed = false;
  let runnersAt: string | null = null;
  let gh: GithubView = { state: 'unknown', login: null, note: null };
  let leftovers: AppState['leftovers'] = [];

  const c: Ctx = {
    store, git, github, programs: o.programs, dataDir: o.dataDir, settings: await store.settings(),
    runners: new Map<RunnerId, Runner>([['claude', o.runners?.claude ?? createClaude(o.programs)], ['codex', o.runners?.codex ?? createCodex(o.programs)]]),
    heroes: new Map(list.map((h) => [h.id, h])), runnerViews: [], jobs: new Map(), waits: createWaits(() => c.changed()), queue: [], ranks: new Map(), picks: new Map(), freed: (r) => { if (closed) return; pump(c, r); if (r.view.kind !== 'trial') goOn(c.heroes.get(r.view.heroId)); }, sourceViews: new Map(), works: new Map(), looked: new Map(), dropped: new Map(),
    changed() {
      if (closed || timer) return;
      // Ход оценки меняется часто: окну хватает нескольких обновлений в секунду.
      timer = setTimeout(() => { timer = null; if (!closed) o.onState(state()); }, 80);
    },
    save: (h) => saving.save(h),
  };

  const alive = (h: Hero): boolean => c.heroes.get(h.id) === h;
  /** Замену, прерванную закрытием программы, доводим, как только герой свободен. */
  const goOn = (h: Hero | undefined): void => { if (h && !closed) void finishReplacing(c, h, () => !closed).catch((e: unknown) => console.error(e)); };
  const saving = createSaving({ write: (h) => write(store, h, () => alive(h)), alive, changed: () => c.changed() });
  const agents = createAgents(c, o.version ?? '0');
  const apis = createApis(c, o.keys ?? memoryKeys());
  apis.load();

  // Смысл проверки сменился: старый ответ отвечал на другой вопрос, в уровень он не идёт.
  const renewed = list.filter((h) => [rescale(h), trackRules(h, () => renew(h)), markBlind(h), alignStage(h)].some(Boolean));
  // Прошлый запуск закрыли посреди проверки: её нет, а задание осталось.
  for (const h of list) wake(h, W.engine.appClosed);
  await removeDir(join(o.dataDir, 'snapshots'));
  void closeLeft().catch(() => undefined);

  /** Действие человека важнее сданного: после него ждущий снимок уже не о том. */
  const clear = (h: Hero, why: string): void => unqueue(c, (w) => w.h === h, why);
  function view(h: Hero): HeroView {
    const { version: _, tasks, archived, batch: _batch, ...rest } = h;
    const kit = kitFor(h);
    const sourceViews = h.sources.map((s) => c.sourceViews.get(s.id) ?? { id: s.id, problem: null, note: null, lastCommitAt: null, git: true, behind: 0 });
    const last = sourceViews.map((s) => s.lastCommitAt).filter((x) => x !== null).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    const level = heroLevel(kit, h.answers);
    const waiting = forRelease(kit, h);
    const focus = focusNow(h);
    return {
      // Идущую работу показывает `jobs`: до её конца запись о ней говорит только о том, что она началась.
      ...rest, left: leftOf(h), ...(archived ? { archive: { count: archived, path: store.archiveOf(h.id) } } : {}), ...(batchNow(c, h) ? { batch: batchNow(c, h)! } : {}), runs: h.runs.filter((r) => !c.jobs.has(r.id)), path: recent(h.path, Date.now()), growth: growth(h.path, Date.now()), level, grade: gradeOf(level, h.path), ready: readyOf(h), stale: isStale(h.assessedAt ?? undefined, last, Date.now()), sourceViews,
      // Ответ с тех пор мог смениться, а другое задание — засчитать. У засчитанного остаётся то, с чем его взяли: по нему видно, что рана закрыта.
      tasks: [...tasks, ...(c.looked.get(h.id) ?? [])].map(({ base: _base, list: _list, ...q }) => { const goals = q.attackId ? undefined : goalsOf(h, q); return { ...q, ...(goals && Object.keys(goals).length > 0 ? { goals } : {}), plan: q.attackId ? q.plan : q.state === 'done' ? { ...q.plan, gains: gainsOf(kit, q.plan.checks, h.answers) } : planNow(kit, q.plan, h.answers, goals), works: c.works.get(q.id) ?? [], ...(placeOf(c, q) > 0 ? { queued: placeOf(c, q), shotAt: shotAt(c, q)! } : {}) }; }),
      // Все пробитые места закрыты или уже взяты: дальше «Научить тесты замечать поломку» решает только новое испытание.
      owner: [...new Set([...forOwner(kit, h), ...forWord(kit, h)])], waiting, ceiling: ceiling(kit, h.answers, waiting),
      quests: quests(kit, h.answers, heldBack(kit, h)).filter((q) => q.key !== 'К6' || freeAttack(h) !== undefined),
      focus,
      lessons: lessonsOf(c, h), noLessons: noLessons(c, h), canRetype: canRetype(h), unranked: unrankedOf(c, h), choice: choiceNow(c, h),
    };
  }
  const state = (): AppState => ({
    ready: true, heroes: [...c.heroes.values()].map(view), runners: c.runnerViews, runnersAt, github: gh, settings: c.settings, agents: agents.view(), jobs: [...c.jobs.values()].map((j) => j.view), waits: c.waits.list(), ignoredKeys: ignoredKeys(), leftovers, problems: store.problems, restored: store.restored, unsaved: saving.why(),
  });
  // Запись шлёт окну состояние, поэтому не раньше, чем его есть чем собрать.
  for (const h of renewed) void c.save(h);

  async function askRunners(signal: AbortSignal): Promise<void> {
    o.programs.refresh();
    if (c.runnerViews.length === 0) runnersAt = null;
    if (gh.state === 'stopped') gh = { state: 'unknown', login: null, note: null };
    // Кого узнали, того показываем сразу: медленное подключение не прячет остальных. Пока спрашивали, подключение могли добавить или удалить.
    const show = (views: RunnerView[]): void => {
      if (signal.aborted) return;
      const all = new Map([...c.runnerViews, ...views].map((v) => [v.id, v]));
      c.runnerViews = [...c.runners.keys()].flatMap((id) => all.get(id) ?? []);
      c.changed();
    };
    const programs = Promise.all([...c.runners].flatMap(([id, r]) => (isApi(id) ? [] : [r.status(signal).then((s): RunnerView => ({ ...s, ...VENDORS[id] }))]))).then(show);
    const services = [...c.runners.keys()].filter(isApi).map(async (id) => {
      const v = await apis.view(id, signal).catch(() => null);
      await programs;
      if (v) show([v]);
    });
    const [g] = await Promise.all([github.status(signal).catch(() => ({ state: 'offline' as const, login: null })), programs, ...services]);
    if (signal.aborted) return;
    gh = { ...g, note: g.state === 'missing' ? W.engine.noGh : g.state === 'login' ? W.engine.ghLogin : g.state === 'offline' ? W.engine.offline : null };
    runnersAt = new Date().toISOString();
    c.changed();
  }
  const unasked = (id: RunnerId): RunnerView => {
    const name = c.settings.apis.find((a) => a.id === id)?.name ?? '';
    return { id, ...(isApi(id) ? { name, vendor: name } : VENDORS[id]), state: 'stopped', version: null, pays: null, note: null, until: null, models: [], freeModel: true };
  };
  let asking: Promise<void> | null = null;
  const refreshRunners = (): Promise<void> => (asking ??= c.waits.run('runners', askRunners).catch((e: unknown) => {
    // Кого успели узнать, те остаются; про остальных честно говорим, что не узнали.
    const known = new Map(c.runnerViews.map((v) => [v.id, v]));
    c.runnerViews = [...c.runners.keys()].map((id) => known.get(id) ?? unasked(id));
    runnersAt ??= new Date().toISOString();
    if (gh.state === 'unknown') gh = { state: 'stopped', login: null, note: null };
    throw e;
  }).finally(() => { asking = null; }));

  const refresher = createRefresher(c);
  let looking: Promise<void> | null = null;
  let hush = 0;
  /** GitHub спрашиваем, только если его опрос недавно не прерывали. До первого входа согласия на сеть нет: сброшенные настройки прежний запрет не помнят. */
  const web = (): Web => (!c.settings.net || !c.settings.welcomed ? 'no' : Date.now() > hush ? 'yes' : 'later');
  /** `all` — и занятых: только что добавленный герой уже загружает свою копию. */
  const watch = (heroes: () => readonly Hero[], all = false): Promise<void> => c.waits.run('heroes', async (signal) => {
    for (const h of heroes()) {
      if (signal.aborted) return;
      const free = !busy(c, h.id);
      if (!free && !all) continue;
      if (free && recount(h)) await c.save(h);
      await look(c, h, signal, web());
    }
  }).catch((e: unknown) => {
    hush = Date.now() + HUSH;
    if (message(e) !== STOPPED) console.error(message(e));
  });
  const refreshHeroes = (): Promise<void> => (looking ??= watch(() => [...c.heroes.values()]).then(() => { void refresher.run(); }).finally(() => { looking = null; }));

  async function findLeftovers(): Promise<void> {
    const dir = trialsDir(o.dataDir);
    const out: AppState['leftovers'] = [];
    for (const n of await readdir(dir).catch(() => [] as string[])) if (!c.jobs.has(n)) out.push({ path: join(dir, n), at: new Date((await stat(join(dir, n))).mtimeMs).toISOString() });
    leftovers = out;
  }

  /** Оценки, которые решили не продолжать: их можно вернуть, пока приложение открыто. */
  const forgotten = new Map<string, NonNullable<Hero['left']>>();
  /** Удалённые герои, чьи работы и копии ещё убираются. */
  const leaving = new Map<string, Promise<void>>();
  const free = (h: Hero): void => { if (busy(c, h.id)) throw new Error(W.common.busy); };
  /** Увидеть изменённые источники сразу, а не при следующем обходе. */
  const seeNow = (h: Hero): void => { void watch(() => [h], true); };

  const folderAt = (path: string): Promise<Candidate> => c.waits.run('folder', (signal) => fromFolder(bound(c, signal), path));

  const api: AsyncApi = {
    state: async () => state(),
    refreshRunners,
    refreshHeroes,
    async saveSettings(p) {
      const entered = c.settings.welcomed;
      await store.changeSettings(c.settings, {
        ...(typeof p.welcomed === 'boolean' ? { welcomed: p.welcomed } : {}), ...(typeof p.net === 'boolean' ? { net: p.net } : {}), ...(typeof p.updates === 'boolean' ? { updates: p.updates } : {}),
        ...(typeof p.agents === 'boolean' ? { agents: p.agents, ...(p.agents ? {} : { agentsAll: false, agentsSubmit: false }) } : {}), ...(typeof p.agentsAll === 'boolean' && (p.agents ?? c.settings.agents) ? { agentsAll: p.agentsAll } : {}), ...(typeof p.agentsSubmit === 'boolean' && (p.agents ?? c.settings.agents) ? { agentsSubmit: p.agentsSubmit } : {}),
        ...(isAgentDay(p.agentsPerDay) ? { agentsPerDay: p.agentsPerDay } : {}),
        ...(p.last && c.runners.has(p.last.runner) ? { last: { runner: p.last.runner, model: String(p.last.model).slice(0, 200), effort: String(p.last.effort).slice(0, 20) } } : {}),
      });
      if (!c.settings.agentsSubmit) unqueue(c, byAgent, W.engine.forbidden);
      if (typeof p.agents === 'boolean') await agents.sync();
      // Настройки сбрасывались, а герои остались: до входа GitHub о них не спрашивали.
      if (!entered && c.settings.welcomed) void refreshHeroes();
      c.changed();
    },
    apiModels: (url, key) => apis.models(url, key),
    addApi: (d) => apis.add(d),
    setApiKey: (id, key) => apis.setKey(id, key),
    removeApi: (id) => apis.remove(id),
    cancelApi: async (work) => apis.cancel(work),
    cancelWait: async (kind) => { c.waits.cancel(kind); },
    claudeProjects: () => c.waits.run('claude', (signal) => fromClaude(bound(c, signal))),
    inspectFolder: folderAt,
    repos: () => c.waits.run('repos', (signal) => fromGithub(bound(c, signal))),
    inspectRepo: (link, kind) => c.waits.run(kind === 'type' ? 'type' : 'repo', (signal) => fromLink(bound(c, signal), link)),
    async addHero(d) { const id = await add(c, d); seeNow(hero(c, id)); return id; },
    async updateHero(id, p) {
      const h = hero(c, id);
      // Набор проверок другой: прежний остаток оценки к нему не подходит.
      if (p.type !== undefined && p.type !== h.type) { free(h); clear(h, W.engine.retyped); retype(h, p.type); forgotten.delete(id); }
      if (p.stage !== undefined && p.stage !== h.stage) { free(h); clear(h, W.engine.restaged); restage(h, p.stage); forgotten.delete(id); }
      if (p.off !== undefined && cleanOff(p.off).join() !== h.off.join()) { free(h); clear(h, W.engine.repicked); repick(h, p.off); forgotten.delete(id); }
      if (p.keepStage === true) h.keptStage = h.stage;
      if (typeof p.name === 'string' && p.name.trim()) h.name = p.name.trim().slice(0, 60);
      if (typeof p.about === 'string') h.about = p.about.trim().slice(0, 120);
      if (typeof p.mayTeach === 'boolean') h.mayTeach = p.mayTeach;
      if (typeof p.chats === 'boolean') h.chats = p.chats;
      if (typeof p.testCommand === 'string') h.testCommand = p.testCommand.trim().slice(0, 500) || null;
      await c.save(h);
    },
    async addSource(id, s) { const h = hero(c, id); free(h); clear(h, MOVED); await addSource(c, h, s); seeNow(h); },
    async removeSource(id, sourceId) {
      const h = hero(c, id);
      free(h);
      if (!h.sources.some((s) => s.id === sourceId)) throw new Error(W.engine.noSource);
      if (h.sources.length < 2) throw new Error(W.engine.lastSource);
      clear(h, MOVED);
      for (const s of h.sources) if (s.id === sourceId) await dropPart(s);
      h.sources = h.sources.filter((s) => s.id !== sourceId);
      await removeDir(repoDir(o.dataDir, h.id, sourceId));
      await c.save(h);
    },
    async moveFolder(id, sourceId, path) {
      const h = hero(c, id);
      free(h);
      const found = (await folderAt(path)).source;
      // Пока читали папку, могла начаться работа.
      free(h);
      clear(h, MOVED);
      const was = h.sources.find((s) => s.id === sourceId);
      // Другой продукт: согласие на чтение и на запуск тестов давали не ему.
      if (!was || found.kind !== 'folder' || !found.remote || (was.kind === 'repo' ? was.repo : was.remote) !== found.remote) { h.readers = []; delete h.githubReaders; h.testCommand = null; h.testConsent = null; h.testInstall = null; }
      h.sources = h.sources.map((s) => (s.id === sourceId && found.kind === 'folder' ? { ...found, id: s.id } : s));
      await c.save(h);
      if (was) await dropPart(was);
      seeNow(h);
      goOn(h);
    },
    async setBranch(id, sourceId, branch) {
      const h = hero(c, id);
      free(h);
      const s = h.sources.find((x) => x.id === sourceId);
      if (s?.kind !== 'repo') throw new Error(W.engine.onlyRepo);
      const name = branch.trim();
      if (name && (await git.text(repoDir(o.dataDir, h.id, s.id), ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])) === null) throw new Error(W.engine.noBranch(name));
      clear(h, MOVED);
      s.branch = name || null;
      await c.save(h);
      seeNow(h);
    },
    async removeHero(id) {
      const h = hero(c, id);
      const job = busy(c, id);
      // Вернут — остаток общей проверки можно будет продолжить.
      unqueue(c, (w) => w.h === h, W.engine.removed, { later: true });
      job?.stop.abort();
      c.heroes.delete(id);
      c.looked.delete(id);
      const was = job && structuredClone(h);
      // Не удалился — остаётся в отряде: иначе он вернулся бы сам после перезапуска.
      try { await store.removeHero(h); } catch (e) { c.heroes.set(id, h); await c.save(h); throw new Error(W.engine.notRemoved(message(e)), { cause: e }); } finally { c.changed(); }
      // Работа ещё может докачивать копию: убираем после её конца. Копии бывают и у папок — из проверки запросов на GitHub.
      const clean = (async () => {
        await job?.over;
        // Файл удалённого записан посреди работы, с нулями вместо расхода: дописываем, чем она кончилась и сколько стоила. Остальное — как было при удалении.
        if (was) await store.removeHero({ ...was, runs: h.runs }).catch((e: unknown) => { console.error('Расход удалённого героя не записался:', e); });
        for (const s of h.sources) { await dropPart(s); await removeDir(repoDir(o.dataDir, id, s.id)); }
      })();
      leaving.set(id, clean);
      if (!job) await clean;
    },
    async restoreHero(id) {
      await leaving.get(id);
      leaving.delete(id);
      const h = await store.restoreHero(id);
      if (!h) throw new Error(W.engine.noFile);
      // Пока герой лежал в удалённых, проверки могли смениться.
      rescale(h);
      trackRules(h, () => renew(h));
      wake(h, W.engine.heroRemoved);
      for (const s of h.sources) if (s.kind === 'repo') { s.fetchedAt = null; delete s.into; }
      c.heroes.set(id, h);
      await c.save(h);
      loadCopies(c, h);
      seeNow(h);
      goOn(h);
    },
    async reload(id) { loadCopies(c, hero(c, id), true); },
    async download(id, sourceId, parent) { downloadTo(c, hero(c, id), sourceId, parent); },
    async leftDownload(id, sourceId, again) { const h = hero(c, id); free(h); await leftDownload(c, h, sourceId, again === true); },
    async changesOf(id, stats, by) { return changesOf(c, hero(c, id), stats.filter((s) => STATS.includes(s)), by); },
    async assess(id, stats, by, agreed, only) { startAssess(c, hero(c, id), stats.filter((s) => STATS.includes(s)), by, agreed, ONLY.find((o) => o === only)); clear(hero(c, id), ASSESSED); forgotten.delete(id); c.ranks.delete(id); },
    async rankFlaws(id) { startRank(c, hero(c, id)); },
    async pickFocus(id) { startRank(c, hero(c, id), true); },
    async resume(id, by) {
      const h = hero(c, id);
      const left = leftOf(h);
      if (!left) throw new Error(W.engine.nothingLeft);
      startAssess(c, h, left.stats, by ?? left.by, false, onlyOf(left));
      clear(h, ASSESSED);
    },
    async forgetLeft(id) { const h = hero(c, id); free(h); if (h.left) forgotten.set(id, h.left); h.left = null; await c.save(h); },
    async bringBackLeft(id) {
      const h = hero(c, id);
      free(h);
      const left = forgotten.get(id);
      if (!left) throw new Error(W.engine.nothingBack);
      forgotten.delete(id);
      h.left = left;
      await c.save(h);
    },
    async stop(jobId) { const j = c.jobs.get(jobId); if (j) { j.view.stopping = true; j.stop.abort(); c.changed(); } },
    async dispute(id, check, verdict, why) {
      const h = hero(c, id);
      const a = h.answers[check];
      if (a?.judge.by === 'owner') throw new Error(W.engine.byForm);
      if (!a || !VERDICTS.includes(verdict)) throw new Error(W.engine.cannot);
      if (!why.trim()) throw new Error(W.engine.why);
      const { before: own, ...rest } = a;
      const before = own ?? rest;
      say(h, check, () => { h.answers[check] = { ...before, verdict, why: reasonOf(why), judge: { by: 'user' }, at: new Date().toISOString(), before }; });
      await c.save(h);
    },
    async undispute(id, check) {
      const h = hero(c, id);
      const { before, judge } = h.answers[check] ?? {};
      if (!before || judge?.by !== 'user') return;
      retell(c, h, check, () => say(h, check, () => { h.answers[check] = before; }));
      await c.save(h);
    },
    async acceptFlaw(id, check, flaw, kind, why) { const h = hero(c, id); retell(c, h, check, () => acceptFlaw(h, check, flaw, kind, why)); await c.save(h); },
    async decideObjection(id, check, at, agree) { const h = hero(c, id); retell(c, h, check, () => decide(h, check, at, agree)); await c.save(h); },
    async returnFlaw(id, check, at) { const h = hero(c, id); retell(c, h, check, () => returnFlaw(h, check, at)); await c.save(h); },
    async saveUsage(id, usage) { const h = hero(c, id); setUsage(h, usage); await c.save(h); },
    preview: (id, file, line) => preview(c, hero(c, id), file, line),
    async seen(id) { const h = hero(c, id); if (h.scenes.length > 0) { h.scenes = []; await c.save(h); } },
    showQuest: async (id, key) => showQuest(c, hero(c, id), key),
    showLesson: async (id, key) => showLesson(c, hero(c, id), key),
    showAttack: async (id, attackId) => showAttack(c, hero(c, id), attackId),
    editQuest: async (id, quest, text) => edit(c, hero(c, id), quest, text),
    startQuest: (id, quest) => c.waits.run('start', async (signal) => start(c, hero(c, id), quest, signal)),
    copyQuest: (id, quest) => c.waits.run('start', async (signal) => copyOut(c, hero(c, id), quest, signal)),
    dropQuest: async (id, quest) => drop(c, hero(c, id), quest),
    unqueueQuest: async (id, quest) => { unqueue(c, (w) => w.h.id === id && w.q.id === quest, W.engine.unqueued, { human: true }); },
    bringBackQuest: async (id, quest) => bringBack(c, hero(c, id), quest),
    batchOf: (id, path) => batchOf(c, hero(c, id), path),
    checkAll: (id, quests, path, by, agreed) => c.waits.run('start', async (signal) => checkAll(c, hero(c, id), { ids: quests, path, by, agreed }, signal)),
    async stopAll(id) { stopAll(c, hero(c, id)); },
    resumeBatch: (id) => c.waits.run('start', async (signal) => resumeBatch(c, hero(c, id), signal)),
    forgetBatch: async (id) => forgetBatch(c, hero(c, id)),
    async checkQuest(id, quest, workPath, by, agreed) { check(c, hero(c, id), quest, workPath, by, agreed); },
    async trial(id, bet, tests, by, agreed) { startTrial(c, hero(c, id), bet, tests, by, agreed); },
    async guessTests(id) {
      const h = hero(c, id);
      const t = await c.waits.run('tests', (signal) => testsOf(bound(c, signal), h));
      const ms = h.trials.filter((x) => x.oneRunMs > 0).at(-1)?.oneRunMs;
      return { command: h.testCommand ?? t?.setup.command ?? null, install: t?.setup.install ?? null, guess: t?.setup.command ?? null, extra: t ? extraCommands(t.setup) : { always: [], own: [] }, seconds: ms ? Math.round(ms / 1000) : null, why: t?.setup.why ?? (t ? null : W.engine.noFolder) };
    },
    async disputeAttack(id, attackId) { dispute(c, hero(c, id), attackId); },
    spending: () => spending(c),
    setPrice: (host, model, price) => setPrice(c, host, model, price),
    saveAgain: () => saving.again(),
    async removeLeftovers() {
      await c.waits.run('cleanup', async (signal) => {
        try { for (const l of leftovers) if (!signal.aborted) await removeDir(l.path); } finally { await findLeftovers(); c.changed(); }
      });
    },
  };

  await findLeftovers();
  await agents.sync();
  void refreshRunners().catch((e: unknown) => { if (message(e) !== STOPPED) console.error(message(e)); });
  void refreshHeroes();
  void store.checkArchives(list, (h) => !closed && alive(h)).then(() => c.changed());
  for (const h of c.heroes.values()) goOn(h);
  const idle = async (): Promise<void> => { while (c.jobs.size > 0) await new Promise((r) => setTimeout(r, 20)); await Promise.allSettled(leaving.values()); await store.flush(); };
  let ended: Promise<void> | null = null;
  const end = async (): Promise<void> => {
    // Сначала перестаём отвечать агентам: иначе они спрашивали бы у того, что уже закрывается.
    await agents.close();
    unqueue(c, () => true, W.engine.closed, { later: true });
    for (const j of c.jobs.values()) j.stop.abort();
    apis.cancel();
    c.waits.close();
    closed = true;
    saving.stop();
    const quiet = refresher.stop();
    killAll();
    await Promise.race([Promise.all([idle(), quiet]), new Promise((r) => setTimeout(r, 3_000))]);
  };
  const close = (): Promise<void> => (ended ??= end().catch((e: unknown) => console.error('Остановка не удалась:', e)));
  return {
    api, idle,
    async language(language, over) {
      const unsaved = saving.why();
      if (over) {
        if (c.jobs.size > 0) return { over: false, why: LANGUAGE.busy };
        if (c.queue.length > 0) return { over: false, why: LANGUAGE.queued };
        if (unsaved !== null) return { over: false, why: LANGUAGE.unsaved(unsaved) };
        // Проверили и сразу заканчиваем: между ответом и закрытием агент мог бы сдать работу, и она пропала бы.
        await close();
      }
      try { await store.changeSettings(c.settings, { language }); c.changed(); return { over, why: null }; } catch (e) { return { over, why: explain(e) }; }
    },
    async close() {
      // Сбой при остановке не отменяет последнюю запись.
      await close();
      // Место могли освободить только что: последняя попытка до выхода.
      await saving.again();
      await store.flush();
      return saving.why();
    },
  };
}

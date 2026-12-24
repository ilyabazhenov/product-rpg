import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Hero, Source, Work } from '../contract/state.ts';
import type { EvidenceReader, Freshness } from '../core/evidence.ts';
import { isOwnCode, originalOf, textOf } from '../core/files.ts';
import { isPaper } from '../core/names.ts';
import { AGENT_MARK, QUEST_MARK } from '../core/quest.ts';
import type { Check, Evidence, Verdict } from '../core/types.ts';
import { compute, LEAK_CHECKS, LINK_CHECKS, LOOK, MODEL_CHECKS, NO_LOOK, NO_RULES, type Fact, type Net } from '../facts/index.ts';
import { dangers, inOrder, type Danger } from '../facts/danger.ts';
import { OfficeError, officeText } from '../facts/office.ts';
import { prepare, releasedYet, type Prepared } from '../facts/prepared.ts';
import { exists, inside, readText, removeDir } from '../platform/files.ts';
import type { Git } from '../platform/git.ts';
import { getJson, linkState, urlAnswers } from '../platform/net.ts';
import type { Github } from '../sources/github.ts';
import { dirtyFiles, headOf, isGit, lineTime, officeFiles, snapshotCommit, snapshotFolder, type Repo, type Snapshot } from '../sources/repo.ts';
import type { PromptInput } from './prompts.ts';

export interface Ground { git: Git; github: Github; dataDir: string }

export interface Part {
  source: Source;
  /** Папка части внутри снимка: '' — сам снимок. */
  sub: string;
  repo: Repo | null;
  snap: Snapshot;
  head: string | null;
  /** Снимок сделан с диска, а не из коммита. */
  fromDisk: boolean;
  /** Папка или репозиторий, откуда снимок. */
  snapFrom: string;
  /** Есть незакоммиченное, и оно попало в снимок. */
  dirty: boolean;
  /** Какие это файлы. Список снят вместе с кодом: в папке тем временем работают дальше. */
  edits: string[];
}

export interface Material {
  dir: string;
  parts: Part[];
  reader: EvidenceReader;
  fresh: Freshness;
  /** Чаты о продукте прочитаны и лежат в снимке. */
  chats: boolean;
  /** Видит ли программа выпуск. Не смотрели или прочитать не вышло — нет. */
  release?: { seen: boolean; repos: string[] } | null;
  /** Когда вышел последний выпуск. */
  releasedAt: string | null;
  /** Последние метки версий всех источников; null — не смотрели. */
  tag: string | null;
  /** Где программа точно нашла обращение к модели: «модели нет» от исполнителя тогда не принимаем. */
  models: string[];
  /** Места всех источников, где чужое значение может стать командой, запросом, разметкой или путём. */
  dangers(): Promise<Danger[]>;
  prompt(run: string): PromptInput;
  facts(checks: readonly Check[]): Promise<Map<string, Fact | null>>;
  /** Коммиты источников, по которым сделан снимок. */
  heads: Record<string, string>;
  /** Был ли выпуск: только GitHub и файлы проекта, без остальной подготовки. null — посмотреть не вышло. */
  released(): Promise<NonNullable<Hero['release']> | null>;
  dispose(): Promise<void>;
}

export const repoDir = (dataDir: string, heroId: string, sourceId: string): string => {
  if (![heroId, sourceId].every((x) => /^[a-z0-9-]{1,40}$/i.test(x))) throw new Error('Неверный номер источника');
  return join(dataDir, 'repos', `${heroId}-${sourceId}`);
};

const lastName = (s: Source): string => (s.kind === 'folder' ? s.path : s.repo).split('/').filter(Boolean).at(-1) ?? 'source';

/** Имена папок частей: у одного источника части нет, у нескольких — по имени папки. */
export function subdirs(sources: readonly Source[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const s of sources) {
    let name = lastName(s).replace(/[^\p{L}\p{N}._-]/gu, '-');
    for (let i = 2; used.has(name); i += 1) name = `${lastName(s)}-${i}`;
    used.add(name);
    out.set(s.id, sources.length > 1 ? name : '');
  }
  return out;
}

/** Где лежит история источника. */
export async function repoOf(g: Ground, heroId: string, s: Source, at?: { path: string; ref?: string }): Promise<Repo> {
  if (at) return { dir: at.path, git: await isGit(g.git, at.path), ref: at.ref ?? 'HEAD' };
  if (s.kind === 'folder') return { dir: s.path, git: await isGit(g.git, s.path), ref: 'HEAD' };
  return { dir: repoDir(g.dataDir, heroId, s.id), git: true, ref: s.branch ? `refs/heads/${s.branch}` : 'refs/prpg/head' };
}

const RANK: Record<Verdict, number> = { no: 0, unknown: 1, almost: 2, yes: 3, na: 4 };

const under = (sub: string, f: string): string => (sub ? `${sub}/${f}` : f);
const moved = (sub: string, e: Evidence): Evidence => (e.file && sub ? { ...e, file: under(sub, e.file) } : e);

/** Ответ по нескольким источникам: говорим обо всех, у кого он такой же, как у худшего. */
function together(got: readonly { f: Fact; sub: string }[]): Fact {
  const same = got.filter((g) => g.f.verdict === got[0]!.f.verdict);
  const open = got.filter((g) => g.f.verdict === 'no' || g.f.verdict === 'unknown');
  const gaps = open.length > 0 && open.every((g) => g.f.gaps) ? { gaps: open.flatMap((g) => g.f.gaps!.map((f) => under(g.sub, f))) } : {};
  return { verdict: same[0]!.f.verdict, why: same.map((g) => `${g.sub}: ${g.f.why}`).join(' '), evidence: same.flatMap((g) => g.f.evidence.map((e) => moved(g.sub, e))), ...gaps, ...(same.some((g) => g.f.offline) ? { offline: true } : {}) };
}

/** Работа, которую проверяем вместо последнего коммита: рабочая папка, рабочая копия или ветка. */
export interface WorkPlace { sourceId: string; path: string; ref?: string }

/** Где лежит работа: копия на диске или ветка в нашей копии репозитория. */
export const workPlace = (dataDir: string, heroId: string, w: Work): WorkPlace =>
  (w.kind === 'branch' ? { sourceId: w.sourceId, path: repoDir(dataDir, heroId, w.sourceId), ref: `refs/heads/${w.path.split('#')[1]!}` } : { sourceId: w.sourceId, path: w.path });

export interface MaterialOptions { net: boolean; /** Только расчёт: чаты, выпуски и сборки исполнителю не готовим. */ bare?: boolean; work?: WorkPlace; notes?: Record<string, string>; signal?: AbortSignal; now?: number }

const bareUrl = (u: string): string => u.trim().replace(/[).,;:!?\]}>'"`*_]+$/, '').replace(/\/$/, '');
async function urlsIn(dir: string, files: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const f of files) for (const m of ((await readText(join(dir, f))) ?? '').matchAll(/https:\/\/[^\s"'`<>\\]+/g)) {
    out.add(bareUrl(m[0]));
    // В Markdown адрес стоит в скобках, и за ними может идти текст.
    out.add(bareUrl(m[0].split(/[)\]]/)[0]!));
  }
  return out;
}

const UNREADABLE = /\.(key|pdf|odp|odt|ppt|doc|pages)$/i;

/** Текст слайдов и документов рядом с остальными файлами снимка. Возвращает, что прочитать не вышло. */
async function addTexts(g: Ground, repo: Repo, snap: Snapshot, base: string, signal?: AbortSignal): Promise<string[]> {
  const temp = await mkdtemp(join(base, 'o-'));
  const bad: string[] = snap.left.filter((f) => UNREADABLE.test(f)).map((f) => /\.key$/i.test(f) ? `${f} — если это презентация Keynote, сохраните её и как .pptx` : `${f} — такой вид программа не читает, нужен .pptx или .docx`);
  // Свой файл с именем нашего текста: его строкам поверили бы как пометкам программы. Убираем до извлечения: диск Mac не различает регистр.
  for (const f of snap.files.filter((x) => originalOf(x) !== x)) {
    await rm(join(snap.dir, f), { force: true });
    snap.files.splice(snap.files.indexOf(f), 1);
    bad.push(`${f} — имя занято под текст, который программа достаёт из файла; переименуйте его`);
  }
  try {
    for (const { file, path } of await officeFiles(g.git, repo, snap, temp)) {
      try {
        if (!path) throw new OfficeError('Файл больше 80 МБ, или таких файлов больше 30');
        signal?.throwIfAborted();
        const to = join(snap.dir, textOf(file));
        await mkdir(dirname(to), { recursive: true });
        await writeFile(to, await officeText(file, await readFile(path)));
        snap.files.push(textOf(file));
        snap.left = snap.left.filter((f) => f !== file);
      } catch (e) {
        signal?.throwIfAborted();
        // В чужой ошибке — полный путь на диске: наружу только свои слова.
        bad.push(`${file} — ${e instanceof OfficeError ? e.message : 'Прочитать не вышло'}`);
      }
    }
  } finally { await removeDir(temp); }
  return bad;
}

/** Текст одного файла слайдов или документа так, как его видел исполнитель; null — прочитать не вышло. */
export async function paperLines(g: Ground, repo: Repo, file: string): Promise<string[] | null> {
  const base = join(g.dataDir, 'snapshots');
  await mkdir(base, { recursive: true });
  const temp = await mkdtemp(join(base, 'o-'));
  try {
    const head = repo.git ? await headOf(g.git, repo) : null;
    const [got] = await officeFiles(g.git, repo, { dir: '', files: [], left: [file], commit: head?.hash ?? null, date: '' }, temp);
    return got?.path ? (await officeText(file, await readFile(got.path))).split('\n') : null;
  } catch { return null; } finally { await removeDir(temp); }
}

/** Код, каким он был в одну минуту: копия файлов и коммит, от которого дальше читаем историю. Проект после этого можно менять. */
export interface Frozen {
  dir: string;
  parts: Part[];
  /** Что прочитать не вышло, по источникам. */
  unread: Map<string, string[]>;
  dispose(): Promise<void>;
}

export interface FreezeOptions { work?: WorkPlace; /** Только папки: копию репозитория обновим, когда дойдёт до проверки. */ folders?: boolean; signal?: AbortSignal }

/** Снять код источников. Проект только читается. `was` — дополнить уже снятое. */
export async function freeze(g: Ground, hero: Hero, o: FreezeOptions, was?: Frozen): Promise<Frozen> {
  const base = join(g.dataDir, 'snapshots');
  await mkdir(base, { recursive: true });
  const dir = was?.dir ?? await mkdtemp(join(base, 's-'));
  const dispose = (): Promise<void> => removeDir(dir);
  try {
    const subs = subdirs(hero.sources);
    const parts: Part[] = [];
    const unread = new Map(was?.unread);
    for (const source of hero.sources) {
      if (o.signal?.aborted) throw new Error('Остановлено');
      const ready = was?.parts.find((p) => p.source.id === source.id);
      if (ready) { parts.push(ready); continue; }
      const work = o.work?.sourceId === source.id ? o.work : undefined;
      if (o.folders && source.kind !== 'folder' && !work) continue;
      const live = await repoOf(g, hero.id, source, work ? { path: work.path, ...(work.ref ? { ref: work.ref } : {}) } : undefined);
      if (source.kind === 'folder' && !work && !(await exists(source.path))) throw new Error(`Папки ${source.path} больше нет. Укажите новую на карточке героя`);
      const sub = subs.get(source.id)!;
      const to = join(dir, sub);
      const fromDisk = !live.git || (work !== undefined && !work.ref);
      // Историю читаем от этого коммита: сделанные позже к снимку не относятся.
      const head = live.git ? (await headOf(g.git, live))?.hash ?? null : null;
      const repo: Repo = head ? { ...live, ref: head } : live;
      const loose = async (): Promise<string[]> => (fromDisk && head ? dirtyFiles(g.git, repo.dir, head) : []);
      const early = await loose();
      const snap = fromDisk ? await snapshotFolder(g.git, repo.dir, repo.git, to) : await snapshotCommit(g.git, repo, to);
      // Только у них: договоры из папки приложения никуда не уходят.
      if (isPaper(hero.type)) unread.set(source.id, (await addTexts(g, repo, snap, base, o.signal)).map((f) => under(sub, f)));
      // Пока копировали, файл могли и поправить, и закоммитить: сомнительный считаем изменённым.
      const edits = [...new Set([...early, ...await loose()])];
      parts.push({
        source, sub, fromDisk, snapFrom: repo.dir, repo: repo.git ? repo : null, snap, head,
        dirty: edits.length > 0, edits,
      });
    }
    return { dir, parts, unread, dispose };
  } catch (e) { await dispose(); throw e; }
}

/** Снимок всех источников героя с подготовленными фактами. Проект только читается. `frozen` — код, снятый заранее: снимок переходит сюда. */
export async function gather(g: Ground, hero: Hero, o: MaterialOptions, frozen?: Frozen): Promise<Material> {
  const { dir, parts, unread: missed, dispose } = await freeze(g, hero, { ...(o.work ? { work: o.work } : {}), ...(o.signal ? { signal: o.signal } : {}) }, frozen);
  const now = o.now ?? Date.now();
  const net: Net | null = o.net ? { json: (u, b) => getJson(u, { ...(b === undefined ? {} : { body: b }), ...(o.signal ? { signal: o.signal } : {}) }), github: (p) => g.github.read(p, false, o.signal), link: (u) => linkState(u, o.signal) } : null;
  try {
    const unread = parts.flatMap((p) => missed.get(p.source.id) ?? []);
    if (parts.every((p) => p.snap.files.length === 0)) throw new Error(unread.length > 0 ? `Прочитать нечего. ${unread.slice(0, 3).join('; ')}` : 'В проекте нет файлов, которые можно изучить');
    const folders = hero.sources.flatMap((s) => (s.kind === 'folder' ? [s.path] : []));
    const github = [...new Set(hero.sources.flatMap((s) => (s.kind === 'repo' ? [s.repo] : s.remote ? [s.remote] : [])))];
    const input = (p: Part) => ({
      // Сборка лежит рядом с работой, а если там её нет — в папке продукта.
      builds: [...(p.fromDisk ? [p.snapFrom] : []), ...(p.source.kind === 'folder' ? [p.source.path] : [])],
      git: g.git, repo: p.repo ? { dir: p.repo.dir, ref: p.repo.ref } : null, dir: p.snap.dir, files: p.snap.files, left: p.snap.left, net, now, ...(o.signal ? { signal: o.signal } : {}),
    });
    const names: string[] = unread.slice(0, 20).map((f) => `не прочитано: ${f}`);
    const fresh: Freshness = {};
    const ready: Prepared[] = o.bare ? [] : await Promise.all(parts.map((p, i) => prepare(input(p), {
      folder: p.source.kind === 'folder' ? p.source.path : null,
      github: i === 0 ? github : [],
      repos: github,
      chats: i === 0 && hero.chats === true && folders.length > 0 ? { dirs: folders, exclude: QUEST_MARK, marks: [AGENT_MARK] } : null,
      ...(i === 0 && o.notes ? { notes: o.notes } : {}),
    })));
    // Версию называют метки: у части без меток её начало лишь прикинуто.
    let since: Prepared['version'];
    ready.forEach((r, i) => {
      names.push(...r.files.map((f) => under(parts[i]!.sub, f)));
      if (r.lastUi && (!fresh.ui || Date.parse(r.lastUi) > Date.parse(fresh.ui))) fresh.ui = r.lastUi;
      if (r.version && (!since || Number(r.version.tagged) > Number(since.tagged) || (r.version.tagged === since.tagged && Date.parse(r.version.at) > Date.parse(since.at)))) since = r.version;
      if (r.lastCode && (!fresh.code || Date.parse(r.lastCode) > Date.parse(fresh.code))) fresh.code = r.lastCode;
    });

    if (since) { const s = since as NonNullable<Prepared['version']>; fresh.version = s.at; if (!s.tagged) fresh.guessed = true; }
    // Даты нет хоть у одной части с моделью — свежесть замера не доказать.
    const ai = ready.flatMap((r) => (r.lastAi === undefined ? [] : [r.lastAi]));
    if (ai.length > 0 && !ai.includes(null)) fresh.ai = (ai as string[]).sort((a, b) => Date.parse(b) - Date.parse(a))[0]!;

    let urls: Promise<Set<string>> | null = null;
    const known = async (raw: string): Promise<boolean> => {
      urls ??= urlsIn(dir, [...parts.flatMap((p) => p.snap.files.map((f) => under(p.sub, f))), ...names]);
      const u = bareUrl(raw);
      return (await urls).has(u) || github.some((n) => new RegExp(`^https://github\\.com/${n.replaceAll('.', '\\.')}(/releases(/latest)?)?$`, 'i').test(u));
    };
    const cache = new Map<string, Promise<readonly string[] | null>>();
    const reader: EvidenceReader = {
      lines(file) {
        let p = cache.get(file);
        if (!p) { p = inside(dir, file).then(async (f) => (f ? (await readText(f))?.split('\n') ?? null : null)); cache.set(file, p); }
        return p;
      },
      async commitDate(hash) {
        for (const p of parts) {
          if (!p.repo) continue;
          const t = (await g.git.text(p.repo.dir, ['show', '-s', '--format=%cI', `${hash}^{commit}`]))?.trim();
          if (t) return t;
        }
        return null;
      },
      async writtenAt(file, line, count) {
        const p = parts.find((x) => x.repo && x.snap.files.some((f) => under(x.sub, f) === file));
        return p ? lineTime(g.git, p.repo!, p.fromDisk ? null : p.head, p.sub ? file.slice(p.sub.length + 1) : file, line, count, p.fromDisk ? join(dir, file) : undefined) : null;
      },
      // Адрес, которого в материале не было, не открываем: в него можно вписать чужое и так вынести наружу.
      urlAnswers: async (u) => o.net && await known(u) && await urlAnswers(u, o.signal),
    };

    const outOf = (list: readonly Pick<Prepared, 'release'>[]): NonNullable<Hero['release']> | null => {
      const looked = list.flatMap((r) => r.release ?? []);
      const seen = looked.some((r) => r.seen);
      return list.length > 0 && (seen || looked.length === list.length) ? { seen, repos: [...new Set(looked.flatMap((r) => r.repos))] } : null;
    };
    let map: Promise<Danger[]> | null = null;
    return {
      dangers: () => (map ??= Promise.all(parts.map(async (p) => (await dangers(input(p))).map((d) => ({ ...d, file: under(p.sub, d.file) })))).then((l) => inOrder(l.flat()))),
      ...(ready.length > 0 ? { release: outOf(ready) } : {}),
      releasedAt: ready.flatMap((r) => r.releasedAt ?? []).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null,
      tag: ready.some((r) => r.tag !== undefined) ? ready.map((r) => r.tag ?? '').join(' ').trim() : null,
      released: async () => outOf(await Promise.all(parts.map((p, i) => releasedYet(input(p), i === 0 ? github : [], github)))),
      dir, parts, reader, fresh, dispose, chats: ready.some((r) => r.chats), models: ready.flatMap((r, i) => r.models.map((f) => under(parts[i]!.sub, f))),
      heads: Object.fromEntries(parts.flatMap((p) => (p.head ? [[p.source.id, p.head]] : []))),
      prompt: (run) => ({
        hero: hero.name, run, ...(isPaper(hero.type) ? { paper: true } : {}), facts: names, today: new Date(now).toISOString().slice(0, 10), ...(fresh.ui ? { lastUi: fresh.ui } : {}), ...(fresh.code ? { lastCode: fresh.code } : {}), ...(fresh.ai ? { lastAi: fresh.ai } : {}), ...(fresh.version ? { version: fresh.version, ...(fresh.guessed ? { guessed: true } : {}) } : {}),
        parts: parts.map((p) => ({ name: lastName(p.source), dir: p.sub, note: p.snap.commit ? `коммит ${p.snap.commit.slice(0, 10)} от ${p.snap.date.slice(0, 10)}` : 'рабочая папка, вместе с незакоммиченным' })),
      }),
      async facts(checks) {
        const ids = checks.map((k) => k.id);
        // Источник без кода (например, только выпуски) отвечает лишь за секреты: иначе он портил бы ответы о коде.
        const withCode = parts.filter((p) => p.snap.files.some(isOwnCode));
        const main = withCode.length > 0 ? withCode : parts;
        // Модель могут звать из скриптов и держать отдельно от кода: её ищем во всех источниках. Кода нет нигде — судить не по чему.
        const ofModel = (id: string): boolean => (MODEL_CHECKS as readonly string[]).includes(id);
        const onPaper = (id: string): boolean => ([...LEAK_CHECKS, ...LINK_CHECKS] as readonly string[]).includes(id);
        const scope = (id: string): Part[] => (id === 'Б1' || id === LOOK || ofModel(id) || onPaper(id) ? parts : main);
        const all = await Promise.all(parts.map((p) => compute(ids.filter((id) => scope(id).includes(p)), input(p))));
        const out = new Map<string, Fact | null>();
        for (const id of ids) {
          // Сервер без экранов рядом с сайтом о виде не судит. Экранов нет нигде — решает исполнитель.
          const seen = id === LOOK ? all.filter((m) => m.get(id) !== NO_LOOK) : all;
          if (seen.length === 0) { out.set(id, null); continue; }
          // Правила могут лежать в одном источнике из нескольких: «файла нет» — ответ, только когда его нет нигде.
          const ruled = all.some((m, i) => main.includes(parts[i]!) && m.get(id) !== NO_RULES);
          const got = all.flatMap((m, i) => { const f = m.get(id); return f && f !== NO_LOOK && !(ruled && f === NO_RULES) ? [{ f, sub: parts[i]!.sub }] : []; }).sort((a, b) => RANK[a.f.verdict] - RANK[b.f.verdict]);
          const worst = got[0];
          // Об одной из частей расчёт судить не может: его «да» за остальные её не заменит, нужен исполнитель.
          if (ofModel(id) && withCode.length === 0) { out.set(id, null); continue; }
          if (worst?.f.verdict !== 'no' && all.some((m, i) => scope(id).includes(parts[i]!) && m.get(id) === null)) { out.set(id, null); continue; }
          // «Не подходит» от расчёта принимаем, только если оно есть в самой проверке.
          if (worst?.f.verdict === 'na' && !checks.find((k) => k.id === id)!.na) { out.set(id, { ...worst.f, verdict: 'unknown' }); continue; }
          out.set(id, !worst ? null : id === 'Б2' && got.length > 1 ? together(got) : { ...worst.f, evidence: worst.f.evidence.map((e) => moved(worst.sub, e)) });
        }
        return out;
      },
    };
  } catch (e) { await dispose(); throw e; }
}

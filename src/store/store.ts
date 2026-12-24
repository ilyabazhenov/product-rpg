import { readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { exists, readJson, removeDir, writeSafely } from '../platform/files.ts';
import { explain } from '../platform/trouble.ts';
import type { ApiLink, Hero, Quest, QuestState, Settings } from '../contract/state.ts';
import { savedChanges } from '../core/cause.ts';
import { savedPath } from '../core/path.ts';
import { about } from '../core/quest.ts';
import { BEASTS, HERO_TYPES, HUES, STAGES, type HeroType, type Stage } from '../core/types.ts';
import { savedUsage } from '../core/usage.ts';

/** 2 — у героя не-приложения есть ответы. Прежняя версия знает только проверки приложений и стёрла бы остальные, а так честно скажет, что файл новее. */
export const FORMAT = 2;
const formatOf = (h: Hero): number => (h.type !== 'app' && Object.keys(h.answers).length > 0 ? 2 : 1);
const ID = /^[a-z0-9-]{8,40}$/;
/** Черновик записи, которую оборвали: сам файл героя рядом цел. */
const CUT = /^[a-z0-9-]{8,40}\.json\.[0-9a-f-]{36}\.tmp$/;

const EMPTY: Pick<Hero, 'about' | 'summaries' | 'unreleased' | 'assessedAt' | 'assessedHeads' | 'runs' | 'changes' | 'path' | 'scenes' | 'tasks' | 'trials' | 'mayTeach' | 'readers' | 'chats' | 'testCommand' | 'testConsent' | 'testInstall' | 'usage' | 'left'> = {
  about: '', summaries: {}, unreleased: false, assessedAt: null, assessedHeads: {}, runs: [], changes: [], path: [], scenes: [], tasks: [], trials: [], mayTeach: false, readers: [], chats: null, testCommand: null, testConsent: null, testInstall: null, usage: null, left: null,
};
const LISTS = ['runs', 'changes', 'scenes', 'trials', 'readers'] as const;

const DEFAULTS: Settings = { version: 1, welcomed: false, last: null, net: true, updates: true, agents: false, agentsAll: false, agentsSubmit: false, apis: [] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const STATES: readonly QuestState[] = ['open', 'sent', 'checking', 'failed', 'done'];
const isWord = (v: unknown): v is string => typeof v === 'string' && v !== '';
const maybe = (v: unknown, type: 'string' | 'boolean'): boolean => v === undefined || typeof v === type;

function isTask(v: unknown): v is Quest {
  if (!isObj(v) || !isWord(v.id) || typeof v.text !== 'string' || !isObj(v.base) || !STATES.includes(v.state as QuestState) || !isObj(v.plan)) return false;
  const { plan: p, lesson: l } = v;
  return isWord(p.key) && isWord(p.title) && maybe(p.why, 'string') && Array.isArray(p.checks) && p.checks.length > 0 && p.checks.every(isWord) && Array.isArray(p.gains) && p.gains.every(isObj)
    && (v.openedAt === null || maybe(v.openedAt, 'string')) && maybe(v.reason, 'string') && maybe(v.attackId, 'string') && (l === undefined || (isObj(l) && isWord(l.teacher) && isWord(l.check))) && (v.gaps === undefined || isObj(v.gaps));
}
/** Отметка агента держит пределы запусков. Испорченную не выбрасываем вместе с заданием, а считаем проверку остановленной: дальше сдаёт человек. */
function savedAgent(v: unknown): Pick<Quest, 'agent' | 'stopped'> {
  if (v === undefined) return {};
  if (isObj(v) && isWord(v.name) && Number.isInteger(v.runs) && (v.runs as number) >= 0) return { agent: { name: v.name, runs: v.runs as number, ...(v.sent === true ? { sent: true } : {}) } };
  return { agent: { name: isObj(v) && isWord(v.name) ? v.name : '?', runs: 1 }, stopped: true };
}

/** Задания из файла. Негодная запись выпадает одна. Прежняя версия хранила одно задание в `quest`; открытое без правок взятым не было. */
function savedTasks(tasks: unknown, quest: unknown): Quest[] {
  let out: Quest[] = [];
  for (const q of [...(Array.isArray(tasks) ? (tasks as unknown[]) : []), quest]) {
    if (!isTask(q) || (q.state === 'open' && q.edited !== true)) continue;
    // Засчитанное уступает такому же, взятому заново в прежней версии.
    if (q.state !== 'done') out = out.filter((x) => x.state !== 'done' || about(x) !== about(q));
    if (!out.some((x) => x.id === q.id || about(x) === about(q))) out.push({ ...q, openedAt: q.openedAt ?? null, ...savedAgent(q.agent) });
  }
  return out;
}

/** Файл из будущей версии не читаем и не перезаписываем. */
export class NewerFormat extends Error {}

function readHero(v: unknown, id: string): Hero | null {
  if (!isObj(v) || v.id !== id || !Array.isArray(v.sources) || !isObj(v.answers)) return null;
  if (typeof v.version === 'number' && v.version > FORMAT) throw new NewerFormat(`Герой ${String(v.name)} сохранён более новой версией ProductRPG`);
  if (LISTS.some((k) => v[k] !== undefined && !Array.isArray(v[k])) || typeof v.name !== 'string' || typeof v.createdAt !== 'string' || !HERO_TYPES.includes(v.type as HeroType)) return null;
  // Поля, которых не было в прежнем файле, берём пустыми.
  const { quest, ...rest } = v;
  const h: Hero = { ...structuredClone(EMPTY), ...(rest as unknown as Hero), version: 1, stage: STAGES.includes(v.stage as Stage) ? v.stage as Stage : 'all', tasks: savedTasks(v.tasks, quest), usage: savedUsage(v.usage), changes: savedChanges(v.changes), path: savedPath(v.path) };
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
  private readonly dir: string;

  constructor(dir: string) { this.dir = dir; }

  private file(id: string): string {
    if (!ID.test(id)) throw new Error('Неверный номер героя');
    return join(this.dir, 'heroes', `${id}.json`);
  }

  private inLine<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async heroes(): Promise<Hero[]> {
    const names = await readdir(join(this.dir, 'heroes')).catch((e: unknown) => {
      // Папки ещё нет — это первый запуск. Остальное — беда: без объяснения герои выглядели бы пропавшими.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.problems.push(explain(e).replace(/ и повторите$/, '. Потом откройте ProductRPG заново'));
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
        const hero = readHero(await readJson(this.file(id)), id) ?? readHero(await readJson(`${this.file(id)}.bak`), id);
        if (hero) out.push(hero);
        else this.problems.push(`Не прочитан файл ${this.file(id)}`);
      } catch (e) { this.problems.push(explain(e)); }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  saveHero(hero: Hero): Promise<void> {
    const text = textOf(hero);
    return this.inLine(() => writeSafely(this.file(hero.id), text));
  }

  /** Удалённый герой уходит в `removed`: отмена возвращает его целиком. Берём его из памяти: на диске он мог отстать, если запись не удалась. */
  removeHero(hero: Hero): Promise<void> {
    const { id } = hero;
    const text = textOf(hero);
    return this.inLine(async () => {
      const to = join(this.dir, 'removed', `${id}.json`);
      await writeSafely(to, text);
      await removeDir(this.file(id));
      await removeDir(`${this.file(id)}.bak`);
    });
  }

  restoreHero(id: string): Promise<Hero | null> {
    return this.inLine(async () => {
      const from = join(this.dir, 'removed', `${id}.json`);
      const target = this.file(id);
      if (!(await exists(from))) return null;
      await rename(from, target);
      return readHero(await readJson(target), id);
    });
  }

  async settings(): Promise<Settings> {
    const path = join(this.dir, 'settings.json');
    const v = (await readJson(path)) ?? (await readJson(`${path}.bak`));
    const s: Settings = isObj(v) ? { ...DEFAULTS, ...(v as Partial<Settings>) } : { ...DEFAULTS };
    const whole = (a: unknown): a is ApiLink => isObj(a) && typeof a.id === 'string' && /^api-[a-z0-9]{4,20}$/.test(a.id) && [a.name, a.url, a.model].every((x) => typeof x === 'string' && x !== '');
    // Доступ открываем только по точному «да»: испорченная запись его не включит.
    return { ...s, agents: s.agents === true, agentsAll: s.agents === true && s.agentsAll === true, agentsSubmit: s.agents === true && s.agentsSubmit === true, apis: Array.isArray(s.apis) ? s.apis.filter(whole) : [] };
  }

  saveSettings(s: Settings): Promise<void> {
    return this.inLine(() => writeSafely(join(this.dir, 'settings.json'), JSON.stringify(s, null, 1)));
  }

  /** Поменять и записать одним делом: не записалось — не действует. Иначе на экране «выключено», а программа уже ходит в сеть. */
  changeSettings(s: Settings, change: Partial<Settings>): Promise<void> {
    return this.inLine(async () => {
      const before = Object.fromEntries((Object.keys(change) as (keyof Settings)[]).map((k) => [k, s[k]]));
      Object.assign(s, change);
      try { await writeSafely(join(this.dir, 'settings.json'), JSON.stringify(s, null, 1)); } catch (e) { Object.assign(s, before); throw e; }
    });
  }

  /** Дождаться записей перед выходом. */
  async flush(): Promise<void> { await this.queue; }
}

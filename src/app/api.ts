import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { STOPPED, type ApiWork } from '../contract/api.ts';
import type { ApiLink, RunnerView } from '../contract/state.ts';
import type { ApiId } from '../core/types.ts';
import { removeDir } from '../platform/files.ts';
import { serviceUrl } from '../platform/http.ts';
import { until } from '../platform/until.ts';
import { createApi } from '../runners/api.ts';
import { listModels, type ApiModel } from '../runners/apiWire.ts';
import { OWN_EFFORT, RunnerError, type Runner } from '../runners/types.ts';
import type { Ctx } from './context.ts';

/** Где лежат ключи: шифрует их главный процесс, сценарии хранилища не видят. */
export interface Keys { get(id: string): Promise<string | null>; set(id: string, value: string): Promise<void>; remove(id: string): Promise<void> }

/** Только на время работы: для проверок без окна. */
export function memoryKeys(): Keys {
  const m = new Map<string, string>();
  return { get: async (id) => m.get(id) ?? null, set: async (id, v) => { m.set(id, v); }, remove: async (id) => { m.delete(id); } };
}

const PROBE_MS = 3 * 60_000;
/** Сколько ждём Связку ключей: Mac может спрашивать у человека пароль. */
const KEY_MS = 2 * 60_000;
/** Дольше этого без отмены не ждём. */
const SOON_MS = 1_500;
/** Сколько после отмены ждём, пока запись ключа уберётся. */
const CLEAN_MS = 1_000;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function cleanKey(v: unknown): string {
  const key = text(v, 1000).replace(/^Bearer\s+/i, '');
  // Лишний знак в заголовке — и запрос упал бы с непонятной ошибкой.
  if (!/^[\x21-\x7e]*$/.test(key)) throw new Error('В ключе лишние знаки: скопируйте его ещё раз');
  return key;
}

export interface Apis {
  /** Исполнители сохранённых подключений. */
  load(): void;
  view(id: ApiId, signal?: AbortSignal): Promise<RunnerView>;
  models(url: string, key: string): Promise<{ url: string; models: { id: string; name: string }[] | null }>;
  add(d: { name: string; url: string; key: string; model: string }): Promise<ApiId>;
  setKey(id: ApiId, key: string): Promise<void>;
  remove(id: ApiId): Promise<void>;
  cancel(work?: ApiWork): void;
}

export function createApis(c: Ctx, keys: Keys): Apis {
  /** Идущая работа: по одной каждого вида. Поиск моделей в одной форме не обрывает пробу ключа в другой. */
  const going = new Map<ApiWork, AbortController>();

  /** Ключ хранится вместе с адресом: подменили адрес в настройках — ключ туда не уйдёт. */
  const keyOf = async (l: ApiLink): Promise<string | null> => {
    const v = await keys.get(l.id).then((s) => (s === null ? null : JSON.parse(s) as { url?: unknown; key?: unknown }), () => null);
    return v && v.url === l.url && typeof v.key === 'string' ? v.key : null;
  };
  const runner = (l: ApiLink, key = (): Promise<string | null> => keyOf(l)): Runner => createApi({ id: l.id, name: l.name, url: l.url, model: l.model, needsKey: l.key, key, late: () => { if (c.runners.has(l.id)) void show(l.id).catch(() => undefined); } });
  const linkOf = (id: ApiId): ApiLink => {
    const l = c.settings.apis.find((x) => x.id === id && !x.removed);
    if (!l) throw new Error('Такого подключения уже нет');
    return l;
  };
  const view = async (id: ApiId, signal?: AbortSignal): Promise<RunnerView> => { const l = linkOf(id); return { ...(await c.runners.get(id)!.status(signal)), name: l.name, vendor: l.name }; };
  const free = (id: ApiId): void => { if ([...c.jobs.values()].some((j) => j.view.by?.runner === id)) throw new Error('Эта модель сейчас работает: дождитесь конца или остановите'); };

  /** Настоящий вопрос на пробном файле: ключ, модель и её умение читать файлы проверяются разом. Кода пользователя здесь нет. */
  async function probe(l: ApiLink, key: string, signal: AbortSignal): Promise<void> {
    const base = join(c.dataDir, 'snapshots');
    await mkdir(base, { recursive: true });
    const dir = await mkdtemp(join(base, 'probe-'));
    const word = randomBytes(4).toString('hex');
    try {
      await writeFile(join(dir, 'note.txt'), `Слово для проверки: ${word}\n`);
      const r = await runner(l, async () => key).ask({
        dir, system: 'Это короткая проверка подключения.', prompt: 'В рабочей папке лежит файл note.txt. Прочитай его и верни слово для проверки в поле word.', model: l.model, effort: OWN_EFFORT, timeoutMs: PROBE_MS, signal,
        schema: { type: 'object', additionalProperties: false, required: ['word'], properties: { word: { type: 'string' } } },
      });
      if (!String((r.json as { word: string }).word).includes(word)) throw new RunnerError('format', '');
    } catch (e) {
      if (e instanceof RunnerError && e.kind === 'format') throw new Error(`${l.model} отвечает, но прочитать пробный файл не смогла. Для оценки она не подойдёт, выберите другую`);
      if (e instanceof RunnerError && e.kind === 'timeout') throw new Error(`${l.model} не ответила за три минуты`);
      throw e;
    } finally {
      await removeDir(dir);
    }
    alive(signal);
  }
  const alive = (signal: AbortSignal): void => { if (signal.aborted) throw new Error(STOPPED); };
  /** Записать ключ, но не ждать Связку ключей вечно. Отменили или не дождались — опоздавшую запись возвращаем как было. */
  async function keep(id: ApiId, value: string, signal: AbortSignal): Promise<void> {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(KEY_MS)]);
    let undo: (() => Promise<void>) | null = null;
    try {
      const was = await until(keys.get(id), limit);
      const done = keys.set(id, value);
      undo = () => done.then(() => (was === null ? keys.remove(id) : keys.set(id, was)));
      await until(done, limit);
      alive(signal);
    } catch (e) {
      await Promise.race([undo?.().catch(() => undefined), new Promise((ok) => setTimeout(ok, CLEAN_MS))]);
      alive(signal);
      throw limit.aborted ? new Error('Связка ключей Mac не ответила. Разрешите доступ и попробуйте снова') : e;
    }
  }
  /** Отменить можно до самого сохранения. */
  async function trying<T>(work: ApiWork, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
    going.get(work)?.abort();
    const stop = new AbortController();
    going.set(work, stop);
    try { return await job(stop.signal); } finally { if (going.get(work) === stop) going.delete(work); }
  }
  /** Всё уже сделано, осталось то, что отменять поздно: ждём недолго, дальше оно закончится само. */
  const soon = async (job: Promise<unknown>): Promise<void> => {
    let timer: NodeJS.Timeout | undefined;
    job.catch(() => undefined);
    try { await Promise.race([job, new Promise((ok) => { timer = setTimeout(ok, SOON_MS); })]); } finally { clearTimeout(timer); }
  };
  const save = async (): Promise<void> => { await c.store.saveSettings(c.settings); c.changed(); };
  const show = async (id: ApiId): Promise<void> => {
    const v = await view(id);
    c.runnerViews = c.runnerViews.some((x) => x.id === id) ? c.runnerViews.map((x) => (x.id === id ? v : x)) : [...c.runnerViews, v];
    c.changed();
  };

  return {
    load() { for (const l of c.settings.apis) if (!l.removed) c.runners.set(l.id, runner(l)); else void keys.remove(l.id).catch(() => undefined); },
    view,
    models: (raw, rawKey) => trying('models', async (signal) => {
      const url = serviceUrl(raw);
      const key = cleanKey(rawKey) || null;
      const name = new URL(url).host;
      let first: Error | null = null;
      // Адрес часто дают без /v1: пробуем и так.
      for (const u of /\/v\d+[a-z]*(\/|$)/.test(url) ? [url] : [url, `${url}/v1`]) {
        let list: ApiModel[] | null = null;
        try { list = await listModels({ name, url: u, key }, AbortSignal.any([signal, AbortSignal.timeout(20_000)])); } catch (e) {
          alive(signal);
          first ??= e as Error;
          if (e instanceof RunnerError && e.kind === 'login') throw e;
        }
        if (list) return { url: u, models: list.map((m) => ({ id: m.id, name: m.name })) };
      }
      if (first) throw first;
      return { url, models: null };
    }),
    async add(d) {
      const url = serviceUrl(d.url);
      const key = cleanKey(d.key);
      const model = text(d.model, 200);
      const wanted = text(d.name, 40) || new URL(url).host;
      if (!model) throw new Error('Выберите модель');
      const names = new Set([...c.runnerViews.map((v) => v.name), ...c.settings.apis.filter((a) => !a.removed).map((a) => a.name)]);
      let name = wanted;
      for (let i = 2; names.has(name); i += 1) name = `${wanted} ${i}`;
      const l: ApiLink = { id: `api-${randomBytes(5).toString('hex')}`, name, url, model, key: key !== '' };
      await trying('probe', async (signal) => {
        await probe(l, key, signal);
        if (key) await keep(l.id, JSON.stringify({ url, key }), signal);
        alive(signal);
      });
      c.settings.apis = [...c.settings.apis, l];
      c.runners.set(l.id, runner(l));
      await save();
      await soon(show(l.id));
      return l.id;
    },
    async setKey(id, raw) {
      const l = linkOf(id);
      const key = cleanKey(raw);
      if (!key) throw new Error('Вставьте ключ');
      await trying('probe', async (signal) => {
        await probe({ ...l, key: true }, key, signal);
        await keep(id, JSON.stringify({ url: l.url, key }), signal);
      });
      const now = { ...linkOf(id), key: true };
      c.settings.apis = c.settings.apis.map((x) => (x.id === id ? now : x));
      c.runners.set(id, runner(now));
      await save();
      await soon(show(id));
    },
    async remove(id) {
      linkOf(id);
      free(id);
      // Очередь к Связке ключей может стоять. Не дождались — ключ уберётся следом, а закрыли программу раньше — при следующем запуске.
      await soon(keys.remove(id));
      c.runners.delete(id);
      c.runnerViews = c.runnerViews.filter((v) => v.id !== id);
      c.settings.apis = c.settings.apis.map((x) => (x.id === id ? { ...x, removed: true } : x));
      if (c.settings.last?.runner === id) c.settings.last = null;
      await save();
    },
    cancel(work) { for (const [w, stop] of going) if (!work || w === work) stop.abort(); },
  };
}

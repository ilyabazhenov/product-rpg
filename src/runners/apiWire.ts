import { events, send } from '../platform/http.ts';
import { untilOf } from './failure.ts';
import { count, NO_USAGE, RunnerError, type Usage } from './types.ts';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parse = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };

export interface Link { name: string; url: string; key: string | null }
export interface ToolCall { id: string; name: string; args: string }
export type Message = Record<string, unknown> & { role: string };
/** Ход модели: сообщение, каким его надо вернуть ей в следующем запросе, и то, что в нём есть. */
export interface Turn { message: Message; text: string; calls: ToolCall[]; finish: string | null; model: string | null; input: number; output: number }

/** Разговор не поместился в окно модели: его можно сократить и повторить. */
export class Overflow extends Error {}
/** Сервис не знает `stream_options`: повторяем без него. */
export class NoStreamOptions extends Error {}
/** Сбой, который может пройти сам. */
class Passing extends Error { constructor(readonly error: RunnerError, readonly wait: number | null = null) { super(error.message); } }

/** Сколько ждём сами; дольше просят — это уже исчерпанный лимит. */
const PATIENCE = 60_000;
const PAUSES: readonly number[] = [2_000, 5_000, 15_000, 30_000];
/** Столько лишних попыток даём, когда сервис говорит «слишком часто». */
const CROWD = 4;

/** Разговоры получают отказ вместе: без разброса они вместе бы и повторяли. */
const spread = (ms: number): number => ms * (1 + Math.random() / 2);

const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((ok, no) => {
  const stop = (): void => { clearTimeout(t); no(signal.reason as Error); };
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
});

/** Текст ошибки сервиса, без ключа: некоторые возвращают его в ответе. */
function reason(raw: string, key: string | null): string {
  const j = parse(raw);
  const e = isObj(j) ? j.error ?? j.message ?? j.detail : undefined;
  const text = typeof e === 'string' ? e : isObj(e) && typeof e.message === 'string' ? e.message : raw;
  const said = `${text}${isObj(e) && typeof e.code === 'string' ? ` (${e.code})` : ''}`;
  // Сначала убираем ключ, потом обрезаем: иначе на границе осталось бы его начало.
  return (key ? said.replaceAll(key, '…') : said).replace(/\bsk-[\w*.-]{6,}/g, '…').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** Ответ сервиса с ошибкой → что случилось для пользователя. */
export function refusal(link: Link, status: number, raw: string, model: string, after: number | null = null): Error {
  const text = reason(raw, link.key);
  const tail = text ? `: ${text}` : '';
  if (status === 402 || /insufficient[_ ](quota|balance|credits?|funds)|out of credits/i.test(text)) return new RunnerError('limit', `На счёте ${link.name} закончились деньги`);
  if (status === 401) return new RunnerError('login', `${link.name} не принял ключ`);
  if (status === 429) {
    const until = after !== null && after > PATIENCE ? new Date(Date.now() + after).toISOString() : untilOf(text);
    const e = new RunnerError('limit', `Лимит ${link.name} исчерпан`, until);
    return until ? e : new Passing(e, after);
  }
  if (status >= 300 && status < 400) return new RunnerError('setup', `${link.name} переадресует на другой адрес. Укажите точный адрес сервиса`);
  // Раньше 5xx: свои серверы так отвечают и на переполненное окно.
  if (/context.{0,20}(length|window|size)|maximum context|too many tokens|prompt is too long|exceeds?.{0,40}tokens|n_ctx/i.test(text) || status === 413) return new Overflow(text);
  if (status === 408 || status >= 500) return new Passing(new RunnerError('failed', `${link.name} не справился с запросом (${status}). Подождите несколько минут и повторите или выберите другую модель${tail && `. Сервис ответил${tail}`}`), after);
  if (/stream_options/.test(text)) return new NoStreamOptions(text);
  if (/reasoning[_ .]?effort|thinking.{0,20}level/i.test(text)) return new RunnerError('setup', `Модель ${model} не принимает это усилие. Выберите «Как у модели»`);
  if (/not a chat model|only supported in|not support.{0,20}chat/i.test(text)) return new RunnerError('setup', `Модель ${model} не для разговора. Выберите другую`);
  if (/tool use|tools?\b.{0,40}(support|enabled)|support.{0,30}\b(tools?|function)/i.test(text)) return new RunnerError('setup', `Модель ${model} не умеет читать файлы через инструменты. Выберите другую${tail}`);
  if (/model/i.test(text) && (status === 404 || /not (found|exist)|does ?n.t exist|unknown|invalid model|no such/i.test(text))) return new RunnerError('setup', `У ${link.name} нет модели ${model}`);
  if (status === 403) return new RunnerError('login', `${link.name} не пускает. Проверьте, что ключу доступна модель ${model}${tail && `. Сервис ответил${tail}`}`);
  if (status === 404) return new RunnerError('setup', `По адресу ${link.url} нет сервиса, совместимого с OpenAI`);
  return new RunnerError('failed', `${link.name} отклонил запрос (${status}). Проверьте модель и адрес в «Настройки → Исполнители» или выберите другого исполнителя${tail && `. Сервис ответил${tail}`}`);
}

/** Приходят целиком, а не кусками. */
const WHOLE = new Set(['id', 'type', 'role', 'name', 'index', 'format', 'signature']);

/** Кусок ответа поверх собранного: строки продолжаются, списки сшиваются по номеру, незнакомые поля остаются. */
export function grow(to: Record<string, unknown>, part: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(part)) {
    // Имена полей присылает сервис: через эти он достал бы до общего предка всех объектов процесса.
    if (v === null || v === undefined || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const was = to[k];
    if (Array.isArray(v)) {
      const list = (Array.isArray(was) ? was : (to[k] = [])) as unknown[];
      for (const x of v as unknown[]) {
        if (!isObj(x)) { list.push(x); continue; }
        // Без номера новую часть узнаём по новому имени, а под одним номером иногда шлют и разные вызовы: так отвечают некоторые сервисы.
        const begins = isObj(x.function) && Boolean(x.function.name) && Boolean(x.id);
        const same = list.filter(isObj).findLast((y) => (x.index !== undefined ? y.index === x.index && !(begins && y.id && y.id !== x.id) : x.id !== undefined ? y.id === x.id : y === list.at(-1)));
        if (same) grow(same, x);
        else { const fresh = {}; grow(fresh, x); list.push(fresh); }
      }
    } else if (isObj(v)) grow((isObj(was) ? was : (to[k] = {})) as Record<string, unknown>, v);
    else if (typeof v === 'string' && typeof was === 'string') to[k] = WHOLE.has(k) ? v || was : was + v;
    else to[k] = v;
  }
}

/** Сообщение, каким его вернём модели: без пустого и служебного, с её мыслями и подписями. */
function settle(raw: Record<string, unknown>, salt: string): { message: Message; calls: ToolCall[]; text: string } {
  const calls: ToolCall[] = [];
  const tools = (Array.isArray(raw.tool_calls) ? raw.tool_calls : []).filter(isObj).flatMap((c, i) => {
    const f = isObj(c.function) ? c.function : {};
    if (typeof f.name !== 'string' || !f.name) return [];
    const { index: _, ...rest } = c;
    const id = typeof c.id === 'string' && c.id ? c.id : `call_${salt}_${i}`;
    const args = typeof f.arguments === 'string' ? f.arguments : JSON.stringify(f.arguments ?? {});
    calls.push({ id, name: f.name, args });
    // Оборванные аргументы сервис в истории не примет.
    return [{ ...rest, id, type: 'function', function: { ...f, arguments: isObj(parse(args)) ? args : '{}' } }];
  });
  // Содержимое бывает и списком частей: мысли отдельно, текст отдельно.
  const parts = Array.isArray(raw.content) ? raw.content.filter(isObj) : null;
  const text = parts ? parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('') : typeof raw.content === 'string' ? raw.content : '';
  const rest = Object.fromEntries(Object.entries(raw).filter(([k, v]) => k !== 'tool_calls' && (v !== '' || k === 'reasoning_content') && !(Array.isArray(v) && v.length === 0)));
  return { calls, text, message: { ...rest, role: 'assistant', content: parts?.length ? parts : text || (tools.length ? null : ''), ...(tools.length ? { tool_calls: tools } : {}) } };
}

/** Токены из кэша: у OpenAI и OpenRouter внутри `prompt_tokens_details`, у DeepSeek своим полем. */
function cachedOf(u: Record<string, unknown>): number | null {
  const inner = isObj(u.prompt_tokens_details) ? u.prompt_tokens_details.cached_tokens : undefined;
  return count(inner) ?? count(u.prompt_cache_hit_tokens);
}

async function once(link: Link, body: Record<string, unknown>, signal: AbortSignal, salt: string, pay: (u: Usage) => void): Promise<Turn> {
  const model = String(body.model);
  const lost = (): Passing => new Passing(new RunnerError('failed', `Нет связи с ${link.name}. Проверьте интернет и повторите`));
  const raw: Record<string, unknown> = {};
  const t = { finish: null as string | null, model: null as string | null, input: 0, output: 0 };
  let usage: Usage = NO_USAGE;
  let any = false;
  const take = (v: unknown): void => {
    if (!isObj(v)) return;
    if (v.error) throw refusal(link, isObj(v.error) && typeof v.error.code === 'number' && v.error.code >= 400 ? v.error.code : 500, JSON.stringify(v), model);
    if (typeof v.model === 'string' && v.model) t.model = v.model;
    if (isObj(v.usage)) { t.input = count(v.usage.prompt_tokens) ?? 0; t.output = count(v.usage.completion_tokens) ?? 0; usage = { input: t.input, output: t.output, usd: count(v.usage.cost), turns: null, cached: cachedOf(v.usage) }; }
    const c = Array.isArray(v.choices) ? (v.choices as unknown[]).find(isObj) : undefined;
    if (!c) return;
    const part = isObj(c.delta) ? c.delta : c.message;
    if (isObj(part)) { any = true; grow(raw, part); }
    if (typeof c.finish_reason === 'string') t.finish = c.finish_reason;
  };
  try {
    const r = await send(`${link.url}/chat/completions`, { key: link.key, body, signal });
    if (r.status !== 200) throw refusal(link, r.status, await r.res.text().catch(() => ''), model, r.retryAfter);
    // Потока не умеет — ответил сразу целиком.
    if (/application\/json/i.test(r.res.headers.get('content-type') ?? '')) { take(await r.res.json()); t.finish ??= 'stop'; }
    else if (r.res.body) for await (const e of events(r.res.body)) { if (e === '[DONE]') { t.finish ??= 'stop'; break; } take(parse(e)); }
  } catch (e) {
    if (signal.aborted || e instanceof RunnerError || e instanceof Passing || e instanceof Overflow || e instanceof NoStreamOptions) throw e;
    throw lost();
  }
  // Поток оборвался на полуслове: половина ответа хуже повтора.
  if (!any || t.finish === null) throw lost();
  // Ответ, который мы сейчас отвергнем, сервис тоже посчитал.
  pay({ ...usage, turns: 1 });
  if (t.finish === 'insufficient_system_resource' || t.finish === 'error') throw new Passing(new RunnerError('failed', `${link.name} перегружен и прервал ответ. Подождите несколько минут и повторите`));
  if (t.finish === 'content_filter') throw new RunnerError('failed', `${link.name} остановил ответ: сработал его фильтр содержимого. Выберите другую модель`);
  return { ...settle(raw, salt), ...t };
}

/** Один ход модели. Что проходит само — перегрузка, обрыв — повторяем. `pay` узнаёт расход каждого ответа, и отвергнутого. */
export async function turn(link: Link, body: Record<string, unknown>, signal: AbortSignal, salt: string, pay: (u: Usage) => void, pauses: readonly number[] = PAUSES): Promise<Turn> {
  for (let i = 0; ; i += 1) {
    try { return await once(link, body, signal, salt, pay); } catch (e) {
      if (!(e instanceof Passing)) throw e;
      // «Слишком часто» проходит, когда закончат соседние разговоры: ждём дольше, чем при сбое.
      const pause = pauses[i] ?? (e.error.kind === 'limit' && i < pauses.length + CROWD ? pauses.at(-1) : undefined);
      if (pause === undefined) throw e.error;
      await sleep(Math.min(PATIENCE, Math.max(e.wait ?? 0, spread(pause))), signal);
    }
  }
}

export interface ApiModel { id: string; name: string; /** Окно в токенах, если сервис его назвал. */ window: number | null; efforts: string[] | null }

/** Модели сервиса; null — списка он не отдаёт. */
export async function listModels(link: Link, signal: AbortSignal): Promise<ApiModel[] | null> {
  let r;
  try { r = await send(`${link.url}/models`, { key: link.key, signal }); } catch { throw new RunnerError('failed', `Нет связи с ${link.name}. Проверьте интернет и адрес сервиса`); }
  if (r.status === 401 || r.status === 403) throw refusal(link, r.status, await r.res.text().catch(() => ''), '');
  if (r.status === 429 || r.status >= 500) throw new RunnerError('failed', `${link.name} сейчас не отвечает (${r.status}). Подождите несколько минут и повторите`);
  const j = r.status === 200 ? parse(await r.res.text().catch(() => '')) : undefined;
  const list = isObj(j) && Array.isArray(j.data) ? j.data : Array.isArray(j) ? j : null;
  return list && (list as unknown[]).filter(isObj).filter((m) => typeof m.id === 'string' && m.id).map((m) => {
    const window = [m.context_window, m.context_length, m.max_model_len, m.max_context_length].find((x) => typeof x === 'number' && x > 0);
    const levels = isObj(m.effort) && Array.isArray(m.effort.supported_levels) ? (m.effort.supported_levels as unknown[]).filter((x): x is string => typeof x === 'string' && /^[a-z]{2,12}$/.test(x)) : null;
    return { id: m.id as string, name: typeof m.name === 'string' && m.name ? m.name : m.id as string, window: typeof window === 'number' ? window : null, efforts: levels?.length ? levels : null };
  });
}

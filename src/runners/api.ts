import type { ApiId } from '../core/types.ts';
import { isOwn, serviceUrl } from '../platform/http.ts';
import { ANSWER, createReader, fit, jsonIn, READ_TOOLS } from './apiTools.ts';
import { listModels, NoStreamOptions, Overflow, turn, type ApiModel, type Link, type Message, type Turn } from './apiWire.ts';
import { addUsage, AT_ONCE, NO_USAGE, OWN_EFFORT, RunnerError, type Ask, type ModelOption, type Reply, type Runner, type RunnerStatus, type Usage } from './types.ts';

export interface ApiOptions {
  id: ApiId;
  name: string;
  url: string;
  /** Модель, с которой подключали: она первая в списке. */
  model: string;
  /** Нужен ли ключ: своей модели на этом Mac он ни к чему. */
  needsKey: boolean;
  key(): Promise<string | null>;
  /** Ключ отдали, когда состояние уже показано без него: пора узнать его заново. */
  late?(): void;
  /** Паузы между повторами — для тестов. */
  pauses?: readonly number[];
  /** Сколько ждём ключ, когда узнаём состояние, — для тестов. */
  patience?: number;
  /** Сколько ходов даём модели до просьбы закончить — для тестов. */
  turns?: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parse = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };

const HOW = `Как работать: у тебя есть инструменты list_files, search и read_file, они читают только этот снимок. Прочитай всё, что нужно для точного ответа; за один ход можно вызвать несколько инструментов. Других возможностей нет.
Когда закончишь, сдай весь ответ одним вызовом инструмента ${ANSWER}. Обычным текстом не отвечай.`;
const CLOSE = `Время на чтение вышло. Сдай ответ сейчас одним вызовом ${ANSWER}. Чего не успел проверить, отметь как неизвестное.`;
const GONE = '[Этот результат убран, чтобы освободить место. Понадобится — прочитай ещё раз]';

/** Облачный сервис держит все характеристики сразу: оценка идёт столько, сколько самая долгая из них. */
const CLOUD_AT_ONCE = 11;
const TURNS = 90;
/** Сколько раз прощаем ответ не по форме внутри одного вопроса. */
const SLIPS = 3;
/** Больше стольких моделей кнопками не показать. */
const FEW = 12;
const OUTPUT = 50_000;
const EFFORTS: readonly string[] = ['low', 'medium', 'high'];

const until = <T>(job: Promise<T>, signal: AbortSignal): Promise<T> => new Promise((ok, no) => {
  const stop = (): void => no(signal.reason as Error);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  job.then(ok, no).finally(() => signal.removeEventListener('abort', stop));
});

/** Убрать старые результаты чтения, кроме последних `keep`; false — убирать уже нечего. */
function squeeze(messages: Message[], keep: number): boolean {
  const old = messages.filter((m) => m.role === 'tool').slice(0, -keep).filter((m) => typeof m.content === 'string' && m.content.length > GONE.length * 2);
  for (const m of old) m.content = GONE;
  return old.length > 0;
}
/** Не хватает места даже последнему прочитанному: оставляем половину. */
function halve(messages: Message[]): boolean {
  const last = messages.filter((m) => m.role === 'tool').at(-1);
  if (typeof last?.content !== 'string' || last.content.length < 2_000) return false;
  last.content = `${last.content.slice(0, last.content.length / 2)}\n… [обрезано: не хватило места. Читай меньшими частями]`;
  return true;
}

export function createApi(o: ApiOptions): Runner {
  let known: ApiModel[] | null = null;
  /** Сервис не знает `stream_options`: помним, пока приложение открыто. */
  let plain = false;
  /** Ключ может ждать, пока человек разрешит доступ к Связке ключей: дольше `signal` не ждём. */
  const link = async (signal: AbortSignal, late?: () => void): Promise<Link> => {
    // Файл настроек могли поправить руками: без шифрования наружу не ходим и тогда.
    try { serviceUrl(o.url); } catch { throw new RunnerError('setup', `Адрес ${o.name} испорчен. Удалите подключение и добавьте снова`); }
    const asked = o.needsKey ? o.key() : Promise.resolve(null);
    const key = await until(asked, signal).catch((e: unknown) => {
      // Отказали — не переспрашиваем: Mac показал бы то же окно ещё раз.
      if (signal.aborted) asked.then((k) => { if (k) late?.(); }, () => undefined);
      throw e;
    });
    if (o.needsKey && !key) throw new RunnerError('login', `Ключ ${o.name} не прочитался. Введите его снова в настройках`);
    return { name: o.name, url: o.url, key };
  };

  function models(): { models: ModelOption[]; more: string[] } {
    const list = known ?? [];
    const option = (m: ApiModel): ModelOption => ({ id: m.id, name: m.name, efforts: [OWN_EFFORT, ...(m.efforts ?? EFFORTS)] });
    const own = list.find((m) => m.id === o.model) ?? { id: o.model, name: o.model, window: null, efforts: null };
    const rest = list.filter((m) => m.id !== o.model);
    return rest.length < FEW ? { models: [own, ...rest].map(option), more: [] } : { models: [option(own)], more: rest.map((m) => m.id) };
  }

  return {
    id: o.id,
    atOnce: isOwn(o.url) ? AT_ONCE : CLOUD_AT_ONCE,
    async status(): Promise<RunnerStatus> {
      const base = (): RunnerStatus => ({ id: o.id, state: 'ready', version: null, pays: o.needsKey ? 'key' : null, note: null, until: null, freeModel: true, ...models() });
      const locked = AbortSignal.timeout(o.patience ?? 8_000);
      try { known = await listModels(await link(locked, () => o.late?.()), AbortSignal.timeout(8_000)) ?? known; } catch (e) {
        if (e === locked.reason) return { ...base(), state: 'offline', note: 'Mac ждёт разрешения на доступ к ключу. Введите пароль от Mac и нажмите «Всегда разрешать»' };
        return { ...base(), state: e instanceof RunnerError && e.kind === 'login' ? 'login' : 'offline', note: e instanceof Error ? e.message : `${o.name} не отвечает` };
      }
      return base();
    },

    async ask(a: Ask): Promise<Reply> {
      const started = Date.now();
      const late = AbortSignal.timeout(a.timeoutMs);
      const signal = a.signal ? AbortSignal.any([a.signal, late]) : late;
      const reader = createReader(a.dir, signal, a.onStep);
      const window = known?.find((m) => m.id === a.model)?.window ?? null;
      // Знак — примерно треть токена; один ответ инструментов не должен занять всё окно.
      const room = Math.min(OUTPUT, window ? Math.floor(window * 0.6) : OUTPUT);
      const tools = [...READ_TOOLS, { type: 'function', function: { name: ANSWER, description: 'Сдать готовый ответ. Вызывается один раз, в самом конце.', parameters: a.schema } }];
      const messages: Message[] = [{ role: 'system', content: `${a.system}\n\n${HOW}` }, { role: 'user', content: a.prompt }];
      let spent: Usage = { ...NO_USAGE, turns: 0 };
      const pay = (u: Usage): void => { spent = addUsage(spent, u); };
      let to: Link;
      let model = a.model;
      let slips = 0;
      let closing = 0;

      const step = async (n: number): Promise<Turn> => {
        for (;;) {
          // Вопросы идут одновременно: признак мог смениться, пока этот запрос был в пути.
          const bare = plain;
          try {
            return await turn(to, {
              model: a.model, messages, tools, stream: true, ...(bare ? {} : { stream_options: { include_usage: true } }), ...(a.effort && a.effort !== OWN_EFFORT ? { reasoning_effort: a.effort } : {}),
            }, signal, String(n), pay, o.pauses);
          } catch (e) {
            if (e instanceof NoStreamOptions && !bare) { plain = true; continue; }
            if (!(e instanceof Overflow)) throw e;
            // Старое прочитанное уступает место; когда уступать нечему, вопрос не помещается сам.
            if (!squeeze(messages, 6) && !squeeze(messages, 1) && !halve(messages)) throw new RunnerError('setup', `Проект не помещается в память модели ${a.model}. Выберите модель с большим окном`);
          }
        }
      };
      const slip = (why: string): string => {
        slips += 1;
        if (slips > SLIPS) throw new RunnerError('format', `Ответ не по форме: ${why.slice(0, 200)}`);
        return why;
      };
      const accept = (v: unknown): { json: unknown } | { bad: string } => {
        const bad: string[] = [];
        const json = fit(v, a.schema, bad);
        return bad.length ? { bad: bad.slice(0, 8).join('; ') } : { json };
      };
      const done = (json: unknown): Reply => ({ json, model, usage: spent, ms: Date.now() - started });

      try {
        to = await link(signal);
        for (let n = 1; ; n += 1) {
          if (closing === 0 && (n > (o.turns ?? TURNS) || Date.now() - started > a.timeoutMs * 0.75)) { closing = n; messages.push({ role: 'user', content: CLOSE }); }
          if (closing > 0 && n - closing > SLIPS) throw new RunnerError('format', 'Модель читала проект, но ответа так и не сдала');
          const t = await step(n);
          if (t.model) model = t.model;

          if (t.calls.length === 0) {
            const said = jsonIn(t.text);
            const got = said === undefined ? null : accept(said);
            if (got && 'json' in got) return done(got.json);
            // Пустое сообщение часть сервисов в истории не примет.
            if (t.text) messages.push(t.message);
            messages.push({ role: 'user', content: slip(t.finish === 'length' ? `Ответ оборвался на середине. Пиши короче и сдай его вызовом ${ANSWER}.` : `Ответ нужен одним вызовом инструмента ${ANSWER}${got ? `. Исправь: ${got.bad}` : ''}.`) });
            continue;
          }
          messages.push(t.message);
          const max = Math.min(room, Math.max(6_000, Math.floor((room * 3) / t.calls.length)));
          let final: { json: unknown } | null = null;
          const results = await Promise.all(t.calls.map(async (c): Promise<string> => {
            const args = parse(c.args || '{}');
            if (c.name === ANSWER) {
              const got = isObj(args) ? accept(args) : { bad: t.finish === 'length' ? 'ответ оборвался на середине, пиши короче' : 'это не JSON' };
              if ('json' in got) { final ??= got; return 'Принято'; }
              return `Ответ не принят. Исправь и сдай снова целиком: ${slip(got.bad)}`;
            }
            if (closing > 0) return CLOSE;
            return isObj(args) ? reader.run(c.name, args, max) : 'Ошибка: аргументы не разобрать, нужен JSON';
          }));
          if (final) return done((final as { json: unknown }).json);
          t.calls.forEach((c, i) => messages.push({ role: 'tool', tool_call_id: c.id, content: results[i]! }));
          // Окно известно и почти полно: освобождаем место заранее.
          if (window && t.input + t.output + results.join('').length / 3 > window * 0.8) squeeze(messages, 4);
        }
      } catch (e) {
        const why = a.signal?.aborted ? new RunnerError('stopped', 'Остановлено') : late.aborted ? new RunnerError('timeout', 'Исполнитель не ответил вовремя') : e;
        // Расход хода, прерванного на полуслове, сервис не сообщает: здесь только законченные.
        if (why instanceof RunnerError && (spent.turns ?? 0) > 0) why.usage = spent;
        throw why;
      }
    },
  };
}

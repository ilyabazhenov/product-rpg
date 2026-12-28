import type { ApiId } from '../core/types.ts';
import { isOwn, serviceUrl } from '../platform/http.ts';
import { trusted } from '../platform/trust.ts';
import { until } from '../platform/until.ts';
import { ANSWER, createReader, fit, jsonIn, readArgs, READ_TOOLS, weightOf, type Lines } from './apiTools.ts';
import { listModels, NoStreamOptions, Overflow, turn, type ApiModel, type Link, type Message, type Turn } from './apiWire.ts';
import { LATE } from './failure.ts';
import { brokenKind, namesIn, objectIn, whereBroken } from './mend.ts';
import { addUsage, AT_ONCE, NO_USAGE, OWN_EFFORT, RunnerError, type Ask, type Fix, type ModelOption, type Opening, type Reply, type Runner, type RunnerStatus, type Usage } from './types.ts';
import { W } from './words/index.ts';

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

const HOW = `Как работать: у тебя есть инструменты list_files, search и read_file, они читают только этот снимок. Прочитай всё, что нужно для точного ответа. Каждый ход заново отправляет всё прочитанное, поэтому проси сразу больше: несколько мест одним read_file, соседние строки в search, несколько инструментов за ход. Других возможностей нет.
Когда закончишь, сдай весь ответ одним вызовом инструмента ${ANSWER}. Обычным текстом не отвечай.`;
const CLOSE = `Время на чтение вышло. Сдай ответ сейчас одним вызовом ${ANSWER}. Чего не успел проверить, отметь как неизвестное.`;
const BELOW = 'Ответ сверен и пока не принят. Что исправить — в сообщении ниже';
const GONE = '[Этот результат убран, чтобы освободить место. Понадобится — прочитай ещё раз]';

/** Облачный сервис держит все разговоры сразу: 11 характеристик, самые длинные — частями. Оценка идёт столько, сколько самая долгая из них. */
const CLOUD_AT_ONCE = 16;
const TURNS = 90;
/** Сколько раз прощаем ответ не по форме внутри одного вопроса. */
const SLIPS = 3;
/** Исправление ответа: сколько ходов и времени сверх того, что ушло на сам ответ. */
const FIX_TURNS = 15;
const FIX_MS = 10 * 60_000;
/** Больше стольких моделей кнопками не показать. */
const FEW = 12;
const OUTPUT = 50_000;
const EFFORTS: readonly string[] = ['low', 'medium', 'high'];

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
    try { serviceUrl(o.url); } catch { throw new RunnerError('setup', W.api.badUrl(o.name)); }
    const asked = o.needsKey ? o.key() : Promise.resolve(null);
    const key = await until(asked, signal).catch((e: unknown) => {
      // Отказали — не переспрашиваем: Mac показал бы то же окно ещё раз.
      if (signal.aborted) asked.then((k) => { if (k) late?.(); }, () => undefined);
      throw e;
    });
    if (o.needsKey && !key) throw new RunnerError('login', W.api.noKey(o.name));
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
    async status(stop): Promise<RunnerStatus> {
      const base = (): RunnerStatus => ({ id: o.id, state: 'ready', version: null, pays: o.needsKey ? 'key' : null, note: null, until: null, freeModel: true, ...models() });
      const ended = (ms: number): AbortSignal => AbortSignal.any([AbortSignal.timeout(ms), ...(stop ? [stop] : [])]);
      const locked = ended(o.patience ?? 8_000);
      try {
        const to = await link(locked, () => o.late?.());
        await trusted(stop);
        known = await listModels(to, ended(8_000)) ?? known;
      } catch (e) {
        if (e === locked.reason) return { ...base(), state: 'offline', note: W.api.locked };
        return { ...base(), state: e instanceof RunnerError && e.kind === 'login' ? 'login' : 'offline', note: e instanceof Error ? e.message : W.api.silent(o.name) };
      }
      return base();
    },

    async ask(a: Ask): Promise<Reply> {
      const started = Date.now();
      let late = AbortSignal.timeout(a.timeoutMs);
      const both = (): AbortSignal => (a.signal ? AbortSignal.any([a.signal, late]) : late);
      let signal = both();
      const read: Lines = new Map();
      let reader = createReader(a.dir, signal, a.onStep, read);
      /** Когда начали, с какого хода и сколько можно: у исправления всё своё. */
      let part = { at: started, turn: 0, turns: Math.min(o.turns ?? TURNS, a.turns ?? TURNS), ms: a.timeoutMs };
      /** Потраченное до замечания; есть — значит, идёт исправление. */
      let first: Fix | null = null;
      const window = known?.find((m) => m.id === a.model)?.window ?? null;
      // Знак — примерно треть токена; один ответ инструментов не должен занять всё окно.
      const room = Math.min(OUTPUT, window ? Math.floor(window * 0.6) : OUTPUT);
      const tools = [...READ_TOOLS, { type: 'function', function: { name: ANSWER, description: 'Сдать готовый ответ. Вызывается один раз, в самом конце.', parameters: a.schema } }];
      const names = namesIn(a.schema);
      const messages: Message[] = [{ role: 'system', content: `${a.system}\n\n${HOW}` }, { role: 'user', content: a.prompt }];
      /** Стёртое модель перечитает не по своей вине: повтором это не считаем. */
      const free = (keep: number): boolean => { const did = squeeze(messages, keep); if (did) read.clear(); return did; };
      let spent: Usage = { ...NO_USAGE, turns: 0 };
      let opening: Opening | undefined;
      const pay = (u: Usage): void => { opening ??= { input: u.input, cached: u.cached, listed: false }; spent = addUsage(spent, u); };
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
            if (!free(6) && !free(1) && !halve(messages)) throw new RunnerError('setup', W.api.tooBig(a.model));
          }
        }
      };
      /** `why` — модели, всегда по-русски, `tell` — человеку: на его языке и без кусков её ответа. */
      const slip = (why: string, tell: string): string => {
        slips += 1;
        if (slips > SLIPS) throw new RunnerError('format', W.api.unfit(tell.slice(0, 200)));
        return why;
      };
      const accept = (v: unknown): { json: unknown } | { bad: string; fields: string[] } => {
        const bad: string[] = [];
        const json = fit(v, a.schema, bad);
        const fields = bad.slice(0, 8);
        return bad.length ? { bad: fields.join('; '), fields } : { json };
      };
      const bill = (): Fix & { fix?: Fix } => { const now = { usage: spent, ms: Date.now() - part.at, looks: reader.looks() }; return first ? { ...first, fix: now } : now; };
      const done = (json: unknown): Reply => ({ json, model, ...bill(), ...(opening ? { opening } : {}) });
      /** Что исправить в готовом ответе; null — отдаём его. Исправление начинается с чистыми счётчиками, иначе после «время вышло» читать было бы нельзя. */
      const remark = async (json: unknown, turn: number): Promise<string | null> => {
        const note = first || !a.review ? null : await a.review(json);
        if (note === null) return null;
        first = bill();
        spent = { ...NO_USAGE, turns: 0 };
        slips = 0;
        closing = 0;
        part = { at: Date.now(), turn, turns: FIX_TURNS, ms: Math.min(FIX_MS, a.timeoutMs) };
        late = AbortSignal.timeout(part.ms);
        signal = both();
        reader = createReader(a.dir, signal, a.onStep, read);
        return note;
      };

      try {
        to = await link(signal);
        for (let n = 1; ; n += 1) {
          if (closing === 0 && (n - part.turn > part.turns || Date.now() - part.at > part.ms * 0.75)) { closing = n; messages.push({ role: 'user', content: CLOSE }); }
          if (closing > 0 && n - closing > SLIPS) throw new RunnerError('format', W.api.noAnswer);
          const t = await step(n);
          if (t.model) model = t.model;

          if (t.calls.length === 0) {
            const said = jsonIn(t.text, names);
            const got = said === undefined ? null : accept(said);
            const note = got && 'json' in got ? await remark(got.json, n) : null;
            if (got && 'json' in got && note === null) return done(got.json);
            // Пустое сообщение часть сервисов в истории не примет.
            if (t.text) messages.push(t.message);
            if (note !== null) { messages.push({ role: 'user', content: note }); continue; }
            const cut = t.finish === 'length';
            messages.push({ role: 'user', content: slip(cut ? `Ответ оборвался на середине. Пиши короче и сдай его вызовом ${ANSWER}.` : `Ответ нужен одним вызовом инструмента ${ANSWER}${got && 'bad' in got ? `. Исправь: ${got.bad}` : ''}.`, cut ? W.api.cutText(ANSWER) : W.api.noCall(ANSWER, got && 'bad' in got ? got.fields : [])) });
            continue;
          }
          messages.push(t.message);
          if (opening && t.calls.some((c) => c.name === 'list_files')) opening.listed = true;
          const asked = t.calls.map((c) => (c.name === ANSWER ? objectIn(c.args || '{}', names) : readArgs(c.args || '{}')));
          const weights = t.calls.map((c, i) => weightOf(c.name, asked[i]));
          const max = Math.min(room, Math.max(6_000, Math.floor((room * 3) / weights.reduce((x, y) => x + y, 0))));
          let final: { json: unknown } | null = null;
          const results = await Promise.all(t.calls.map(async (c, i): Promise<string> => {
            const args = asked[i];
            // Починенное модель должна видеть в истории таким, каким мы его выполнили.
            const sent = (t.message.tool_calls as { function: { arguments: string } }[])[i]!.function;
            if (args && sent.arguments === '{}') sent.arguments = JSON.stringify(args);
            if (c.name === ANSWER) {
              const cut = t.finish === 'length';
              const got = args ? accept(args) : { bad: cut ? 'ответ оборвался на середине, пиши короче' : whereBroken(c.args) };
              if ('json' in got) { final ??= got; return 'Принято'; }
              if (!args) console.error('Ответ модели — не JSON:', cut ? 'оборван пределом длины' : brokenKind(c.args));
              return `Ответ не принят. Исправь и сдай снова целиком: ${slip(got.bad, 'fields' in got ? W.api.fields(got.fields) : cut ? W.api.cut : W.api.broken)}`;
            }
            if (closing > 0) return CLOSE;
            return args ? reader.run(c.name, args, max * weights[i]!) : `Ошибка: аргументы не разобрать, ${whereBroken(c.args)}`;
          }));
          const note = final ? await remark((final as { json: unknown }).json, n) : null;
          if (final && note === null) return done((final as { json: unknown }).json);
          // Ответ нужен каждому вызову, иначе сервис отклонит историю. Само замечание — отдельным сообщением: результаты инструментов `squeeze` стирает.
          t.calls.forEach((c, i) => messages.push({ role: 'tool', tool_call_id: c.id, content: note !== null && c.name === ANSWER ? BELOW : results[i]! }));
          if (note !== null) messages.push({ role: 'user', content: note });
          // Окно известно и почти полно: освобождаем место заранее.
          if (window && t.input + t.output + results.join('').length / 3 > window * 0.8) free(4);
        }
      } catch (e) {
        const why = a.signal?.aborted ? new RunnerError('stopped', 'Остановлено') : late.aborted ? new RunnerError('timeout', LATE) : e;
        // Расход хода, прерванного на полуслове, сервис не сообщает: здесь только законченные.
        if (why instanceof RunnerError && (first || (spent.turns ?? 0) > 0)) Object.assign(why, bill(), { model }, opening ? { opening } : {});
        throw why;
      }
    },
  };
}

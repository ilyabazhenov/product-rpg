import type { AskKind, RunnerId } from '../core/types.ts';

export type RunnerState = 'ready' | 'missing' | 'login' | 'old' | 'limit' | 'offline';

export interface ModelOption { id: string; name: string; efforts: string[] }

export interface RunnerStatus {
  id: RunnerId;
  state: RunnerState;
  version: string | null;
  /** Чем платим: вход по подписке или ключ, сохранённый в самой программе. */
  pays: 'subscription' | 'key' | null;
  /** Чего не хватает или что сделать. */
  note: string | null;
  /** Когда вернётся лимит: словами самой программы. */
  until: string | null;
  models: ModelOption[];
  /** Остальные модели сервиса: их бывают сотни, поэтому только подсказкой при вводе. */
  more?: string[];
  /** Списка моделей у программы нет: имя можно ввести самому. */
  freeModel: boolean;
}

export interface Ask {
  /** Снимок: единственная папка, которую видит исполнитель. */
  dir: string;
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  model: string;
  effort: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Зачем спрашиваем: по видам считается расход. На сам вопрос не влияет. */
  kind?: AskKind;
  /** Что исполнитель делает сейчас, словами для человека: путь файла в снимке или `STEP_SEARCH`, но не выражение и не команда. `why` — зачем, словами самой модели: перед показом её слова чистят. */
  onStep?: (what: string, why?: string) => void;
  /**
   * Сверить первый ответ, пока разговор открыт: null — принят, строка — что исправить. Зовём не больше раза, исправленный ответ отдаём как есть.
   * Кто не может продолжить разговор, не зовёт вовсе: тогда сверяет тот, кто спрашивал.
   */
  review?: (json: unknown) => Promise<string | null>;
}

export const STEP_SEARCH = 'ищет по коду';

/** Путь для показа: от корня снимка, без служебной папки. */
export function stepFile(dir: string, path: string): string {
  if (path.startsWith(`${dir}/`)) return path.slice(dir.length + 1);
  return path.startsWith('/') ? path.slice(path.lastIndexOf('/') + 1) : path.replace(/^\.\//, '');
}

export interface Usage {
  /** Всё, что получила модель, вместе с кэшем. */
  input: number;
  output: number;
  usd: number | null;
  /** Сколько раз ответила модель: каждый раз она заново получает всё прочитанное. Не сказано — null. */
  turns: number | null;
  /** Сколько из `input` взято из кэша: такие токены обычно дешевле. Не сказано — null, а не ноль. */
  cached: number | null;
}
/** Число расхода из чужого ответа: конечное и не меньше нуля, иначе — не сказано. */
export const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
export const NO_USAGE: Readonly<Usage> = { input: 0, output: 0, usd: null, turns: null, cached: null };
const plus = (a: number | null, b: number | null): number | null => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
export const addUsage = (a: Usage, b: Usage): Usage => ({ input: a.input + b.input, output: a.output + b.output, usd: plus(a.usd, b.usd), turns: plus(a.turns, b.turns), cached: plus(a.cached, b.cached) });
/** Как начался разговор: первый ход и просил ли исполнитель список файлов. Знает только тот, кто ведёт ходы сам. */
export interface Opening { input: number; cached: number | null; listed: boolean }
/** Исправление по замечанию `review`: его расход и время идут сверх основных. */
export interface Fix { usage: Usage; ms: number; looks?: Looks }
/** Как модель пользуется чтением: только числа. */
export interface Looks {
  /** Поиски; из них с соседними строками и только по именам из кода. */
  searches: number; around: number; named: number;
  /** Чтения и сколько мест в них просили. */
  reads: number; places: number;
  /** Знаки, полученные из поиска и из чтения. */
  found: number; text: number;
  /** Строки, полученные чтением; из них уже прочитанные в этом разговоре. */
  lines: number; again: number;
}
export const NO_LOOKS: Readonly<Looks> = { searches: 0, around: 0, named: 0, reads: 0, places: 0, found: 0, text: 0, lines: 0, again: 0 };
export const addLooks = (a: Partial<Looks>, b: Partial<Looks>): Looks => Object.fromEntries(Object.keys(NO_LOOKS).map((k) => [k, (a[k as keyof Looks] ?? 0) + (b[k as keyof Looks] ?? 0)])) as unknown as Looks;
export interface Reply { json: unknown; model: string; usage: Usage; ms: number; opening?: Opening; looks?: Looks; fix?: Fix }

/** setup — сервис не принял выбранное: модель, усилие. Повторять то же самое незачем. */
export type FailKind = 'missing' | 'login' | 'limit' | 'old' | 'setup' | 'format' | 'stopped' | 'timeout' | 'failed';

export class RunnerError extends Error {
  /** Что потрачено до сбоя или остановки. Исполнитель не сказал — null. */
  usage: Usage | null = null;
  opening?: Opening;
  looks?: Looks;
  fix?: Fix;
  constructor(readonly kind: FailKind, message: string, readonly until: string | null = null) { super(message); }
}

export interface Runner {
  id: RunnerId;
  /** Сколько вопросов можно задать сразу; не сказано — `AT_ONCE`. */
  atOnce?: number;
  status(signal?: AbortSignal): Promise<RunnerStatus>;
  ask(a: Ask): Promise<Reply>;
}

/** Подписку и свой компьютер не перегружаем: больше трёх вопросов сразу им не задаём. */
export const AT_ONCE = 3;

/** Усилие не отправляем: решает сама модель. */
export const OWN_EFFORT = 'default';
export const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];

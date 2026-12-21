import type { RunnerId } from '../core/types.ts';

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
  /** Что исполнитель делает сейчас, словами для человека: путь файла в снимке или `STEP_SEARCH`, но не выражение и не команда. */
  onStep?: (what: string) => void;
}

export const STEP_SEARCH = 'ищет по коду';

/** Путь для показа: от корня снимка, без служебной папки. */
export function stepFile(dir: string, path: string): string {
  if (path.startsWith(`${dir}/`)) return path.slice(dir.length + 1);
  return path.startsWith('/') ? path.slice(path.lastIndexOf('/') + 1) : path.replace(/^\.\//, '');
}

export interface Usage { input: number; output: number; usd: number | null }
export interface Reply { json: unknown; model: string; usage: Usage; ms: number }

/** setup — сервис не принял выбранное: модель, усилие. Повторять то же самое незачем. */
export type FailKind = 'missing' | 'login' | 'limit' | 'old' | 'setup' | 'format' | 'stopped' | 'timeout' | 'failed';

export class RunnerError extends Error {
  constructor(readonly kind: FailKind, message: string, readonly until: string | null = null) { super(message); }
}

export interface Runner {
  id: RunnerId;
  /** Сколько вопросов можно задать сразу; не сказано — `AT_ONCE`. */
  atOnce?: number;
  status(): Promise<RunnerStatus>;
  ask(a: Ask): Promise<Reply>;
}

/** Подписку и свой компьютер не перегружаем: больше трёх вопросов сразу им не задаём. */
export const AT_ONCE = 3;

/** Усилие не отправляем: решает сама модель. */
export const OWN_EFFORT = 'default';
export const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];

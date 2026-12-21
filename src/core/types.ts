export const STATS = ['ui', 'sp', 'sec', 'arm', 'rel', 'arc', 'stk', 'tst', 'agt', 'prt'] as const;
export type Stat = (typeof STATS)[number];

export type Verdict = 'yes' | 'almost' | 'no' | 'unknown' | 'na';
export type EvidenceKind = 'quote' | 'commit' | 'measure' | 'record' | 'url' | 'searched';

/** Проверка в данных (`checks/`). `by` — кто отвечает: расчёт программы, модель или испытание. */
export interface Check {
  id: string;
  stat: Stat;
  version: number;
  title: string;
  proof: string;
  na?: string;
  by: 'program' | 'model' | 'trial';
  /** Испытание, но ответ даёт чтение кода, а не запуск. */
  reads?: boolean;
  accepts?: EvidenceKind[];
  /** Доказательство должно быть позже последней правки экранов или кода. */
  after?: 'ui' | 'code';
  /** «Нет» — только по замеру или записи с плохим итогом: не мерили — «неизвестно». */
  measured?: boolean;
  /** Одного исключения хватает для «нет»: «почти» не бывает. */
  strict?: boolean;
  wound?: boolean;
  transferable?: boolean;
  todo: string;
}

export interface Evidence {
  kind: EvidenceKind;
  file?: string;
  line?: number;
  quote?: string;
  commit?: string;
  command?: string;
  output?: string;
  date?: string;
  url?: string;
  where?: string[];
  /** verified — сверила программа; claimed — со слов модели; failed — не подтвердилось. */
  status: 'verified' | 'claimed' | 'failed';
  note?: string;
}

/** Подключение по API: у каждого свой номер, потому что согласие на чтение кода дают каждому отдельно. */
export type ApiId = `api-${string}`;
export type RunnerId = 'claude' | 'codex' | ApiId;
export const isApi = (id: string): id is ApiId => id.startsWith('api-');

/** Кто дал ответ. Модель — точное имя из ответа программы, а не слово «Opus». */
export type Judge =
  | { by: 'program' }
  | { by: 'trial' }
  | { by: 'user' }
  | { by: 'model'; runner: RunnerId; model: string; effort: string };

export interface Answer {
  id: string;
  verdict: Verdict;
  why: string;
  evidence: Evidence[];
  judge: Judge;
  at: string;
  checkVersion: number;
  /** Что проверить не вышло: файл и причина. У «неизвестно» — только если больше ничего не мешает: тогда сделанное задание можно закрыть. */
  gaps?: string[];
  /** Работа есть, но не закоммичена. */
  uncommitted?: boolean;
  /** Незакоммиченная или не влитая работа: где лежала, от какого коммита продукта и что в ней было (файл → содержимое, null — удалён). */
  work?: { source: string; path: string; head: string | null; dirty: boolean; base: string | null; files: Record<string, string | null> };
  /** Что решило второе мнение, когда ответ изменился без правок в связанных файлах. */
  second?: string;
  /** Ответ программы до того, как его оспорил пользователь. */
  before?: Omit<Answer, 'before'>;
}

export type Answers = Record<string, Answer>;

export type HeroType = 'app' | 'web' | 'ext' | 'bot' | 'lib' | 'deck' | 'doc';
export const HERO_TYPES: readonly HeroType[] = ['app', 'web', 'ext', 'bot', 'lib', 'deck', 'doc'];
export const BEASTS = ['owl', 'hare', 'fox', 'bear', 'deer', 'raccoon', 'imp'] as const;
export type Beast = (typeof BEASTS)[number];
export const HUES = ['blue', 'teal', 'green', 'violet', 'pink', 'red', 'orange', 'yellow'] as const;
export type Hue = (typeof HUES)[number];

import type { Lang } from '../lang/index.ts';

export const STATS = ['ui', 'sp', 'sec', 'arm', 'rel', 'arc', 'stk', 'tst', 'agt', 'prt', 'ai', 'use'] as const;
export type Stat = (typeof STATS)[number];

export type Verdict = 'yes' | 'almost' | 'no' | 'unknown' | 'na';
/** Почему исполнитель не ответил. setup — сервис не принял выбранное: модель, усилие. Повторять то же самое незачем. */
export type FailKind = 'missing' | 'login' | 'limit' | 'old' | 'setup' | 'format' | 'stopped' | 'timeout' | 'failed';
export type EvidenceKind = 'quote' | 'commit' | 'measure' | 'record' | 'url' | 'searched';

/** Для кого продукт: пользуюсь сам, знаю каждого, возьмёт любой. Каждая ступень включает предыдущую. */
export const STAGES = ['me', 'circle', 'all'] as const;
export type Stage = (typeof STAGES)[number];

/** Проверка в данных (`checks/`). `by` — кто отвечает: расчёт программы, модель, испытание или форма владельца. */
export interface Check {
  id: string;
  stat: Stat;
  /** С какой ступени она нужна. */
  from: Stage;
  version: number;
  /** Сколько проверка весит в уровне и в порядке заданий: 3 — вред людям, данным или деньгам, 2 — заметно пользователю, 1 — удобство разработки. */
  weight: 1 | 2 | 3;
  title: string;
  proof: string;
  na?: string;
  /** «Не подходит» принимаем только с цитатой из кода: ошибка здесь прятала бы ранение. */
  naQuote?: boolean;
  by: 'program' | 'model' | 'trial' | 'owner';
  /** Испытание, но ответ даёт чтение кода, а не запуск. */
  reads?: boolean;
  accepts?: EvidenceKind[];
  /** Доказательство должно быть позже последней правки экранов или запросов к модели либо относиться к нынешней основной версии. */
  after?: 'ui' | 'version' | 'ai';
  /** «Нет» — только по замеру или записи с плохим итогом: не мерили — «неизвестно». */
  measured?: boolean;
  /** Одного исключения хватает для «нет»: «почти» не бывает. */
  strict?: boolean;
  /** Без чатов «да» и «не подходит» не принимаются: искали не везде. */
  chats?: boolean;
  /** Выполнить можно только после первого выпуска: до него «нет» остаётся, но заданием не становится. */
  release?: boolean;
  wound?: boolean;
  /** Нарушение само по себе — мелочь: важно оно, только если что-то теряется. Не бывает у обязательных. */
  soft?: boolean;
  transferable?: boolean;
  /** Что просмотреть и что считать исключением: «да» и «почти» здесь пробует опровергнуть отдельный запуск. */
  hunt?: string;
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

/** Перепроверка «опасно» отдельным запросом: подтвердилось ли и почему. `file` — где это видно. */
export interface Recheck { harm: boolean; why: string; file?: string; /** Ответы на два вопроса о важности. В старых перепроверках нет. */ grade?: Grade }
/** Как сюда попасть и что будет: из этих двух ответов модели программа считает важность. */
export type Way = 'work' | 'fault' | 'rare';
export type Cost = 'loss' | 'trouble' | 'cosmetic';
export type Rank = 'critical' | 'important' | 'minor';
/** `story` — что сделал человек и что потерял, одной фразой. `v` — номер шкалы. */
export interface Grade { way: Way; cost: Cost; story: string; v: 1 }
/** Что стоит вокруг места: по этому узнаём его после правок. Строки целиком и ближайшие с буквами сверху и снизу; null — там край файла. */
export interface Near { rows: string[]; up: string | null; down: string | null; /** Такая цитата в файле не одна. */ twin?: true }
/** Место, где условие проверки нарушено. Цитату сверила программа. */
export interface Flaw { what: string; /** Критично. Ставит программа по `grade`; в старых ответах — слово модели «опасно». */ harm: boolean; /** Нет — модель на вопросы о важности не ответила: считаем важным. */ grade?: Grade; /** Хоть раз названо потерей: ниже важного не опускается. */ loss?: true; /** До отдельного подтверждения не ниже этого. */ floor?: 'critical' | 'important'; /** Признак `soft` её проверки: помеха без потери — мелочь. */ soft?: true; /** Номер исключения, которое назвал сам первый ответ. */ named?: number; file: string; line?: number; quote: string; /** Нет — опасность не перепроверяли или не вышло. */ recheck?: Recheck; /** В старых ответах нет. */ near?: Near; /** Назвали на прежнем коде, а отдельная перепроверка не подтвердила: почему и в каком файле это видно. */ doubt?: { why: string; file?: string }; /** Помним, но человек это место принял: в задания оно не идёт. */ agreed?: true }

/** Поиск исключений после «да» и «почти». */
export interface Probe {
  /** found — нашли, clean — не нашли, skipped — поискать не вышло. */
  outcome: 'found' | 'clean' | 'skipped';
  /** Каким был ответ до поиска. */
  was: Verdict;
  /** Что просмотрено, со слов модели; файлы из этого списка в снимке есть. */
  places: string[];
  /** Находки в силе: они и решают. */
  flaws: Flaw[];
  /** Мелочи: ответ не меняют и в задания не идут, но следующий поиск о них помнит. */
  minor?: Flaw[];
  /** Находки на прежнем коде, которые не подтвердились: ответ не понижают, но следующий поиск о них спросит. */
  doubted?: Flaw[];
  /** Находки, которые человек принял: ответ не понижают. `at` — место в общем списке. */
  taken?: { at: number; flaw: Flaw }[];
  /** Каким ответ был бы без принятого: вернут находку — он снова такой, слово в слово. */
  full?: { verdict: Verdict; why: string; evidence: Evidence[] };
  /** Объяснение и доказательства до поиска и сколько исключений первый ответ назвал сам. В старых ответах нет. */
  first?: { why: string; evidence: Evidence[]; named: number };
  /** Сколько находок не сохранили. */
  cut?: number;
  /** Опасные места, которые нашла программа: сколько всего, о скольких модель не ответила и какие это (не больше тридцати). */
  map?: { total: number; left: number; missed: string[] };
  /** Почему поискать не вышло. */
  note?: string;
}

/** Подключение по API: у каждого свой номер, потому что согласие на чтение кода дают каждому отдельно. */
export type ApiId = `api-${string}`;
export type RunnerId = 'claude' | 'codex' | ApiId;
export const isApi = (id: string): id is ApiId => id.startsWith('api-');

/** Зачем шёл разговор с исполнителем: ответ, повтор недоказанного, поиск исключений, его повтор, исправление в том же разговоре, перепроверка «опасно», второе мнение, разбор изменений. */
export type AskKind = 'answer' | 'retry' | 'hunt' | 'hunt-retry' | 'fix' | 'danger' | 'confirm' | 'second' | 'sift' | 'pick';

/** Кто дал ответ. Модель — точное имя из ответа программы, а не слово «Opus». */
export type Judge =
  | { by: 'program' }
  | { by: 'trial' }
  | { by: 'user' }
  /** Программа посчитала по форме владельца: сверить это не с чем. */
  | { by: 'owner' }
  | { by: 'model'; runner: RunnerId; model: string; effort: string; /** Как модель назвали при выборе, если программа ответила другим именем: `opus`. */ asked?: string };

export interface Answer {
  id: string;
  verdict: Verdict;
  why: string;
  evidence: Evidence[];
  judge: Judge;
  at: string;
  checkVersion: number;
  /** На каком языке написано объяснение. Нет — на русском. */
  lang?: Lang;
  /** Что проверить не вышло: файл и причина. У «неизвестно» — только если больше ничего не мешает: тогда сделанное задание можно закрыть. */
  gaps?: string[];
  /** Коммит каждого источника, по которому дан ответ. null — сравнить будет не с чем: незакоммиченное или папка без git. В старых ответах нет. */
  base?: Record<string, string> | null;
  /** До какого коммита изменения уже разобраны: ответ они не задели. Дан он по-прежнему по `base`. */
  kept?: { base: Record<string, string>; at: string };
  /** Последняя метка версии, когда отвечали о выпуске; пусто — меток не было. */
  tag?: string;
  /** Отпечаток кода, по которому дан ответ, если коммита у него нет: по нему видно, правили ли код с тех пор. */
  print?: string;
  /** Работа есть, но не закоммичена. */
  uncommitted?: boolean;
  /** Незакоммиченная или не влитая работа: где лежала, от какого коммита продукта и что в ней было (файл → содержимое, null — удалён). */
  work?: { source: string; path: string; head: string | null; dirty: boolean; base: string | null; files: Record<string, string | null> };
  /** Что решило второе мнение, когда ответ изменился без правок в связанных файлах. */
  second?: string;
  probe?: Probe;
  /** Найденное раньше и ещё не снятое, если сейчас поиска не было: следующий поиск о нём спросит. */
  known?: Flaw[];
  /** Прежний ответ: до того, как его оспорил пользователь или заменила форма владельца. Под ответом формы может лежать и оспоренный. */
  before?: Answer;
}

export type Answers = Record<string, Answer>;

export type HeroType = 'app' | 'web' | 'ext' | 'bot' | 'lib';
export const HERO_TYPES: readonly HeroType[] = ['app', 'web', 'ext', 'bot', 'lib'];
export const BEASTS = ['owl', 'hare', 'fox', 'bear', 'deer', 'raccoon', 'imp'] as const;
export type Beast = (typeof BEASTS)[number];
export const HUES = ['blue', 'teal', 'green', 'violet', 'pink', 'red', 'orange', 'yellow'] as const;
export type Hue = (typeof HUES)[number];

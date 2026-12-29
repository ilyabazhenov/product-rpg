import type { Accepted, Objection } from '../core/accepted.ts';
import type { AgentDay, Gain, Goals, QuestPlan } from '../core/quest.ts';
import type { Focus, FocusView } from '../core/focus.ts';
import type { Change } from '../core/cause.ts';
import type { Growth, Step } from '../core/path.ts';
import type { Grade } from '../core/grade.ts';
import type { HeroLevel, Readiness } from '../core/levels.ts';
import type { AttackIdea } from '../core/form.ts';
import type { Price } from '../core/prices.ts';
import type { Cost, Pays, Tokens } from '../core/spend.ts';
import type { Usage } from '../core/usage.ts';
import type { Answers, ApiId, AskKind, Beast, FailKind, Flaw, HeroType, Hue, RunnerId, Stage, Stat, Verdict } from '../core/types.ts';
import type { LangChoice } from '../lang/index.ts';

export interface FolderSource { id: string; kind: 'folder'; path: string; /** owner/name на GitHub, если папка с ним связана. */ remote: string | null }
export interface RepoSource { id: string; kind: 'repo'; repo: string; branch: string | null; closed: boolean; sizeKb: number; fetchedAt: string | null; /** Папка, в которую его скачивают. Осталась после запуска — скачивание прервалось. */ into?: string }
export type Source = FolderSource | RepoSource;

export interface Effort { runner: RunnerId; model: string; effort: string }

/** Расход на разговоры одного вида: только числа. */
export interface KindSpent {
  asks: number;
  ms: number;
  /** Самый долгий разговор: его ждёт вся оценка. */
  longest?: number;
  input: number;
  output: number;
  turns: number | null;
  cached: number | null;
  /** Первые ходы разговоров: по доле кэша видно, помогает ли общее начало. Исполнитель о ходах не рассказывает — поля нет. */
  first?: { asks: number; input: number; cached: number | null };
  /** Сколько разговоров запросили список файлов. */
  listed?: number;
  /**
   * Как модель читала; знаем только у моделей по API. Поиски, из них с соседними строками и только по именам из кода; чтения и сколько мест в них просили;
   * знаки из поиска и из чтения; прочитанные строки, из них повторно в том же разговоре.
   */
  looks?: { searches: number; around: number; reads: number; places: number; named?: number; found?: number; text?: number; lines?: number; again?: number };
}

/** Чего не читать заново: `missing` — всё, на что ответ уже был; `changes` — то, чего изменения не задели; `free` — то же без исполнителя. */
export type Only = 'missing' | 'changes' | 'free';

/** Что изменилось с прежних ответов. */
export interface Changes {
  /** Почему прочитать только изменения нельзя: ответов ещё нет, отвечала другая модель, сравнить не с чем, изменилось слишком много. */
  block: 'none' | 'model' | 'base' | 'big' | null;
  files: number;
  /** День самого давнего из ответов, с которых считаем. */
  since: string | null;
  /** На сколько проверок спросить придётся в любом случае. */
  ask: number;
  /** Когда последний раз читали всё и давно ли это было. */
  readAt: string | null;
  old: boolean;
}

export interface RunRecord {
  id: string;
  reason: 'assess' | 'recheck' | 'trial' | 'rank';
  at: string;
  ms: number;
  by: Effort | null;
  /** Пусто — остановили или сорвалось до первого ответа: запись держит только расход. */
  stats: Stat[];
  /** Сколько характеристик просили: `stats` — только готовые. В старых записях нет. */
  asked?: number;
  /** Спрашивали только о том, на что ответа не было: остальное не перечитывали. */
  missing?: true;
  /** Читали только изменения: остальные ответы оставили прежними. */
  changes?: true;
  input: number;
  output: number;
  usd: number | null;
  /** Сколько раз ответила модель и сколько из `input` взято из кэша. Исполнитель не сказал — null, в старых записях нет. */
  turns?: number | null;
  cached?: number | null;
  /** Токены без суммы и вход без сведений о кэше, хотя у остальных они есть. */
  unpriced?: Tokens;
  uncounted?: number;
  /** Чем платили и точное имя модели из ответа: `by.model` бывает коротким, `opus`. В старых записях нет. */
  pays?: Pays;
  model?: string;
  /** Тот же расход по видам разговоров. В старых записях и у испытаний нет. */
  kinds?: Partial<Record<AskKind, KindSpent>>;
  /** Проверку запустил агент: как он себя назвал. Нет — человек. */
  agent?: string;
  /** Работу по этому заданию приняли, хотя проверка ещё не «да». Только в старых записях: теперь это говорят `quest` и `end`. */
  accepted?: string;
  /** Чем кончилось. В старых записях нет. */
  end?: RunEnd;
  /** Какое задание проверяли. Самого задания может уже не быть. */
  quest?: { id: string; title: string };
  /** Уровень героя до и после. */
  level?: { from: number | null; to: number | null };
  /** Счёт боя: сколько ошибок заметили тесты и из скольких. */
  score?: { hit: number; of: number };
  /** Читали только изменения: сколько файлов изменилось, сколько ответов спросили заново и сколько оставили. */
  reread?: { files: number; again: number; kept: number };
}
export const RUN_ENDS = ['done', 'accepted', 'refused', 'stopped', 'failed'] as const;
/** `refused` — работу не приняли, `failed` — проверка сорвалась, и о самой работе это ничего не говорит. */
export interface RunEnd { how: (typeof RUN_ENDS)[number]; why?: string }

export type { Change };

/** Что произошло с вещью героя: показываем один раз. */
export interface Scene { stat: Stat; from: number | null; to: number | null; healed: string[]; title: string; /** Уровень вырос, а само задание не засчитано. */ refused?: true }

/** `other` — сбой не у исполнителя: диск, загрузка, сама программа. `closed` — программу закрыли. */
export type Fault = FailKind | 'other' | 'closed' | /** Сдачу сняли из очереди. */ 'unqueued';
export type QuestState = 'open' | 'sent' | 'checking' | 'failed' | 'done';
export interface Quest {
  id: string;
  plan: QuestPlan;
  text: string;
  /** Текст правил пользователь: сам он не пересобирается. */
  edited?: boolean;
  /** Список находок, который программа вписала в текст последним: по нему она узнаёт свои строки в правленом тексте. */
  list?: string;
  state: QuestState;
  openedAt: string | null;
  /** Когда начали впервые: работу ищем с этого времени, сколько бы раз задание ни открывали. */
  begunAt?: string;
  /** Последний коммит и отпечаток рабочей папки на момент открытия. */
  base: Record<string, { head: string | null; print: string | null; /** Незакоммиченные файлы и их содержимое: по ним видно, что принесла правка. null — их слишком много. */ files?: Record<string, string | null> | null; /** Отпечаток содержимого: замечает и правку внутри нового файла. В старых записях нет. */ full?: string | null }>;
  attackId?: string;
  lesson?: { teacher: string; check: string };
  /** Чего не смогли проверить, когда задание взяли: проверка → файлы и причины. */
  gaps?: Record<string, string[]>;
  /** Места, названные в задании, когда его взяли: проверка → находки. По ним и судим, сколько бы новых ни нашлось. */
  places?: Record<string, Flaw[]>;
  /** Что из них осталось после последней проверки, вместе с тем, что принесла правка. */
  left?: Record<string, Flaw[]>;
  /** Работа принята, а проверка ещё не «да»: сколько нашлось других мест. */
  others?: number;
  /** Что не так после перепроверки. */
  reason?: string;
  /** Почему сорвалась проверка, которую запустил агент. Слова сервиса лежат в `reason`, агенту их не отдаём. */
  fault?: Fault;
  /** Чем перепроверяли, если судья сменился. */
  judgeChanged?: boolean;
  /** Засчитано с ваших слов: вы не согласились с проверкой. Причина отказа остаётся в reason. */
  byUser?: boolean;
  /** Что засчитало: номер запуска или, с ваших слов, время шага пути. По нему итог находит свой шаг: названия у заданий бывают одинаковые. */
  run?: string;
  saidAt?: string;
  /** Что лежало в коде, когда проверка дошла до конца: с тем же агент её второй раз не запустит. */
  print?: string;
  /** Каким было задание до того, как его закрыло слово человека: вернёт слово — вернём и это. */
  was?: { state: 'sent' | 'failed'; reason?: string; print?: string };
  /** Человек остановил проверку: агент её снова не запустит. */
  stopped?: true;
  /** Задание брал или сдавал агент. */
  agent?: QuestAgent;
}
export interface QuestAgent {
  /** Как он себя назвал. */
  name: string;
  /** Сколько раз агенты сдавали это задание. Сорвалась проверка — попытка возвращается. */
  runs: number;
  /** Сколько проверок подряд сорвал исполнитель. Дошедшая до конца и запущенная человеком начинают счёт заново. */
  faults?: number;
  /** Последнюю проверку запустил агент, а не человек. */
  sent?: true;
  /** Когда сдали то, что сейчас проверяют или ждёт проверки: код берём таким, каким он был тогда. */
  sentAt?: string;
}

export interface Work { label: string; path: string; sourceId: string; kind: 'folder' | 'worktree' | 'branch'; committed: boolean }

export type AttackOutcome = 'blocked' | 'missed' | 'invalid' | 'disputed';
export interface Attack {
  id: string;
  title: string;
  file: string;
  before: string;
  after: string;
  outcome: AttackOutcome;
  /** Тест, который заметил, или причина, почему атака не считается. */
  by: string | null;
  defended?: boolean;
}
export interface Trial {
  id: string;
  at: string;
  bet: number;
  command: string;
  attacks: Attack[];
  tests: number;
  flaky: string[];
  broken: string[];
  ms: number;
  oneRunMs: number;
  by: Effort | null;
  /** Запасные атаки: заменяют оспоренную. */
  spares: AttackIdea[];
  /** Оспоренную атаку ещё не заменили: который раз пробуем. После сбоя замена продолжается. */
  replacing?: number;
  /** Боя не было: причина. */
  refused?: string;
  /** Бой был, а прочитать тесты не вышло: причина. Проверки по чтению остались прежними. */
  unread?: string;
}

export interface Hero {
  version: 1;
  id: string;
  name: string;
  about: string;
  type: HeroType;
  /** Для кого продукт: по этой ступени берём набор проверок. */
  stage: Stage;
  /** Что человек решил не прокачивать: от этих характеристик в наборе остаётся только обязательное. */
  off: Stat[];
  /** Владелец видел, что продукт открыт всем, и оставил эту ступень. */
  keptStage?: Stage;
  beast: Beast;
  hue: Hue;
  sources: Source[];
  createdAt: string;
  answers: Answers;
  /** Находки, которые принял человек. */
  accepted?: Accepted[];
  /** Что модель отобрала первым. Нет — отбора не было. */
  focus?: Focus;
  /** Возражения агентов: ждут ответа человека или уже решены. */
  objections?: Objection[];
  summaries: Partial<Record<Stat, string>>;
  unreleased: boolean;
  /** Есть ли выпуск на GitHub, по словам программы, и где она смотрела. Посмотреть не вышло — нет. */
  release?: { seen: boolean; repos: string[] };
  assessedAt: string | null;
  /** Коммит каждого источника на последней оценке характеристики. */
  assessedHeads: Partial<Record<Stat, Record<string, string>>>;
  /** Когда характеристику последний раз читали целиком, а не только изменения. */
  readAt?: Partial<Record<Stat, string>>;
  runs: RunRecord[];
  changes: Change[];
  /** Уровень героя по датам. Окну отдаём последние месяцы. */
  path: Step[];
  scenes: Scene[];
  /** Черновики с правками, задания в работе и засчитанные. Просто открытые лежат в памяти и сюда не попадают. */
  tasks: Quest[];
  trials: Trial[];
  /** Сколько старых записей истории лежит в архиве. */
  archived?: number;
  mayTeach: boolean;
  /** Кому пользователь разрешил читать код. */
  readers: RunnerId[];
  /** Кому разрешил и данные с GitHub: прежнее согласие было только про код. */
  githubReaders?: RunnerId[];
  /** null — ещё не спрашивали. */
  chats: boolean | null;
  testCommand: string | null;
  /** Команда, на запуск которой пользователь согласился. */
  testConsent: string | null;
  /** Установка библиотек в копии, если их там нет. */
  testInstall: string | null;
  /** Что известно о пользователях, со слов владельца. Лежит только на этом Mac: исполнителю, в задание и в журнал не попадает. */
  usage: Usage | null;
  /** Общая проверка: идёт, прервана или закончилась. */
  batch?: Batch;
  /** Характеристики, которые осталось оценить после остановки. */
  left: { stats: Stat[]; by: Effort; why: string; until: string | null; /** Начинали как полную оценку: остаток её закончит. */ full?: true; /** Спрашивали только недостающее. */ missing?: true; /** Проверки, на которые ответа не вышло, а прежний оставили: пересчётом их не решить. */ ask?: string[]; /** Читали только изменения. */ changes?: true } | null;
}

/** Задания, которые человек отправил на проверку разом. Лежит у героя, чтобы прерванное можно было продолжить. */
export interface Batch {
  by: Effort | null;
  /** Место, где сделана работа. Только выбирает среди найденных: по нему самому ничего не открываем. */
  work: string;
  /** Номера заданий, до итога которых ещё не дошло. Пусто — закончили, осталось показать итог. */
  left: string[];
  accepted: number;
  refused: number;
  /** Проверка не состоялась. */
  failed: number;
}
/** Почему задание не войдёт в общую проверку. */
export type Apart = 'none' | 'place' | 'branch' | 'same' | 'tests' | 'word' | 'release' | 'checking';
export interface BatchView { places: Work[]; place: string | null; ready: string[]; apart: { quest: string; why: Apart }[] }

export type SourceProblem = 'moved' | 'noAccess' | 'sso' | 'gone' | 'empty' | 'offline' | 'noGh' | 'noLogin' | 'notLoaded' | /** Нет места или прав. */ 'disk' | /** Причину не узнали: ответ стоит в примечании. */ 'failed';
export interface SourceView { id: string; problem: SourceProblem | null; note: string | null; lastCommitAt: string | null; git: boolean; /** GitHub ушёл вперёд папки. */ behind: number; /** Репозиторий открыт, и в нём есть выпуск: взять продукт может любой. */ open?: boolean }

export interface LessonView { key: string; check: string; title: string; todo: string; teacher: string; teacherName: string; why: string; wound: boolean; gain: number; stat: Stat }

/** Задание для окна: со своими найденными изменениями, без точки отсчёта. */
export interface TaskView extends Omit<Quest, 'base' | 'list'> { works: Work[]; /** Сданное агентом ждёт проверки: каким по счёту. */ queued?: number; /** Когда для него сняли код. */ shotAt?: string; /** Задание только на эти места проверок. Нет — на все. */ goals?: Goals }

export interface HeroView extends Omit<Hero, 'version' | 'tasks' | 'focus' | 'archived' | 'batch'> {
  /** `live` — проверка идёт прямо сейчас. */
  batch?: Batch & { live: boolean };
  /** Старые записи истории: сколько их и в каком файле. */
  archive?: { count: number; path: string };
  /** Вместе с просто открытыми: у них `open` и нет `edited`. */
  tasks: TaskView[];
  growth: Growth;
  level: HeroLevel;
  /** Уровень одним словом. null — герой не изучен. */
  grade: Grade | null;
  /** Каким станет уровень на каждой ступени и что на ней без ответа; у неизученного пусто. */
  ready: Readiness[];
  stale: boolean;
  sourceViews: SourceView[];
  quests: QuestPlan[];
  /** Что исправить первым. null — исправлять нечего. */
  focus: FocusView | null;
  /** Что закроет только владелец: по коду этого не видно. */
  owner: string[];
  /** Что ждёт первого выпуска, и выше какого уровня до него не подняться. */
  waiting: string[];
  ceiling: number | null;
  lessons: LessonView[];
  /** Почему нет уроков. */
  noLessons: string | null;
  /** Ответов ещё нет: тип можно сменить. */
  canRetype: boolean;
  /** Находки, о важности которых ещё не спрашивали. null — таких нет. */
  unranked: Unranked | null;
  /** Модель может выбрать, что исправить первым. null — выбирать не из чего. */
  choice: Choice | null;
}
/** `of` — сколько мест она сравнит. `asks` — больше запросов не понадобится, вместе с вопросами о важности. `note` — почему не вышло в прошлый раз. */
export interface Choice { of: number; asks: number; note: string | null }
/** `asks` — больше запросов не понадобится. `gone` — строк уже нет в коде, спросить не о чем. `note` — почему в прошлый раз вышло не всё. */
export interface Unranked { flaws: number; /** У скольких из них важности нет совсем: остальным нужно только подтвердить «критично». */ blank: number; asks: number; gone: number; note: string | null }

export type JobKind = 'assess' | 'recheck' | 'trial' | 'rank' | 'download';
export type StepMode = 'hunt' | 'second';
export interface StatProgress {
  stat: Stat;
  state: 'waiting' | 'running' | 'done' | 'failed';
  step: string | null;
  /** Зачем он это смотрит, словами модели: без ключей и в одну строку. Исполнитель не сказал — null. */
  why: string | null;
  /** Не первый проход: ищут исключения или спрашивают второе мнение. */
  mode: StepMode | null;
  note: string | null;
  /** Сколько раз исполнитель обратился к проекту. */
  steps: number;
  startedAt: string | null;
  endedAt: string | null;
}
export interface TrialProgress {
  phase: 'copy' | 'install' | 'clean' | 'plan' | 'fight' | 'extras';
  clean: number;
  attacks: Attack[];
  current: { title: string; file: string } | null;
  bet: number;
  log: string;
}
/** Этап проверки задания: что изменилось, чтение кода, расчёт программы, запуск тестов, поиск исключений, второе мнение. */
export type CheckPhase = 'look' | 'read' | 'count' | 'test' | 'hunt' | 'second';
/** `plan` — чего ждём по порядку. Поиск исключений может не понадобиться, второе мнение появляется по ходу. */
export interface CheckProgress { plan: CheckPhase[]; at: CheckPhase }

export interface Job {
  id: string;
  kind: JobKind;
  heroId: string;
  by: Effort | null;
  startedAt: string;
  stopping: boolean;
  stats: StatProgress[];
  trial: TrialProgress | null;
  /** Какое задание проверяем. */
  quest: string | null;
  /** Ход проверки задания. */
  check: CheckProgress | null;
  /** Проверку запустил агент. */
  agent?: string;
  /** Доля готового, 0–1, для загрузки. */
  done: number | null;
  note: string | null;
}

export interface Settings {
  version: 1;
  welcomed: boolean;
  last: Effort | null;
  /** Язык программы. Меняет его главный процесс: вместе с окном и меню. */
  language: LangChoice;
  /** Ходить в сеть при оценке: osv.dev, npm, endoflife.date, адреса из файлов проекта, данные GitHub. */
  net: boolean;
  /** Самим искать, скачивать и ставить новые версии программы. Читает и главный процесс, прямо из файла. */
  updates: boolean;
  /** Отвечать агентам этого Mac через MCP. */
  agents: boolean;
  /** Показывать агенту всех героев, а не только того, в чьей папке он работает. */
  agentsAll: boolean;
  /** Принимать у агентов работу на проверку: каждая тратит подписку. */
  agentsSubmit: boolean;
  /** Суточный предел проверок, которые запускают агенты. null — без предела. */
  agentsPerDay: AgentDay;
  /** Модели по API. Удалённое остаётся здесь без ключа: по нему видно, кто читал код. */
  apis: ApiLink[];
  /** Цены моделей, которые вписал человек. */
  prices: OwnPrice[];
}

/** Цена модели у сервиса. `host` — узел с портом, без пути: в пути мог бы оказаться ключ. */
export interface OwnPrice extends Price { host: string; model: string }

/** Запуск, где модель ответила, и во что он обошёлся. */
export interface SpendRun extends Cost {
  id: string;
  /** `name: null` — имени не узнали: файл не прочитался. */
  hero: { id: string; name: string | null; removed?: true };
  at: string;
  /** День начала по часам этого Mac. */
  day: string;
  pays: Pays;
  runner: RunnerId | null;
  model: string;
  input: number;
  output: number;
  cached: number | null;
  /** Где можно вписать свою цену; нет — она ничего бы не изменила. */
  host?: string;
  /** Уже вписанная цена. */
  price?: Price;
  /** Сервис не сказал, сколько взято из кэша. */
  blind?: true;
}
/** `missing` — у кого прочиталось не всё; null — имени не узнали. */
export interface Spending { runs: SpendRun[]; missing: (string | null)[] }

export interface ApiLink { id: ApiId; name: string; url: string; model: string; /** Подключено с ключом. */ key: boolean; removed?: boolean }

export interface RunnerView {
  id: RunnerId;
  name: string;
  vendor: string;
  /** `stopped` — узнать не успели: поиск прервали. */
  state: 'ready' | 'missing' | 'login' | 'old' | 'limit' | 'offline' | 'stopped';
  version: string | null;
  pays: 'subscription' | 'key' | null;
  note: string | null;
  until: string | null;
  models: { id: string; name: string; efforts: string[] }[];
  /** Остальные модели: подсказкой при вводе имени. */
  more?: string[];
  freeModel: boolean;
}

export interface GithubView { state: 'unknown' | 'ready' | 'missing' | 'login' | 'offline' | /** Узнавать перестали: человек отменил или вышел срок. */ 'stopped'; login: string | null; note: string | null }

/** Обновление программы. Его ведёт главный процесс, сценарии о нём не знают. */
export interface UpdateView {
  /** Версия, которая работает сейчас. */
  version: string;
  /**
   * `source` — собрана не из выпуска, обновлять неоткуда; `place` — открыта с диска, куда нельзя писать;
   * `found` — нашли и ждём слова человека; `verifying` — скачано, macOS сверяет подпись; `ready` — можно ставить.
   */
  phase: 'source' | 'place' | 'idle' | 'checking' | 'current' | 'found' | 'loading' | 'verifying' | 'ready' | 'installing' | 'failed';
  /** Найденная версия. */
  next: string | null;
  percent: number;
  /** Когда GitHub последний раз ответил. */
  checkedAt: string | null;
  failed: { at: 'check' | 'load' | 'install'; why: 'offline' | 'stuck' | 'signature' | 'broken' | 'space' | 'system' | 'other' } | null;
}

/** Долгая работа, у которой нет героя или строки в его карточке. */
export type WaitKind = 'runners' | 'heroes' | 'recount' | 'claude' | 'repos' | 'repo' | 'type' | 'folder' | 'tests' | 'start' | 'cleanup';
export interface Wait { kind: WaitKind; startedAt: string }

/** Доступ для агентов. `last` помним, пока приложение открыто: агент называет себя сам, это подсказка, а не журнал. */
export interface AgentsView { /** Сокет открыт. */ on: boolean; /** Почему не открылся. */ problem: string | null; last: AgentSeen | null }
/** Кто и когда обращался; `did` — если взял или сдал задание либо возразил. */
export interface AgentSeen { who: string; at: string; did?: { what: 'take' | 'submit' | 'object'; title: string; hero: string } }

export interface AppState {
  ready: boolean;
  heroes: HeroView[];
  runners: RunnerView[];
  runnersAt: string | null;
  github: GithubView;
  settings: Settings;
  agents: AgentsView;
  jobs: Job[];
  /** Что ищем и спрашиваем прямо сейчас: каждое можно прервать через `cancelWait`. */
  waits: Wait[];
  /** Ключи в окружении, которыми мы не пользуемся. */
  ignoredKeys: string[];
  /** Забытые копии испытаний. */
  leftovers: { path: string; at: string }[];
  /** Герои, которых не удалось прочитать: файлы на месте, мы их не трогаем. */
  problems: string[];
  /** Герои, открытые из прежней копии: их файл был повреждён. */
  restored: string[];
  /** Последнее не записалось на диск: почему. Оно цело в памяти, пока открыта программа. null — всё записано. */
  unsaved: string | null;
}

export interface Candidate {
  source: Source;
  name: string;
  detail: string;
  at: string | null;
  type: HeroType;
  typeBy: string | null;
  /** Уже входит в героя. */
  heroId: string | null;
}

export interface Draft { name: string; about: string; type: HeroType; stage: Stage; /** Что не прокачиваем. */ off: Stat[]; beast: Beast; hue: Hue; sources: Source[] }

export interface FilePreview { file: string; line: number; lines: string[]; from: number; path: string | null }
export type { Gain, Verdict };

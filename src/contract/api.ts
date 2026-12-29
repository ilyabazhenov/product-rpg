import type { Kind } from '../core/accepted.ts';
import type { Price } from '../core/prices.ts';
import type { ApiId, Flaw, HeroType, Stage, Stat, Verdict } from '../core/types.ts';
import type { Usage } from '../core/usage.ts';
import type { LangChoice } from '../lang/index.ts';
import type { AppState, BatchView, Candidate, Changes, Draft, Effort, FilePreview, Only, Settings, Source, Spending, UpdateView, WaitKind } from './state.ts';

/** Ответ на запрос, который человек отменил сам: ошибкой его не показываем. */
export const STOPPED = 'Остановлено';

/** Что прервать в форме подключения: поиск моделей или пробу ключа. Без этого — всё. */
export type ApiWork = 'models' | 'probe';

/** Запросы окна к сценариям. Ошибка приходит текстом для пользователя. */
export interface Api {
  state(): AppState;
  refreshRunners(): void;
  refreshHeroes(): void;
  saveSettings(patch: Partial<Pick<Settings, 'welcomed' | 'net' | 'updates' | 'last' | 'agents' | 'agentsAll' | 'agentsSubmit' | 'agentsPerDay'>>): void;

  /** Модели сервиса по адресу и ключу; `models: null` — списка он не отдаёт. Ничего не сохраняет. */
  apiModels(url: string, key: string): { url: string; models: { id: string; name: string }[] | null };
  /** Подключить модель: сохраняем, только если она прочитала пробный файл. */
  addApi(draft: { name: string; url: string; key: string; model: string }): ApiId;
  setApiKey(id: ApiId, key: string): void;
  removeApi(id: ApiId): void;
  /** Прервать поиск моделей или пробу. */
  cancelApi(work?: ApiWork): void;

  /** Прервать поиск или опрос этого вида. */
  cancelWait(kind: WaitKind): void;

  claudeProjects(): Candidate[];
  inspectFolder(path: string): Candidate;
  repos(): Candidate[];
  /** `kind` — под каким видом показать ход: репозиторий добавляют или только узнают его тип. */
  inspectRepo(link: string, kind?: 'repo' | 'type'): Candidate;

  addHero(draft: Draft): string;
  updateHero(id: string, patch: { name?: string; /** Только пока героя не изучали: ответы одного типа другому не подходят. */ type?: HeroType; /** Для кого продукт: набор проверок станет другим, ответы останутся. */ stage?: Stage; /** Что не прокачиваем: от этих характеристик остаются только обязательные проверки, ответы целы. */ off?: Stat[]; /** Продукт открыт всем, но ступень прежняя: больше не спрашивать. */ keepStage?: true; about?: string; mayTeach?: boolean; chats?: boolean; testCommand?: string }): void;
  addSource(id: string, source: Source): void;
  removeSource(id: string, sourceId: string): void;
  moveFolder(id: string, sourceId: string, path: string): void;
  setBranch(id: string, sourceId: string, branch: string): void;
  /** Удаление с возвратом: `restoreHero` вернёт, пока приложение открыто. */
  removeHero(id: string): void;
  restoreHero(id: string): void;
  /** Загрузить копии репозиториев, которых нет или которые не загрузились. */
  reload(id: string): void;
  download(id: string, sourceId: string, parent: string): void;
  /** Прерванное закрытием программы скачивание: начать снова или забыть. */
  leftDownload(id: string, sourceId: string, again: boolean): void;

  /** Нет `only` — читаем весь продукт. */
  assess(id: string, stats: Stat[], by: Effort, allowReader: boolean, only?: Only): void;
  /** Что изменилось с прежних ответов: исполнителя не спрашиваем. */
  changesOf(id: string, stats: Stat[], by: Effort): Changes;
  /** Узнать важность старых находок прежним исполнителем и с прежним согласием. Продукт заново не оцениваем. */
  rankFlaws(id: string): void;
  /** Выбрать, что исправить первым: сначала важность старых находок, потом сам выбор. */
  pickFocus(id: string): void;
  resume(id: string, by: Effort | null): void;
  forgetLeft(id: string): void;
  /** Вернуть незаконченную оценку, пока приложение открыто. */
  bringBackLeft(id: string): void;
  stop(jobId: string): void;

  dispute(id: string, check: string, verdict: Verdict, why: string): void;
  undispute(id: string, check: string): void;
  /** Принять находку: пока место узнаётся, ответ она не понижает. */
  acceptFlaw(id: string, check: string, flaw: Flaw, kind: Kind, why: string): void;
  /** Ответить на возражение агента: согласиться значит принять находку. */
  decideObjection(id: string, check: string, at: string, agree: boolean): void;
  /** Вернуть принятую находку. `at` — когда её приняли. */
  returnFlaw(id: string, check: string, at: string): void;
  /** Что известно о пользователях; пустая форма убирает прежнюю. */
  saveUsage(id: string, usage: Usage): void;
  preview(id: string, file: string, line: number): FilePreview;
  seen(id: string): void;

  /** Открыть задание: только показать, в работу оно не берётся. Возвращает его номер; такое уже есть — номер прежний. */
  showQuest(id: string, key: string): string;
  showLesson(id: string, key: string): string;
  showAttack(id: string, attackId: string): string;
  /** Первая правка делает открытое задание черновиком. */
  editQuest(id: string, quest: string, text: string): void;
  /** Ссылка, открывающая чат; окно само открыть её не может. */
  startQuest(id: string, quest: string): string;
  /** Текст задания, чтобы унести его в другую программу; задание считается начатым. */
  copyQuest(id: string, quest: string): string;
  /** Убрать задание из работы или черновик. */
  dropQuest(id: string, quest: string): void;
  /** Снять из очереди сданное агентом: дальше проверяет только человек. */
  unqueueQuest(id: string, quest: string): void;
  /** Вернуть убранное, пока приложение открыто. */
  bringBackQuest(id: string, quest: string): void;
  /** Какие задания войдут в общую проверку и почему остальные нет. */
  batchOf(id: string, workPath: string | null): BatchView;
  /** Проверить несколько заданий по очереди: код снимаем один раз. */
  checkAll(id: string, quests: string[], workPath: string, by: Effort | null, allowReader: boolean): void;
  /** Снять ждущие и остановить идущую. Сдачи агентов остаются. */
  stopAll(id: string): void;
  resumeBatch(id: string): void;
  /** Убрать итог или прерванную проверку. */
  forgetBatch(id: string): void;
  checkQuest(id: string, quest: string, workPath: string | null, by: Effort | null, allowReader: boolean): void;

  trial(id: string, bet: number, tests: { command: string; install: string | null }, by: Effort, allowReader: boolean): void;
  guessTests(id: string): { command: string | null; install: string | null; seconds: number | null; why: string | null; /** Команда самого проекта. */ guess: string | null; /** Что ещё запустим: всегда и только вместе с командой проекта. */ extra: { always: string[]; own: string[] } };
  disputeAttack(id: string, attackId: string): void;
  removeLeftovers(): void;
  /** Расход по запускам за всё время. В состоянии его нет: оно уходит в окно несколько раз в секунду. */
  spending(): Spending;
  /** Вписать свою цену модели; null — убрать. */
  setPrice(host: string, model: string, price: Price | null): void;
  /** Записать героев, которые не записались раньше. */
  saveAgain(): void;
}

export type Method = keyof Api;
export type Args<M extends Method> = Parameters<Api[M]>;
export type Result<M extends Method> = ReturnType<Api[M]>;

/** Список закрыт: окно не может попросить ничего другого. */
export const METHODS: readonly Method[] = [
  'state', 'refreshRunners', 'refreshHeroes', 'saveSettings', 'apiModels', 'addApi', 'setApiKey', 'removeApi', 'cancelApi', 'cancelWait', 'claudeProjects', 'inspectFolder', 'repos', 'inspectRepo', 'addHero', 'updateHero',
  'addSource', 'removeSource', 'moveFolder', 'setBranch', 'removeHero', 'restoreHero', 'reload', 'download', 'leftDownload', 'assess', 'changesOf', 'rankFlaws', 'pickFocus', 'resume', 'forgetLeft', 'bringBackLeft', 'stop', 'dispute', 'undispute', 'acceptFlaw', 'returnFlaw', 'decideObjection', 'saveUsage',
  'preview', 'seen', 'showQuest', 'showLesson', 'showAttack', 'editQuest', 'startQuest', 'copyQuest', 'dropQuest', 'unqueueQuest', 'bringBackQuest', 'checkQuest', 'batchOf', 'checkAll', 'stopAll', 'resumeBatch', 'forgetBatch', 'trial', 'guessTests', 'disputeAttack', 'removeLeftovers', 'spending', 'setPrice', 'saveAgain',
];

/** Код программы. Сюда же пишут о сбоях. */
export const REPO = 'https://github.com/ilyabazhenov/product-rpg';
export const NEW_ISSUE = `${REPO}/issues/new`;

/** Что умеет само окно приложения, без сценариев. */
export interface Shell {
  pickFolder(): Promise<string | null>;
  openChat(url: string): Promise<boolean>;
  openWeb(url: string): Promise<void>;
  reveal(path: string): Promise<void>;
  copy(text: string): Promise<void>;
  /** Показать журнал сбоев в Finder. */
  journal(): Promise<void>;
  /** Открыть список лицензий библиотек. false — в этой сборке его нет. */
  licenses(): Promise<boolean>;
  /** Программа, через которую к приложению подключаются агенты. null — приложение открыто оттуда, где не останется. */
  agent(): Promise<{ command: string; args: string[] } | null>;
  /** Поднять сценарии заново, когда данные не открылись. */
  restart(): Promise<void>;
  /** Сменить язык. Ответ — почему не вышло; вышло — окно откроется заново. */
  language(choice: LangChoice): Promise<string | null>;
  /** Обновление программы. Работает и когда данные не открылись. */
  update(): Promise<UpdateView>;
  checkUpdate(): Promise<void>;
  downloadUpdate(): Promise<void>;
  /** Прервать проверку или загрузку обновления. */
  cancelUpdate(): Promise<void>;
  /** Поставить скачанное и открыться заново. Пока что-то идёт, ничего не делает. */
  installUpdate(): Promise<void>;
}

/** Экраны, на которые ведёт меню программы. */
export type MenuPlace = 'settings' | 'add' | 'armory';

export interface Bridge extends Shell {
  call<M extends Method>(method: M, ...args: Args<M>): Promise<Result<M>>;
  onState(listener: (s: AppState) => void): () => void;
  onUpdate(listener: (v: UpdateView) => void): () => void;
  /** В меню выбрали «Проверить обновления»: пора показать, что вышло. */
  onShowUpdate(listener: () => void): () => void;
  /** Программа закрывается: дописать набранное. Она ждёт ответа, но недолго. */
  onLeave(listener: () => Promise<void>): () => void;
  /** В меню выбрали экран. */
  onMenu(listener: (to: MenuPlace) => void): () => void;
}

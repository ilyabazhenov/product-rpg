import { choiceOf, isChoice, lang, langOf, setLang, type Lang, type LangChoice } from '../lang/index.ts';
import { explain } from '../platform/trouble.ts';
import { words } from './words/index.ts';

export interface LanguageDeps {
  /** Первый язык Mac. */
  first: () => string | undefined;
  updating: () => boolean;
  quitting: () => boolean;
  /** Записать выбор. `over` — сценарии должны закончиться: дальше их поднимут на другом языке. */
  save: (choice: LangChoice, over: boolean) => Promise<{ over: boolean; why: string | null }>;
  /** Настройки, как они лежат на диске. */
  saved: () => Promise<unknown>;
  close: () => Promise<void>;
  /** Поднять сценарии заново. `changed` — на другом языке: тогда заново открываем и окно с меню, иначе оно остаётся и покажет причину. */
  reopen: (changed: boolean) => void;
  /** Сколько ждать ответа сценариев. */
  waitMs?: number;
}

const WAIT = 10_000;

/** Смена языка: сценарии проверяют, что свободны, пишут выбор и закрываются, а мы поднимаем всё заново. Отказ ничего не меняет. Нет ответа — язык тот, что успел лечь на диск. */
export class Language {
  private busy = false;
  private readonly d: LanguageDeps;
  constructor(d: LanguageDeps) { this.d = d; }

  /** Идёт смена: обновление в этот миг не ставим. */
  get changing(): boolean { return this.busy; }

  static start(saved: unknown, first: string | undefined): Lang { const l = langOf(choiceOf(saved), first); setLang(l); return l; }

  async change(choice: unknown): Promise<void> {
    const w = words().language;
    if (!isChoice(choice)) throw new Error(w.wrong);
    if (this.busy) throw new Error(w.changing);
    if (this.d.updating()) throw new Error(w.updating);
    if (this.d.quitting()) throw new Error(w.leaving);
    this.busy = true;
    try {
      const to = langOf(choice, this.d.first());
      const was = lang();
      const { over, why } = await this.save(choice, to !== was);
      if (over) {
        await this.d.close();
        const next = why === null ? to : langOf(choiceOf(await this.d.saved()), this.d.first());
        // Пока писали, программу могли закрыть: поднимать её заново не нужно.
        if (this.d.quitting()) return;
        setLang(next);
        this.d.reopen(lang() !== was);
        if (lang() === to) return;
      }
      if (why !== null) throw new Error(why);
    } finally { this.busy = false; }
  }

  /** Сценарии зависли или закрылись посреди записи — поднимаем их заново: успел ли выбор записаться, скажет файл. Менялась одна настройка, а не язык — только отказ: ради неё работу не прерываем. */
  private async save(choice: LangChoice, over: boolean): Promise<{ over: boolean; why: string | null }> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(words().language.silent)), this.d.waitMs ?? WAIT); });
    try { return await Promise.race([this.d.save(choice, over), late]); } catch (e) { return { over, why: explain(e) }; } finally { clearTimeout(timer); }
  }
}

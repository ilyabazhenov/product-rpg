import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';

/** Больше не храним: прежняя половина лежит рядом, в файле `.old`. */
const MAX = 500_000;
/** Одна запись: длинный след ошибки важен началом. */
const LINE = 4_000;

/** Журнал сбоев. Пишется сразу: после падения дописать уже некому. Сам не бросает: он нужен, как раз когда всё сломалось. */
export class Journal {
  readonly path: string;
  private readonly max: number;
  constructor(path: string, max = MAX) { this.path = path; this.max = max; }

  write(from: string, text: string): void {
    // Домашняя папка — это имя человека, а журнал он пошлёт нам.
    const said = text.replaceAll(homedir(), '~').trim().slice(0, LINE);
    if (!said) return;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      if ((statSync(this.path, { throwIfNoEntry: false })?.size ?? 0) > this.max) renameSync(this.path, `${this.path}.old`);
      appendFileSync(this.path, `${new Date().toISOString()} ${from}: ${said}\n`, { mode: 0o600 });
    } catch { /* диск полон или закрыт: сказать об этом журналу нечем */ }
  }
}

import { homedir } from 'node:os';
import { dirname } from 'node:path';

/** Что стоит в ошибке, когда отказала система: место кончилось, прав нет. */
interface Refusal { code?: unknown; path?: unknown }

/** Отказал диск: нет места или прав. */
export const isRefusal = (e: unknown): boolean => ['ENOSPC', 'EDQUOT', 'EPERM', 'EACCES', 'EROFS'].includes(String((e as Refusal | null)?.code));

/** Текст ошибки для человека. Системный текст не говорит, что делать, поэтому отказ диска называем своими словами. Точки в конце нет: её ставит экран. */
export function explain(e: unknown): string {
  const { code, path } = (typeof e === 'object' && e !== null ? e : {}) as Refusal;
  // Временный файл рядом с настоящим человеку ничего не скажет: называем папку.
  const at = typeof path === 'string' && path !== '' ? (path.endsWith('.tmp') ? dirname(path) : path).replace(homedir(), '~') : null;
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'На диске нет места. Освободите его и повторите';
  // Так macOS закрывает «Документы», «Рабочий стол» и чужие диски: права в Finder тут не помогут.
  if (code === 'EPERM') return `macOS не пускает${at ? ` к ${at}` : ' к файлам'}. Откройте «Системные настройки → Конфиденциальность и безопасность → Файлы и папки», разрешите доступ ProductRPG и повторите`;
  if (code === 'EACCES') return `Нет доступа${at ? ` к ${at}` : ' к файлам'}. Откройте свойства папки в Finder, разрешите чтение и запись и повторите`;
  if (code === 'EROFS') return `Диск открыт только для чтения${at ? `: ${at}` : ''}. Перенесите папку на диск, куда можно писать, и повторите`;
  return e instanceof Error ? e.message : String(e);
}

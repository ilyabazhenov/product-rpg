import { mark } from './marks.ts';
import type { Answer, Verdict } from './types.ts';
import { W } from './words/index.ts';

const DAY = 86_400_000;
export const STALE_DAYS = 30;

/** Причина у ответа по прежним условиям проверки. По ней же узнаём, что ответ пора пересчитать. */
export const OUTDATED = mark('outdated');
/** Пометка второго мнения, когда три запуска ответили по-разному. */
export const SPLIT = mark('split');

/** Герой тускнеет, если оценке больше 30 дней и после неё были коммиты. */
export function isStale(assessedAt: string | undefined, lastCommitAt: string | undefined, now: number): boolean {
  if (!assessedAt || !lastCommitAt) return false;
  const at = Date.parse(assessedAt);
  return now - at > STALE_DAYS * DAY && Date.parse(lastCommitAt) > at;
}

/** Файлы, на которых держится ответ, вместе с защитой, снявшей опасность. */
export const filesOf = (a: Answer): string[] => [...new Set([...a.evidence.map((e) => e.file), ...(a.probe?.flaws ?? []).map((f) => f.recheck?.file)].filter((f) => f !== undefined))];

/**
 * Ответ изменился, а связанные файлы нет: уровень молча не двигаем, нужно второе мнение.
 * `changed` — файлы, изменившиеся между оценками; null — узнать нельзя, тогда считаем, что менялось.
 */
export function needsSecondOpinion(before: Answer | undefined, after: Verdict, files: readonly string[], changed: readonly string[] | null): boolean {
  if (!before || before.verdict === after || before.judge.by !== 'model') return false;
  // «Неизвестно» стало ответом: нашлось доказательство, а не передумал судья.
  if (before.verdict === 'unknown') return false;
  if (changed === null) return false;
  const set = new Set(changed);
  return ![...filesOf(before), ...files].some((f) => set.has(f));
}

/** Мнение программы: под оспоренным ответом лежит её собственный. */
export const ofProgram = (a: Answer | undefined): Answer | undefined => (a?.judge.by === 'user' ? a.before : a);

/** Слово человека поверх ответа программы. Места под ним — её нынешние: по ним считают раздел задания и совет выпускать. */
export function under({ probe: _, known: __, ...word }: Answer, now: Answer): Answer {
  return { ...word, ...(now.probe ? { probe: now.probe } : {}), ...(now.known ? { known: now.known } : {}), before: now };
}

/**
 * Единственное правило записи. Оспоренное пользователем остаётся за ним: обновляется только мнение программы.
 * Исключение — проверка сделанного задания: доказанный ответ заменяет «нет» и «почти» пользователя.
 */
export function accept(was: Answer | undefined, now: Answer, quest = false): Answer {
  // Форма владельца закрывает прежний ответ, но не стирает: снимут «для себя» — он вернётся, и слово пользователя вместе с ним.
  if (now.judge.by === 'owner') { const own = was?.judge.by === 'owner' ? was.before : was; return own ? { ...now, before: own } : now; }
  if (was?.judge.by !== 'user') return now;
  if (quest && now.verdict !== 'unknown' && was.verdict !== 'yes') return now;
  return under(was, now);
}

/** Спор не решён: ответ остался прежним только потому, что судить было некому. */
export const NO_SECOND = mark('noSecond');

/**
 * Второе мнение решает спор: побеждает ответ, который оно подтвердило. Нет мнения — остаётся прежний.
 * Три разных ответа — не знает никто: «неизвестно», а не молчаливое «да».
 */
export function settle(before: Answer, next: Answer, second: Verdict | null): Answer {
  if (second === next.verdict) return { ...next, second: W.second.confirmed };
  if (second === null || second === 'unknown') return { ...before, second: NO_SECOND };
  if (second !== before.verdict) return { ...next, verdict: 'unknown', why: W.second.three(next.why), second: SPLIT };
  // Подтвердила его нынешняя модель: теперь это и её ответ. Иначе он числился бы за прежней, и его спрашивали бы при каждом пересчёте.
  return { ...before, at: next.at, judge: next.judge, second: W.second.kept };
}

import { NO_SECOND, SPLIT } from './change.ts';
import { NO_FORM, UNPROVEN, verifyEvidence, type EvidenceReader, type Freshness } from './evidence.ts';
import { isBlind } from './held.ts';
import { huntable, MAPPED, MASK, stillThere } from './refute.ts';
import type { Answer, Check, Evidence, Probe, RunnerId } from './types.ts';

/** Что делать с прежним ответом: спросить заново, искать исключения только в изменённом, узнать у модели, задела ли его правка, оставить. */
export type Fate = 'ask' | 'hunt' | 'sift' | 'keep';

/** Чем отвечают теперь. */
export interface Now {
  by: { runner: RunnerId; model: string; effort: string };
  /** Чаты читать разрешено. */
  chats: boolean;
  /** Когда вышел последний выпуск; не знаем — молчим. */
  releasedAt?: string | null;
  /** Последняя метка версии. У простой метки своей даты нет, поэтому сверяем имя. */
  tag?: string | null;
}

/** Ответ зависит от выпуска: новый выпуск отменяет прежний ответ. */
export const onRelease = (check: Check): boolean => check.release === true || check.after === 'version';

/** Поиск исключений дошёл до конца и ничего не потерял: дальше хватит посмотреть изменённое. */
export const finished = (p: Probe): boolean => p.outcome !== 'skipped' && !p.note && !p.cut && !p.map?.left;

/** Ответа не вышло по нашей вине: с тем же кодом он может стать другим. */
const isOurs = (a: Answer): boolean => a.second === NO_SECOND || (a.verdict === 'unknown' && (a.why.startsWith(UNPROVEN) || a.why === NO_FORM || a.second === SPLIT));

/** Годится ли прежний ответ, если код не менялся. `model` — как модель назвали при выборе. */
export function stands(a: Answer | undefined, check: Check, model: string | null, now: Now): a is Answer {
  if (a?.judge.by !== 'model' || a.checkVersion !== check.version) return false;
  if (a.judge.runner !== now.by.runner || model !== now.by.model || a.judge.effort !== now.by.effort) return false;
  if (isOurs(a) || (isBlind(a) && now.chats)) return false;
  if (a.probe ? !finished(a.probe) : huntable(a, check)) return false;
  // Список опасных мест тогда ещё не составляли: просмотрены ли они, неизвестно.
  if (check.id === MAPPED && a.probe && !a.probe.map) return false;
  if (!onRelease(check)) return true;
  // Старый ответ метки не помнит: какой выпуск он видел, неизвестно.
  if (a.tag === undefined || (typeof now.tag === 'string' && a.tag !== now.tag)) return false;
  return !(now.releasedAt && Date.parse(now.releasedAt) > Date.parse(a.at));
}

/** Ответ, каким он был до поиска исключений. null — поиск не закончен или до него «да» не было: чистый поиск такой ответ до «да» не поднимет. */
export function firstOf(a: Answer): Answer | null {
  const p = a.probe;
  if (!p || p.was !== 'yes' || !finished(p)) return null;
  const said = p.first ?? (p.outcome === 'clean' && a.verdict === 'yes' ? { why: a.why, evidence: a.evidence } : null);
  return said && { id: a.id, verdict: 'yes', why: said.why, evidence: said.evidence, judge: a.judge, at: a.at, checkVersion: a.checkVersion };
}

/** На чём держится ответ. Находки поиска сюда не входят: о них судит сам поиск. */
const proofOf = (a: Answer): Evidence[] => (a.probe?.first?.evidence ?? a.evidence).filter((e) => e.status !== 'failed');

/** Прежние доказательства всё ещё на месте и не устарели. Адреса в сети не открываем. */
export async function holds(a: Answer, check: Check, reader: EvidenceReader, fresh: Freshness): Promise<boolean> {
  const list = proofOf(a);
  if (list.length === 0) return a.verdict === 'unknown';
  for (const e of list) {
    if (e.kind === 'url') continue;
    // Секрет в сохранённой цитате спрятан: дословно её в файле нет.
    if (e.file && e.quote && MASK.test(e.quote)) {
      const lines = await reader.lines(e.file);
      if (!lines || stillThere(lines, { what: '', harm: false, file: e.file, quote: e.quote, ...(e.line ? { line: e.line } : {}) }) === null) return false;
    } else if ((await verifyEvidence(e, check, reader, fresh)).status === 'failed') return false;
  }
  return true;
}

export interface Seen {
  /** Файлы, изменённые с прежнего ответа; null — узнать нельзя. */
  changed: readonly string[] | null;
  /** Доказательства на месте. */
  holds: boolean;
  /** Правка коснулась строк, на которых держится ответ или находка. */
  touched: boolean;
  /** Из них — строк, на которых держался ответ до поиска. */
  base: boolean;
  /** Менялось то, о чём судят проверки: свой код, а у слайдов и документов — любой файл. */
  own: boolean;
}

/** Задетый ответ: искать только в изменённом можно, если первый ответ был «да» и цел. */
export const struck = (a: Answer, s: Pick<Seen, 'base'>): Fate => (firstOf(a) && !s.base ? 'hunt' : 'ask');

/** Судьба ответа, который годится сам по себе. */
export function fateOf(a: Answer, check: Check, s: Seen): Fate {
  if (s.changed === null || !s.holds) return 'ask';
  if (s.changed.length === 0) return 'keep';
  // Новая дыра в новом файле не задевает ни одной прежней строки: у обязательных проверок ищем её всегда.
  // «Не подходит» отменяет новый файл, а искать исключения у такого ответа не от чего.
  if (check.wound && check.hunt && a.verdict === 'na' && s.own) return 'ask';
  if (s.touched || (check.wound && a.probe && s.own)) return struck(a, s);
  return 'sift';
}

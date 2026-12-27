import { inForce, isPending, type Objection } from './accepted.ts';
import type { Kit } from './checks.ts';
import { inChats, inFacts } from './evidence.ts';
import { endsMarked, startsMarked } from './marks.ts';
import type { Answer, Answers, Check, Flaw } from './types.ts';

/** Что о герое решает, кому отдать проверку: агенту, владельцу или никому до первого выпуска. */
export interface HeldFrom {
  answers: Answers;
  chats: boolean | null;
  /** Модель сказала, что нынешняя версия ещё не выходила. */
  unreleased: boolean;
  /** Что программа увидела сама. Нет — посмотреть не вышло. */
  release?: { seen: boolean };
  objections?: Objection[];
}

/** Искали везде, кроме чатов, а их чтение не разрешено: «да» здесь даёт только человек. */
export const isBlind = (a: Answer | undefined): boolean => a?.verdict === 'unknown' && endsMarked('blind', a.why);

/** Старый ответ: модель сама сказала «неизвестно» из-за чатов, а программа этого тогда не помечала. */
export const isBlindOld = (a: Answer | undefined): a is Answer => a?.verdict === 'unknown' && a.judge.by === 'model' && !a.second && !isBlind(a) && !a.evidence.some((e) => inChats(e.file)) && !startsMarked('unproven', a.why) && /(?<!\p{L})чат/iu.test(a.why);

/**
 * Места, которые надо исправить, чтобы закрыть ответ. Чаще всего это находки поиска исключений.
 * У проверки, которой нужны чаты, местами служат и строки, показанные при ответе «нет»: «да» она без чатов не получит, и судить работу больше не по чему.
 */
export function placesOf(a: Answer | undefined, check: Check | undefined): Flaw[] {
  if (!a || (a.verdict !== 'no' && a.verdict !== 'almost')) return [];
  if (a.probe?.outcome === 'found' && a.probe.flaws.length > 0) return a.probe.flaws;
  if (!check?.chats) return [];
  return a.evidence.flatMap((e): Flaw[] => (e.kind === 'quote' && e.status === 'verified' && e.file && e.quote && !inFacts(e.file)
    ? [{ what: a.why, harm: false, file: e.file, quote: e.quote, ...(e.line ? { line: e.line } : {}) }] : []));
}

/** Проверки, которые по коду не закрыть: чаты читать не разрешили, а исправлять в коде нечего. Отвечает владелец. */
export const forOwner = (kit: Kit, h: HeldFrom): string[] => (h.chats === true ? [] : kit.checks.filter((c) => {
  const a = h.answers[c.id];
  return c.chats === true && a?.judge.by === 'model' && (isBlind(a) || ((a.verdict === 'no' || a.verdict === 'almost') && placesOf(a, c).length === 0));
}).map((c) => c.id));

/** Проверки, которые нельзя выполнить, пока нечего скачать, обновить или откатить. Ответ «нет» остаётся и в уровне считается, а заданий нет. Сомнение — обычное «нет». */
export const forRelease = (kit: Kit, h: HeldFrom): string[] => (!h.unreleased || h.release?.seen !== false ? [] : kit.checks.filter((c) => {
  const a = h.answers[c.id];
  return c.release === true && a?.verdict === 'no' && a.judge.by === 'model';
}).map((c) => c.id));

/** Проверки, где агент сказал «закроет только человек» обо всём, что осталось: до ответа человека исправлять в них нечего. */
export const forWord = (kit: Kit, h: HeldFrom): string[] => kit.checks.filter((c) => {
  const a = h.answers[c.id];
  const said = (h.objections ?? []).filter((o) => o.check === c.id && isPending(o) && o.kind === 'checked');
  if (!a || said.length === 0) return false;
  const seen = said.flatMap((o) => (o.flaw ? [inForce(a, o.flaw)] : []));
  return said.some((o) => o.flaw === null) || (a.probe?.flaws ?? []).every((f) => seen.includes(f));
}).map((c) => c.id);

/** Что в задания не идёт. */
export const heldBack = (kit: Kit, h: HeldFrom): ReadonlySet<string> => new Set([...forOwner(kit, h), ...forWord(kit, h), ...forRelease(kit, h)]);

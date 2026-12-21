import { checkById, checksFor } from './checks.ts';
import { inFacts } from './evidence.ts';
import { levelAfter, statLevel, type LevelOptions } from './levels.ts';
import type { Answer, Answers, Evidence, HeroType, Stat } from './types.ts';

/** Проверки, которые чинятся одной работой: обновление платформы закрывает и уязвимость, и поддержку. */
const BUNDLES: { ids: string[]; title: string }[] = [
  { ids: ['Б2', 'Т1'], title: 'Обновить платформу и уязвимые библиотеки' },
  { ids: ['Р2', 'Р3', 'Р9'], title: 'Выпустить новую версию' },
  { ids: ['Г2', 'Г3'], title: 'Привести в порядок правила для агента' },
];

export interface Gain { stat: Stat; from: number; to: number }

export interface QuestPlan {
  /** Постоянный ключ задания: проверки, по которым оно собрано. */
  key: string;
  checks: string[];
  title: string;
  why: string;
  wound: boolean;
  gains: Gain[];
}

/** Отставшие библиотеки, все до одной названные в уязвимых или снятых с поддержки: их обновит то же задание. */
function sameUpdate(answers: Answers): boolean {
  const lines = (answers['Т2']?.evidence ?? []).filter((e) => e.kind === 'measure').flatMap((e) => (e.output ?? '').split('\n')).filter((l) => l.trim() !== '');
  const named = new Set(['Б2', 'Т1'].flatMap((id) => (answers[id]?.why ?? '').toLowerCase().split(/[\s,]+/)));
  return lines.length > 0 && lines.every((l) => { const m = /^(\S+) \S+ → /.exec(l); return m !== null && named.has(m[1]!.toLowerCase()); });
}

const isOpen = (a: Answer | undefined): a is Answer => a !== undefined && (a.verdict === 'no' || a.verdict === 'almost');

function gainsOf(ids: readonly string[], answers: Answers, opts: LevelOptions): Gain[] {
  const stats = [...new Set(ids.map((id) => checkById(id)!.stat))];
  return stats.flatMap((stat) => {
    const from = statLevel(stat, answers, opts).level;
    const to = levelAfter(stat, answers, ids, opts);
    return from === null || to === null ? [] : [{ stat, from, to }];
  });
}

const total = (gains: readonly Gain[]): number => gains.reduce((a, g) => a + g.to - g.from, 0);

/** Одно задание на одну или несколько связанных проверок. */
export function questFor(ids: readonly string[], answers: Answers, opts: LevelOptions = {}, title?: string): QuestPlan {
  const checks = ids.map((id) => checkById(id)!);
  const wounds = new Set(checks.flatMap((c) => statLevel(c.stat, answers, opts).wounds));
  return {
    key: ids.join('+'),
    checks: [...ids],
    title: title ?? checks[0]!.todo,
    why: answers[ids[0]!]?.why ?? '',
    wound: ids.some((id) => wounds.has(id)),
    gains: gainsOf(ids, answers, opts),
  };
}

/**
 * Все задания героя: сначала ранения, потом прирост уровня, потом «нет» раньше «почти».
 * «Неизвестно» заданием не становится: там сначала нужна проверка, а не правка. Форма владельца — тоже: кодом её не исправить.
 */
export function quests(type: HeroType, answers: Answers, opts: LevelOptions = {}): QuestPlan[] {
  const open = checksFor(type).filter((c) => c.by !== 'owner' && isOpen(answers[c.id])).map((c) => c.id);
  const left = new Set(open);
  const out: QuestPlan[] = [];
  for (const b of BUNDLES) {
    const ids = b.ids.filter((id) => left.has(id));
    if (ids.length < 2) continue;
    // Ключ прежний, что бы ни добавилось: по нему узнаётся уже взятое задание.
    const key = ids.join('+');
    if (ids.includes('Б2') && ids.includes('Т1') && left.has('Т2') && sameUpdate(answers)) ids.push('Т2');
    ids.forEach((id) => left.delete(id));
    out.push({ ...questFor(ids, answers, opts, b.title), key });
  }
  for (const id of open) if (left.has(id)) out.push(questFor([id], answers, opts));
  const full = (q: QuestPlan): number => (q.checks.some((id) => answers[id]?.verdict === 'no') ? 1 : 0);
  const order = new Map(open.map((id, i) => [id, i]));
  return out.sort((a, b) =>
    Number(b.wound) - Number(a.wound)
    || total(b.gains) - total(a.gains)
    || full(b) - full(a)
    || order.get(a.checks[0]!)! - order.get(b.checks[0]!)!);
}

/** Как доказательство выглядит в тексте задания. */
export function evidenceLine(e: Evidence): string {
  // Там чужой текст: заголовок обращения или слова из чата. Агенту с правом писать файлы его не передаём.
  if (e.file && inFacts(e.file)) return `${e.file}${e.line ? `:${e.line}` : ''}`;
  if (e.file) return `${e.file}${e.line ? `:${e.line}` : ''}${e.quote ? ` — «${e.quote.trim().slice(0, 160)}»` : ''}`;
  if (e.commit) return `коммит ${e.commit}`;
  if (e.url) return e.url;
  if (e.command) return `${e.command}${e.output ? ` → ${e.output.trim().slice(0, 160)}` : ''}`;
  return e.where?.length ? `искали: ${e.where.join(', ')}` : '';
}

/** Метка в тексте: по ней чат с заданием не попадёт в доказательства перепроверки. */
export const QUEST_MARK = 'Задание ProductRPG';
/** Ссылка принимает до 5000 знаков. */
const TEXT_LIMIT = 4600;

export interface LessonSource { teacher: string; why: string; evidence: Evidence[]; excerpt: string; root: string }
export interface AttackSource { title: string; file: string; before: string; after: string }

export function questText(hero: string, plan: QuestPlan, answers: Answers, extra: { lesson?: LessonSource; attack?: AttackSource } = {}): string {
  const checks = plan.checks.map((id) => checkById(id)!);
  const now = checks.flatMap((c) => {
    const a = answers[c.id];
    if (!a || a.verdict === 'yes') return [];
    const where = a.evidence.filter((e) => e.status !== 'failed').map(evidenceLine).filter(Boolean).slice(0, 3);
    return [`- ${a.why}`, ...where.map((w) => `  ${w}`)];
  });
  const parts = [`${QUEST_MARK}: ${hero}`, `Цель. ${plan.title}.`];
  if (now.length > 0) parts.push(`Что нашли:\n${now.join('\n')}`);
  if (extra.attack) {
    const { title, file, before, after } = extra.attack;
    parts.push(`Тесты не заметили намеренную ошибку: ${title}.\nФайл: ${file}\nБыло: ${before.trim()}\nСтало: ${after.trim()}\nНапишите тест на поведение, а не на эту строку: он должен падать с такой ошибкой и проходить без неё. Саму ошибку в код не вносите.`);
  }
  if (extra.lesson) {
    const l = extra.lesson;
    const paths = l.evidence.flatMap((e) => (e.file ? [`${l.root}/${e.file}${e.line ? `:${e.line}` : ''}`] : []));
    parts.push(`Образец из «${l.teacher}». ${l.why}${paths.length ? `\nГде смотреть: ${paths.slice(0, 4).join(', ')}` : ''}${l.excerpt ? `\nОтрывок:\n${l.excerpt}` : ''}\nПеренесите идею, а не код целиком: устройство этого проекта другое.`);
  }
  parts.push(`Готово, когда:\n${checks.map((c) => `- ${c.title}. Доказательство: ${c.proof}.`).join('\n')}`);
  parts.push('Не трогать: данные и настройки пользователя, незакоммиченные изменения, которые не относятся к заданию. Тесты не ослаблять и не отключать.');
  parts.push('Проверьте результат сами, потом скажите, что изменилось и чем это подтверждается.');
  const text = parts.join('\n\n');
  return text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT - 1)}…`;
}

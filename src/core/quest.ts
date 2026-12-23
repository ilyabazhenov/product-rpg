import { placeName } from './files.ts';
import type { Kit } from './checks.ts';
import { inFacts } from './evidence.ts';
import { levelAfter, lostBy, statLevel } from './levels.ts';
import { isPaper } from './names.ts';
import type { Answer, Answers, Evidence, Stat } from './types.ts';

/** Проверки, которые чинятся одной работой: обновление платформы закрывает и уязвимость, и поддержку. */
const BUNDLES: { ids: string[]; title: string }[] = [
  { ids: ['Б2', 'Т1'], title: 'Обновить платформу и уязвимые библиотеки' },
];

/** Так расчёт называет вредоносный пакет в объяснении: его удаляют, а не обновляют. */
export const EVIL = 'Вредоносный пакет';
const isEvil = (answers: Answers): boolean => answers['Б2']?.verdict === 'no' && answers['Б2'].why.includes(EVIL);

/** Сколько раз агенты могут сдать одно задание. Каждая проверка тратит подписку человека. */
export const AGENT_RUNS = 5;
/** Сдаст ли агент работу сам. Человек остановил проверку или сдач больше нет — дальше только человек. */
export const agentMay = (q: { stopped?: boolean; agent?: { runs: number } }): boolean => !q.stopped && (q.agent?.runs ?? 0) < AGENT_RUNS;

/** Что понадобится проверке: запуск тестов в копии и модель, которая прочитает код. Отбитую атаку и расчёт проверяет программа. */
export function needs(kit: Kit, q: { plan: { checks: readonly string[] }; attackId?: string }): { tests: boolean; judge: boolean } {
  const list = q.attackId !== undefined ? [] : q.plan.checks.map((id) => kit.get(id)!);
  return { tests: q.attackId !== undefined || list.some((k) => k.by === 'trial' && !k.reads), judge: list.some((k) => k.by === 'model' || k.reads === true) };
}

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

/** По чему узнаём то же задание: ключ плана, атака и учитель урока. Одинаковых у героя не бывает. */
export const about = (q: { plan: Pick<QuestPlan, 'key'>; attackId?: string; lesson?: { teacher: string } }): string => [q.plan.key, q.attackId ?? '', q.lesson?.teacher ?? ''].join('|');

/** Отдано в работу и ещё не засчитано. */
export const inWork = (q: { state: string }): boolean => q.state === 'sent' || q.state === 'checking' || q.state === 'failed';

/** Не урок и не пробитая атака: такое задание — то же, что предложение из списка. */
export const plain = (q: { attackId?: string; lesson?: unknown }): boolean => !q.lesson && !q.attackId;

/** Какие предложения уже делают: само задание или все его проверки в работе. Урок и атака предложение не занимают. */
export function takenBy(tasks: readonly { plan: Pick<QuestPlan, 'key' | 'checks'>; state: string; attackId?: string; lesson?: unknown }[]): (q: Pick<QuestPlan, 'key' | 'checks'>) => boolean {
  const own = tasks.filter((q) => inWork(q) && plain(q));
  const checks = new Set(own.flatMap((q) => q.plan.checks));
  return (q) => own.some((x) => x.plan.key === q.key) || q.checks.every((id) => checks.has(id));
}

const isOpen = (a: Answer | undefined): a is Answer => a !== undefined && (a.verdict === 'no' || a.verdict === 'almost');

/** Что задание даст при нынешних ответах. */
export function gainsOf(kit: Kit, ids: readonly string[], answers: Answers): Gain[] {
  // Взятое задание могло остаться от ступени выше: в уровень оно тогда не идёт.
  const stats = [...new Set(ids.flatMap((id) => kit.get(id)?.stat ?? []))];
  return stats.flatMap((stat) => {
    const from = statLevel(kit, stat, answers).level;
    const to = levelAfter(kit, stat, answers, ids);
    return from === null || to === null ? [] : [{ stat, from, to }];
  });
}

/** Одно задание на одну или несколько связанных проверок. */
export function questFor(kit: Kit, ids: readonly string[], answers: Answers, title?: string): QuestPlan {
  const checks = ids.map((id) => kit.get(id)!);
  const wounds = new Set(checks.flatMap((c) => statLevel(kit, c.stat, answers).wounds));
  return {
    key: ids.join('+'),
    checks: [...ids],
    title: title ?? (ids[0] === 'Б2' && isEvil(answers) ? 'Удалить вредоносный пакет и сменить ключи' : checks[0]!.todo),
    why: answers[ids[0]!]?.why ?? '',
    wound: ids.some((id) => wounds.has(id)),
    gains: gainsOf(kit, ids, answers),
  };
}

/**
 * Все задания героя: сначала ранения, потом обязательные проверки, доказанные не до конца: они держат «пока рано». Дальше то, из-за чего уровень теряет больше всего: вес × недоказанное.
 * «Неизвестно» заданием не становится: там сначала нужна проверка, а не правка. Форма владельца — тоже: кодом её не исправить.
 */
export function quests(kit: Kit, answers: Answers): QuestPlan[] {
  const open = kit.checks.filter((c) => c.by !== 'owner' && isOpen(answers[c.id])).map((c) => c.id);
  const left = new Set(open);
  const out: QuestPlan[] = [];
  for (const b of BUNDLES) {
    const ids = b.ids.filter((id) => left.has(id));
    // Вредоносный пакет ждать обновления платформы не должен.
    if (ids.length < 2 || (ids.includes('Б2') && isEvil(answers))) continue;
    // Ключ прежний, что бы ни добавилось: по нему узнаётся уже взятое задание.
    const key = ids.join('+');
    if (ids.includes('Б2') && ids.includes('Т1') && left.has('Т2') && sameUpdate(answers)) ids.push('Т2');
    ids.forEach((id) => left.delete(id));
    out.push({ ...questFor(kit, ids, answers, b.title), key });
  }
  for (const id of open) if (left.has(id)) out.push(questFor(kit, [id], answers));
  // Прирост характеристики для порядка не годится: чем меньше в ней проверок, тем он больше.
  const lost = (q: QuestPlan): number => q.checks.reduce((a, id) => a + lostBy(id, answers[id]!.verdict), 0);
  const must = (q: QuestPlan): boolean => q.checks.some((id) => kit.get(id)!.wound);
  const order = new Map(open.map((id, i) => [id, i]));
  return out.sort((a, b) =>
    Number(b.wound) - Number(a.wound)
    || Number(must(b)) - Number(must(a))
    || lost(b) - lost(a)
    || order.get(a.checks[0]!)! - order.get(b.checks[0]!)!);
}

/** Как доказательство выглядит в тексте задания. */
export function evidenceLine(e: Evidence): string {
  // Там чужой текст: заголовок обращения или слова из чата. Агенту с правом писать файлы его не передаём.
  if (e.file && inFacts(e.file)) return `${e.file}${e.line ? `:${e.line}` : ''}`;
  if (e.file) return `${placeName({ ...e, file: e.file })}${e.quote ? ` — «${e.quote.trim().slice(0, 160)}»` : ''}`;
  if (e.commit) return `коммит ${e.commit}`;
  if (e.url) return e.url;
  if (e.command) return `${e.command}${e.output ? ` → ${e.output.trim().slice(0, 160)}` : ''}`;
  return e.where?.length ? `искали: ${e.where.join(', ')}` : '';
}

/** Метка в тексте: по ней чат с заданием не попадёт в доказательства перепроверки. */
export const QUEST_MARK = 'Задание ProductRPG';
/** То же для остальных ответов агентам. */
export const AGENT_MARK = 'Ответ ProductRPG';
/** Ссылка принимает до 5000 знаков. */
const TEXT_LIMIT = 4600;

export interface LessonSource { teacher: string; why: string; evidence: Evidence[]; excerpt: string; root: string }
export interface AttackSource { title: string; file: string; before: string; after: string }

export function questText(kit: Kit, hero: string, plan: QuestPlan, answers: Answers, extra: { lesson?: LessonSource; attack?: AttackSource } = {}): string {
  const checks = plan.checks.map((id) => kit.get(id)!);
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
    const paths = l.evidence.flatMap((e) => (e.file ? [`${l.root}/${placeName({ ...e, file: e.file })}`] : []));
    parts.push(`Образец из «${l.teacher}». ${l.why}${paths.length ? `\nГде смотреть: ${paths.slice(0, 4).join(', ')}` : ''}${l.excerpt ? `\nОтрывок:\n${l.excerpt}` : ''}\nПеренесите идею, а не код целиком: устройство этого проекта другое.`);
  }
  parts.push(`Готово, когда:\n${checks.map((c) => `- ${c.title}. Доказательство: ${c.proof}.`).join('\n')}`);
  parts.push(isPaper(kit.type)
    ? 'Не трогать: незакоммиченные изменения, которые не относятся к заданию. Числа, источники и цитаты не придумывать: чего не нашли, о том спросить. Правьте исходный файл слайдов или документа, а не его текст.'
    : 'Не трогать: данные и настройки пользователя, незакоммиченные изменения, которые не относятся к заданию. Тесты не ослаблять и не отключать.');
  parts.push('Проверьте результат сами, потом скажите, что изменилось и чем это подтверждается.');
  const text = parts.join('\n\n');
  return text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT - 1)}…`;
}

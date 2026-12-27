import type { Hero, Quest } from '../contract/state.ts';
import { inForce } from '../core/accepted.ts';
import { kitOf } from '../core/checks.ts';
import { citedIn, onlyGoals, plain, questText, relisted, TEXT_LIMIT } from '../core/quest.ts';
import type { Ctx } from './context.ts';
import { goalsOf } from './tasks.ts';

/** Столько помещается в поле и в ссылку на чат. */
const FIELD = 4900;

/** Текст задания по нынешним ответам. */
function textOf(h: Hero, q: Quest, limit = TEXT_LIMIT): string {
  const goals = goalsOf(h, q);
  const others = Object.entries(goals ?? {}).reduce((n, [id, own]) => {
    const held = own.map((p) => inForce(h.answers[id], p));
    return n + (own.length > 0 ? (h.answers[id]?.probe?.flaws ?? []).filter((f) => !held.includes(f)).length : 0);
  }, 0);
  return questText(kitOf(h.type), h.name, q.plan, onlyGoals(h.answers, goals), { others }, limit);
}

function renew(h: Hero, q: Quest, check: string, was: string): void {
  // Взятое судим по прежним местам: приняли их все — о чужих текст не говорит.
  if (q.state !== 'open' && q.places?.[check]?.length && goalsOf(h, q)?.[check]?.length === 0) return;
  // Задания из прежних версий своего списка не помнят: узнаём его по тексту, каким он был бы до решения.
  const list = q.list ?? citedIn(was);
  let now = textOf(h, q);
  // Исправлять нечего: текст ещё пригодится, если находку вернут.
  if (!citedIn(now) || citedIn(now) === list) return;
  if (q.edited) {
    let text = relisted(q.text, list, was, now);
    // Находок меньше — описания у них длиннее. Слова человека дороже: ужимаем описания.
    if (text && text.length > FIELD) { now = textOf(h, q, now.length - (text.length - FIELD)); text = relisted(q.text, list, was, now); }
    if (!text || text.length > FIELD) return;
    q.text = text;
  } else q.text = now;
  q.list = citedIn(now);
}

/** Человек решил судьбу находки или отозвал свой ответ: принятое уходит из текста заданий этой проверки, возвращённое возвращается. Сам ответ человека прочитанного текста не меняет. Смотрим и убранные, и засчитанные с его слов: они могут открыться снова. */
export function retell(c: Ctx, h: Hero, check: string, decide: () => void): void {
  const kit = kitOf(h.type);
  const all = [...h.tasks, ...c.looked.get(h.id) ?? [], ...[...c.dropped.values()].flatMap((d) => (d.hero === h.id ? [d.quest] : []))];
  const mine = [...new Set(all)].filter((q) => (q.state !== 'done' || q.byUser) && plain(q) && q.plan.checks.includes(check) && q.plan.checks.every((id) => kit.get(id))).map((q) => ({ q, was: textOf(h, q) }));
  decide();
  for (const { q, was } of mine) {
    if (q.state !== 'done') renew(h, q, check, was);
  }
}

import type { HeroView } from '../contract/state.ts';
import { kitFor } from '../core/checks.ts';
import type { Gate } from '../core/levels.ts';
import { isPaper } from '../core/names.ts';
import { day, plural } from './format.ts';
import { T } from './texts.ts';

const R = T.ready;

/** `none` — ни одна обязательная проверка продукту не подходит: ответить нечем. */
export interface GateText { tone: 'ok' | 'early' | 'unknown' | 'none'; title: string; text: string }

/** Ответ словами. «Можно» — только когда доказано всё обязательное: «почти» и «неизвестно» его не дают. */
export function gateText(hero: Pick<HeroView, 'type' | 'stage' | 'quests'>, g: Gate): GateText {
  if (g.total === 0) return { tone: 'none', title: R.nothing, text: R.byLevel };
  const say = R.say[hero.stage === 'me' && isPaper(hero.type) ? 'paper' : hero.stage];
  const [no, almost, unknown] = [g.no.length, g.almost.length, g.unknown.length];
  const hurt = g.wounds.length;
  if (no > 0) return { tone: 'early', title: say.early, text: `${[hurt > 0 && plural(hurt, ...R.wounds), no > hurt && R.unmet(plural(no - hurt, ...R.mustForms), hurt > 0), almost > 0 && R.half(almost), unknown > 0 && R.silent(unknown)].filter(Boolean).join(', ')}.` };
  if (almost > 0) return { tone: 'early', title: say.early, text: `${R.calm(plural(almost, ...R.halfForms))}${unknown > 0 ? ` и ${R.silent(unknown)}` : ''}.` };
  if (unknown > 0) return { tone: 'unknown', title: say.unknown, text: `${R.calm(R.silent(plural(unknown, ...R.mustForms)))}.` };
  const when = g.since ? day(g.since) : null;
  // Для незнакомых людей своих обязательных проверок ещё нет: об этом честнее сказать, чем обещать.
  const rest = hero.stage === 'all' && !kitFor(hero).checks.some((c) => c.wound && c.from === 'all') ? R.noStrangers : hero.quests.length > 0 ? R.more : null;
  return { tone: 'ok', title: say.ok, text: [R.proven(g.total), when && when !== day(new Date().toISOString()) && R.when(when), rest].filter(Boolean).join(' ') };
}

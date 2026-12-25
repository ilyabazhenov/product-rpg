import type { HeroView } from '../contract/state.ts';
import { kitFor } from '../core/checks.ts';
import type { Gate } from '../core/levels.ts';
import { ship } from '../core/ship.ts';
import type { Check } from '../core/types.ts';
import { day, plural } from './format.ts';
import { T } from './texts.ts';

const R = T.ready;

/** `none` — ни одна обязательная проверка продукту не подходит: ответить нечем. */
export interface GateText { tone: 'ok' | 'early' | 'unknown' | 'none'; title: string; text: string; /** Что мешает, а когда можно — что улучшить потом. */ rows: Check[] }

type Asked = Pick<HeroView, 'type' | 'stage' | 'quests' | 'answers' | 'chats' | 'unreleased' | 'release' | 'objections'>;
/** Ответ словами. Решает `ship`, тот же, что советует выпускать на «Заданиях»: мешают ранения, критичное и обязательное без ответа. */
export function gateText(hero: Asked, g: Gate): GateText {
  const s = ship(kitFor(hero), hero);
  const say = R.say[hero.stage];
  const unknown = g.unknown.length;
  if (s?.say === 'fix' || s?.say === 'recheck') {
    const rows = [...new Set([...g.wounds, ...s.spots.map((x) => x.check)])];
    const spots = s.spots.filter((x) => !g.wounds.includes(x.check)).length;
    const tail = unknown > 0 && R.silent(unknown);
    if (s.say === 'recheck') return { tone: 'unknown', title: say.unknown, text: `${[R.raw(plural(s.spots.length, ...R.criticalForms)), tail].filter(Boolean).join(', ')}.`, rows: [...rows, ...g.unknown] };
    return { tone: 'early', title: say.early, text: `${[g.wounds.length > 0 && plural(g.wounds.length, ...R.wounds), spots > 0 && plural(spots, ...R.criticalForms), tail].filter(Boolean).join(', ')}.`, rows: [...rows, ...g.unknown] };
  }
  if (g.total === 0) return { tone: 'none', title: R.nothing, text: R.byLevel, rows: [] };
  if (unknown > 0) return { tone: 'unknown', title: say.unknown, text: `${R.calm(R.silent(plural(unknown, ...R.mustForms)))}.`, rows: g.unknown };
  const when = g.since ? day(g.since) : null;
  const polish = s?.say === 'ship' ? s.polish : [];
  // Для незнакомых людей своих обязательных проверок ещё нет: об этом честнее сказать, чем обещать.
  const rest = hero.stage === 'all' && !kitFor(hero).checks.some((c) => c.wound && c.from === 'all') ? R.noStrangers : polish.length === 0 && hero.quests.length > 0 ? R.more : null;
  return { tone: 'ok', title: say.ok, text: [polish.length > 0 ? R.polish(plural(polish.length, ...R.halfForms)) : R.proven(g.total), when && when !== day(new Date().toISOString()) && R.when(when), rest].filter(Boolean).join(' '), rows: polish };
}

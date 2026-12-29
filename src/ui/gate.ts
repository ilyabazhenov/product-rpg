import type { HeroView } from '../contract/state.ts';
import { kitFor, said } from '../core/checks.ts';
import { unasked, unassessed, type Gate } from '../core/levels.ts';
import { STAT_NAMES } from '../core/names.ts';
import { inWork, questFor } from '../core/quest.ts';
import { ship } from '../core/ship.ts';
import type { Check, Stat } from '../core/types.ts';
import { day, plural } from './format.ts';
import { reasonOf } from './lines.ts';
import { T } from './texts.ts';

const R = T.ready;
const H = T.hero;

/** Что с этими проверками делать. Пустых групп не бывает. */
export interface Group { name: keyof typeof R.groups; rows: Check[] }
/** `none` — ни одна обязательная проверка продукту не подходит: ответить нечем. */
export interface GateText { tone: 'ok' | 'early' | 'unknown' | 'none'; title: string; text: string; /** Что мешает, а когда можно — что улучшить потом. */ groups: Group[] }

type Asked = Pick<HeroView, 'type' | 'stage' | 'off' | 'quests' | 'answers' | 'chats' | 'unreleased' | 'release' | 'objections' | 'focus'>;

/** Порядок «Заданий»: отобранное, потом «Ещё критичное». Чего там нет — в конце, как стояло. Взятое в работу остаётся: выпуску оно ещё мешает. */
function sorted(hero: Pick<HeroView, 'focus'>, rows: readonly Check[]): Check[] {
  const order = [...hero.focus?.top ?? [], ...hero.focus?.critical ?? []].flatMap((r) => r.plan.checks);
  const at = (c: Check): number => { const i = order.indexOf(c.id); return i < 0 ? order.length : i; };
  return [...rows].sort((a, b) => at(a) - at(b));
}

/** Ответ словами. Решает `ship`, тот же, что советует выпускать на «Заданиях»: мешают ранения, критичное и обязательное без ответа. */
export function gateText(hero: Asked, g: Gate): GateText {
  const s = ship(kitFor(hero), hero);
  const say = R.say[hero.stage];
  const unknown = g.unknown.length;
  const groups = (name: Group['name'], rows: readonly Check[]): Group[] => [{ name, rows: sorted(hero, rows) }, { name: 'answer' as const, rows: sorted(hero, g.unknown) }].filter((x) => x.rows.length > 0);
  if (s?.say === 'fix' || s?.say === 'recheck') {
    const rows = [...new Set([...g.wounds, ...s.spots.map((x) => x.check)])];
    if (s.say === 'recheck') return { tone: 'unknown', title: say.unknown, text: `${[R.raw(plural(s.spots.length, ...R.criticalForms)), unknown > 0 && R.rest(plural(unknown, ...R.mustShort))].filter(Boolean).join(', ')}.`, groups: groups('recheck', rows) };
    return { tone: 'early', title: say.early, text: `${[R.blocks(rows.length, plural(rows.length, ...R.checks)), unknown > 0 && R.rest(plural(unknown, ...R.mustShort))].filter(Boolean).join(', ')}.`, groups: groups('fix', rows) };
  }
  if (g.total === 0) return { tone: 'none', title: R.nothing, text: R.byLevel, groups: [] };
  if (unknown > 0) return { tone: 'unknown', title: say.unknown, text: `${R.calm(R.silent(plural(unknown, ...R.mustForms)))}.`, groups: groups('answer', []) };
  const when = g.since ? day(g.since) : null;
  const polish = s?.say === 'ship' ? s.polish : [];
  // Для незнакомых людей своих обязательных проверок ещё нет: об этом честнее сказать, чем обещать.
  const rest = hero.stage === 'all' && !kitFor(hero).checks.some((c) => c.wound && c.from === 'all') ? R.noStrangers : polish.length === 0 && hero.quests.length > 0 ? R.more : null;
  return { tone: 'ok', title: say.ok, text: [polish.length > 0 ? R.polish(plural(polish.length, ...R.halfForms)) : R.proven(g.total), when && when !== day(new Date().toISOString()) && R.when(when), rest].filter(Boolean).join(' '), groups: groups('polish', polish) };
}

/** Строка карточки: что сделать и что случится с человеком, теми же словами, что в «Заданиях». Без ответа — сама проверка и почему ответа нет: «сделайте» обещало бы, что беда найдена. */
export function gateLine(hero: Pick<HeroView, 'type' | 'stage' | 'off' | 'answers' | 'focus' | 'tasks'>, c: Check): { title: string; text: string; tag: string | null } {
  const a = hero.answers[c.id];
  const q = hero.tasks.find((x) => inWork(x) && x.plan.checks.includes(c.id));
  const tag = q ? R.taken[q.queued ? 'queued' : q.state as 'sent' | 'checking' | 'failed'] : null;
  if (!a || a.verdict === 'unknown') return { title: said(c).title, text: a?.why || R.notAsked, tag };
  // У связки сценарий может быть о соседней проверке. А повтор и то, что ждёт человека, в список не входят: сценарий берём из ответа.
  const row = [...hero.focus?.top ?? [], ...hero.focus?.critical ?? []].find((r) => r.plan.checks.length === 1 && r.plan.checks[0] === c.id);
  return { title: said(c).todo, text: reasonOf(row?.plan ?? questFor(kitFor(hero), [c.id], hero.answers)), tag };
}

/** Насколько можно верить уровням. `blank` — сколько проверок без ответа, `ask` — что спросить кнопкой; `missing` — прежние ответы останутся. */
export interface Doubt { blank: number; text: string; ask: { stats: Stat[]; missing?: true } | null }

/** Одна строка о том, чего не хватает уровням. `idle` — героем никто не занят: пока идёт оценка, о пробелах молчим. null — сказать нечего. */
export function doubtOf(hero: Pick<HeroView, 'type' | 'stage' | 'off' | 'answers' | 'level' | 'grade' | 'left' | 'stale' | 'assessedAt'> & { sourceViews: readonly { behind: number }[] }, idle: boolean, now = Date.now()): Doubt | null {
  const kit = kitFor(hero);
  const quiet = !idle || !!hero.left;
  const fresh = quiet ? [] : unassessed(kit, hero.level);
  // Часть ответов есть: спросим только недостающее.
  const lacks = quiet || hero.grade === null ? [] : unasked(kit, hero.answers);
  const part = lacks.some((c) => !fresh.includes(c.stat));
  const blank = part || fresh.length > 0 ? hero.level.unknown : 0;
  const text = [
    blank > 0 && (part ? H.unasked(lacks.length, blank) : H.notYet(fresh.map((s) => STAT_NAMES[s]).join(', '))),
    idle && hero.stale && hero.assessedAt && H.stale(Math.floor((now - Date.parse(hero.assessedAt)) / 86_400_000)),
    hero.sourceViews.some((s) => s.behind > 0) && `${H.behind}.`,
  ].filter(Boolean).join(' ');
  if (!text) return null;
  return { blank, text, ask: blank === 0 ? null : part ? { stats: kit.assessed.filter((s) => lacks.some((c) => c.stat === s)), missing: true } : { stats: [...fresh] } };
}

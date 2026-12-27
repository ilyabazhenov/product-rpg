import type { Kind } from '../core/accepted.ts';
import { STAT_WORDS } from '../core/names.ts';
import type { Stat } from '../core/types.ts';
import { LANGS, type Lang } from '../lang/index.ts';
import { WORDS } from './words/index.ts';

/** Аргумент инструмента. Других видов у нас нет, поэтому и сверка своя, без библиотеки. */
interface Field { type: 'string' | 'integer' | 'boolean'; description: string; enum?: string[]; maxLength?: number; minimum?: number; maximum?: number }
export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, Field>; required?: string[]; additionalProperties: false };
  annotations: { readOnlyHint: boolean; openWorldHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
}
export type Args = Record<string, string | number | boolean>;

/** «Польза» держится на форме владельца: по ней не отбираем. */
const STATS = (Object.keys(STAT_WORDS.ru) as Stat[]).filter((s) => s !== 'use');
const READ = { readOnlyHint: true, openWorldHint: false };
/** Код продукта не трогают: одно запоминает, что где лежало, другое запускает проверку, а она тратит подписку. */
const TAKE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const SUBMIT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

/** Значения на всех языках, нынешний — первым: чат помнит имена и из прежнего списка, а сверяет их бывает сам клиент, ещё до нас. */
const everywhere = (l: Lang, of: (l: Lang) => readonly string[]): string[] => [l, ...LANGS.filter((x) => x !== l)].flatMap(of);

const KINDS = Object.keys(WORDS.ru.kinds) as Kind[];
/** Почему находку не нужно исправлять: вид, под которым её запомним, по словам на любом языке. */
export const kindNamed = (name: string): Kind | undefined => KINDS.find((k) => LANGS.some((l) => WORDS[l].kinds[k] === name));

type Name = keyof typeof WORDS.ru.tools;
/** Имена окажутся в чужих настройках и правилах: менять их нельзя, и от языка они не зависят. По ним же узнаём чат, который не может быть доказательством (`src/facts/prepared.ts`). */
export function toolsOf(l: Lang): readonly Tool[] {
  const w = WORDS[l];
  const t = w.tools;
  const HERO: Field = { type: 'string', maxLength: 100, description: w.hero };
  const PAGE: Field = { type: 'integer', minimum: 1, maximum: 1000, description: w.page };
  const line = (description: string, maxLength = 100): Field => ({ type: 'string', maxLength, description });
  const flag = (description: string): Field => ({ type: 'boolean', description });
  const tool = (name: Name, properties: Record<string, Field> = {}, required: string[] = [], annotations: Tool['annotations'] = READ): Tool => ({
    name, title: t[name].title, description: t[name].about, inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false }, annotations,
  });
  return [
    tool('list_heroes'),
    tool('get_hero', { hero: HERO, stat: { type: 'string', enum: everywhere(l, (x) => STATS.map((s) => STAT_WORDS[x][s])), description: t.get_hero.stat }, all: flag(t.get_hero.all), page: PAGE }),
    tool('list_tasks', { hero: HERO, full: flag(t.list_tasks.full), page: PAGE }),
    tool('get_task', { hero: HERO, task: line(t.get_task.task), wait: flag(t.get_task.wait) }, ['task']),
    tool('take_task', { hero: HERO, task: line(t.take_task.task) }, ['task'], TAKE),
    tool('submit_task', { hero: HERO, task: line(t.submit_task.task), place: line(t.submit_task.place, 200) }, ['task'], SUBMIT),
    tool('dispute_finding', {
      hero: HERO, finding: line(t.dispute_finding.finding), kind: { type: 'string', enum: everywhere(l, (x) => KINDS.map((k) => WORDS[x].kinds[k])), description: t.dispute_finding.kind }, why: line(t.dispute_finding.why, 400),
    }, ['finding', 'kind', 'why'], TAKE),
  ];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Аргументы по схеме или текст ошибки: его прочитает модель и поправится сама. */
export function readArgs(t: Tool, raw: unknown, l: Lang): { args: Args } | { error: string } {
  const { wrong: w, types } = WORDS[l];
  if (raw !== undefined && !isObj(raw)) return { error: w.object };
  const { properties, required = [] } = t.inputSchema;
  const args: Args = {};
  for (const [name, v] of Object.entries(raw ?? {})) {
    const f = Object.hasOwn(properties, name) ? properties[name] : undefined;
    if (!f) return { error: w.extra(t.name, name.slice(0, 60), Object.keys(properties).join(', ')) };
    const fits = f.type === 'integer' ? Number.isInteger(v) : typeof v === f.type;
    if (!fits) return { error: w.type(name, types[f.type]) };
    if (typeof v === 'string' && f.maxLength !== undefined && v.length > f.maxLength) return { error: w.long(name, f.maxLength) };
    // Советуем имена одного языка, нынешнего: в списке они первые.
    if (f.enum && !f.enum.includes(v as string)) return { error: w.oneOf(name, f.enum.slice(0, f.enum.length / LANGS.length).join(', ')) };
    if (typeof v === 'number' && (v < (f.minimum ?? -Infinity) || v > (f.maximum ?? Infinity))) return { error: w.range(name, f.minimum, f.maximum) };
    args[name] = v as string | number | boolean;
  }
  const missing = required.find((r) => args[r] === undefined);
  return missing ? { error: w.missing(missing) } : { args };
}

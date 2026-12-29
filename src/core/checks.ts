import app from '../../checks/app.json' with { type: 'json' };
import bot from '../../checks/bot.json' with { type: 'json' };
import ext from '../../checks/ext.json' with { type: 'json' };
import lib from '../../checks/lib.json' with { type: 'json' };
import web from '../../checks/web.json' with { type: 'json' };
import appEn from '../../checks/en/app.json' with { type: 'json' };
import botEn from '../../checks/en/bot.json' with { type: 'json' };
import extEn from '../../checks/en/ext.json' with { type: 'json' };
import libEn from '../../checks/en/lib.json' with { type: 'json' };
import webEn from '../../checks/en/web.json' with { type: 'json' };
import { lang, type Lang } from '../lang/index.ts';
import { criticalIn } from './rank.ts';
import { HERO_TYPES, STAGES, STATS, type Answers, type Check, type HeroType, type Stage, type Stat } from './types.ts';

/** Набор проверок одного типа продукта, весь или до выбранной ступени. */
export interface Kit {
  type: HeroType;
  /** По ним идут задания и ответ «можно ли отдавать». Критичное, найденное в выключенной характеристике, тоже здесь, но в `of` его нет: в уровень оно не идёт. */
  checks: readonly Check[];
  /** Характеристики, у которых есть проверки. */
  stats: readonly Stat[];
  /** Из них оценивает исполнитель: «Тесты» ждут испытания, а на часть отвечает только форма владельца. */
  assessed: readonly Stat[];
  of(stat: Stat): readonly Check[];
  /** О чём спросить при оценке характеристики: и о найденном критичном, иначе исправленное держало бы выпуск, пока его не проверят заданием. */
  asks(stat: Stat): readonly Check[];
  get(id: string): Check | undefined;
}

/** Нужна ли проверка на этой ступени: каждая включает предыдущие. */
export const needed = (c: Pick<Check, 'from'>, stage: Stage): boolean => STAGES.indexOf(c.from) <= STAGES.indexOf(stage);

function kit(type: HeroType, checks: readonly Check[]): Kit {
  const byId = new Map(checks.map((c) => [c.id, c]));
  const byStat = new Map(STATS.map((s) => [s, checks.filter((c) => c.stat === s)]));
  const stats = STATS.filter((s) => byStat.get(s)!.length > 0);
  return { type, checks, stats, assessed: stats.filter((s) => s !== 'tst' && byStat.get(s)!.some((c) => c.by !== 'owner')), of: (s) => byStat.get(s)!, asks: (s) => byStat.get(s)!, get: (id) => byId.get(id) };
}

/** Что тип вправе изменить у общей проверки. Название, вес и характеристика у номера одни на всех: по ним ответ узнают без набора. `version` прибавляется к общей. */
type Fit = Partial<Pick<Check, 'from' | 'proof' | 'na' | 'accepts' | 'hunt' | 'soft' | 'version'>>;
/** Общие — проверки приложения и те свои, которые взял ещё один тип. */
const COMMON = new Map(([...app.checks, ...web.own] as Check[]).map((c) => [c.id, c]));

/** Что в проверке читает человек. Поля самой `Check` всегда русские: по ним отвечает модель, и смена языка не должна менять условия. */
export type Said = Pick<Check, 'title' | 'proof' | 'na' | 'todo'>;
interface Words { own: Record<string, Said>; fit: Record<string, Pick<Said, 'na'> & { proof?: string }> }
/** Переводы проверок. Новый язык — ещё одна строка и папка рядом с `checks/en`. */
const WORDS: Record<Exclude<Lang, 'ru'>, Record<HeroType, Words>> = { en: { app: appEn, web: webEn, ext: extEn, bot: botEn, lib: libEn } };
const OWN = Object.fromEntries(Object.entries(WORDS).map(([l, by]) => [l, Object.assign({}, ...HERO_TYPES.map((t) => by[t].own)) as Words['own']])) as Record<Exclude<Lang, 'ru'>, Words['own']>;
/** Какому типу принадлежит проверка: условие общей у него бывает своё. */
const TYPED = new WeakMap<Check, HeroType>();
/** Проверка словами для человека, на языке программы. */
export function said(c: Check): Said {
  const l = lang();
  const words = l === 'ru' ? undefined : OWN[l][c.id];
  if (l === 'ru' || !words) return c;
  const type = TYPED.get(c);
  return { ...words, ...(type ? WORDS[l][type].fit[c.id] : {}) };
}

/** Файл типа: общие проверки по номерам, свои и правки общих. `soft` проверен только на приложениях, поэтому сам к другим типам не переходит. */
function listOf(file: { use: string[]; own: unknown; fit: unknown }): Check[] {
  const fit = file.fit as Record<string, Fit>;
  const shared = file.use.map((id) => {
    const c = COMMON.get(id);
    if (!c) throw new Error(`Нет общей проверки ${id}`);
    const { soft: _, ...common } = c;
    return { ...common, ...fit[id], version: c.version + (fit[id]?.version ?? 0) };
  });
  return [...shared, ...(file.own as Check[])];
}

const LISTS: Record<HeroType, readonly Check[]> = { app: app.checks as Check[], web: listOf(web), ext: listOf(ext), bot: listOf(bot), lib: listOf(lib) };
for (const t of HERO_TYPES) for (const c of LISTS[t]) TYPED.set(c, t);
const KITS = Object.fromEntries(HERO_TYPES.map((t) => [t, kit(t, LISTS[t])])) as Record<HeroType, Kit>;
const STAGED = Object.fromEntries(HERO_TYPES.map((t) => [t, Object.fromEntries(STAGES.map((s) => [s, kit(t, LISTS[t].filter((c) => needed(c, s)))]))])) as Record<HeroType, Record<Stage, Kit>>;

/** Выбор человека из окна или из файла героя: только известные характеристики и каждая один раз. */
export const cleanOff = (v: unknown): Stat[] => (Array.isArray(v) ? STATS.filter((s) => (v as unknown[]).includes(s)) : []);
/** Выключить можно всё, кроме обязательного: без него не сказать, можно ли отдавать продукт. */
const kept = (c: Check, off: readonly Stat[]): boolean => c.wound || !off.includes(c.stat);

/** По чему собираем набор. `off` — характеристики, которые человек выключил, `answers` — ответы героя, если они есть. */
export interface KitOf { type: HeroType; stage: Stage; off: readonly Stat[]; answers?: Answers }
const PICKED = new Map<string, Kit>();
/** Набор героя: проверки его типа до выбранной ступени без выключенного. По нему идут оценка, уровень и задания. */
export function kitFor({ type, stage, off, answers }: KitOf): Kit {
  const whole = STAGED[type][stage];
  if (off.length === 0) return whole;
  const key = `${type} ${stage} ${cleanOff(off).join()}`;
  let own = PICKED.get(key);
  if (!own) PICKED.set(key, own = kit(type, whole.checks.filter((c) => kept(c, off))));
  // Уже найденное критичное выбор не прячет: иначе «рано отдавать» сменилось бы на «можно» без единой правки в коде.
  const found = answers ? whole.checks.filter((c) => !kept(c, off) && criticalIn(answers[c.id]).length > 0) : [];
  if (found.length === 0) return own;
  const base = own;
  const more = (s: Stat): Check[] => found.filter((c) => c.stat === s);
  return {
    ...base, checks: whole.checks.filter((c) => kept(c, off) || found.includes(c)), assessed: whole.assessed.filter((s) => base.assessed.includes(s) || more(s).length > 0),
    asks: (s) => [...base.of(s), ...more(s)], get: (id) => base.get(id) ?? found.find((c) => c.id === id),
  };
}
/** Все проверки типа. Нужны там, где ответ или задание могли остаться от другой ступени. */
export const kitOf = (type: HeroType): Kit => KITS[type];

/** Название, вес и характеристика у номера одни во всех типах: их можно узнать и без набора. */
const KNOWN = new Map(HERO_TYPES.flatMap((t) => KITS[t].checks).map((c) => [c.id, c]));
export const titleOf = (id: string): string | undefined => { const c = KNOWN.get(id); return c && said(c).title; };
export const statOf = (id: string): Stat | undefined => KNOWN.get(id)?.stat;
/** Вес проверки. Убранная из списка весит единицу: её вес мы больше не знаем. */
export const weightOf = (id: string): number => KNOWN.get(id)?.weight ?? 1;

/** Общее условие «не подходит» у проверок «ИИ». Стоит в начале поля `na`, своё условие идёт после точки. */
export const NO_MODEL = 'Продукт не обращается к модели';
/** Программа нашла в коде обращение к модели: сказать «модели нет» исполнитель уже не может, своё условие проверки остаётся. */
export function withModel(c: Check): Check {
  if (c.stat !== 'ai' || !c.na?.startsWith(NO_MODEL)) return c;
  const { na, ...rest } = c;
  const own = na.slice(NO_MODEL.length).replace(/^[.\s]+/, '');
  return own ? { ...rest, na: own } : rest;
}

import app from '../../checks/app.json' with { type: 'json' };
import bot from '../../checks/bot.json' with { type: 'json' };
import deck from '../../checks/deck.json' with { type: 'json' };
import doc from '../../checks/doc.json' with { type: 'json' };
import ext from '../../checks/ext.json' with { type: 'json' };
import lib from '../../checks/lib.json' with { type: 'json' };
import web from '../../checks/web.json' with { type: 'json' };
import { PAPER_NAMES, STAT_NAMES } from './names.ts';
import { HERO_TYPES, STAGES, STATS, type Check, type HeroType, type Stage, type Stat } from './types.ts';

/** Набор проверок одного типа продукта, весь или до выбранной ступени. */
export interface Kit {
  type: HeroType;
  checks: readonly Check[];
  /** Характеристики, у которых есть проверки. */
  stats: readonly Stat[];
  /** Из них оценивает исполнитель: «Тесты» ждут испытания, а на часть отвечает только форма владельца. */
  assessed: readonly Stat[];
  /** У слайдов и документов характеристики зовутся по-своему, ключи те же. */
  names: Readonly<Record<Stat, string>>;
  of(stat: Stat): readonly Check[];
  get(id: string): Check | undefined;
}

/** Нужна ли проверка на этой ступени: каждая включает предыдущие. */
export const needed = (c: Pick<Check, 'from'>, stage: Stage): boolean => STAGES.indexOf(c.from) <= STAGES.indexOf(stage);

function kit(type: HeroType, checks: readonly Check[]): Kit {
  const byId = new Map(checks.map((c) => [c.id, c]));
  const byStat = new Map(STATS.map((s) => [s, checks.filter((c) => c.stat === s)]));
  const stats = STATS.filter((s) => byStat.get(s)!.length > 0);
  return { type, checks, stats, assessed: stats.filter((s) => s !== 'tst' && byStat.get(s)!.some((c) => c.by !== 'owner')), names: PAPER_NAMES[type] ?? STAT_NAMES, of: (s) => byStat.get(s)!, get: (id) => byId.get(id) };
}

/** Что тип вправе изменить у общей проверки. Название, вес и характеристика у номера одни на всех: по ним ответ узнают без набора. `version` прибавляется к общей. */
type Fit = Partial<Pick<Check, 'from' | 'proof' | 'na' | 'accepts' | 'hunt' | 'version'>>;
/** Общие — проверки приложения и те свои, которые взял ещё один тип. */
const COMMON = new Map(([...app.checks, ...web.own] as Check[]).map((c) => [c.id, c]));

/** Файл типа: общие проверки по номерам, свои и правки общих. */
function listOf(file: { use: string[]; own: unknown; fit: unknown }): Check[] {
  const fit = file.fit as Record<string, Fit>;
  const shared = file.use.map((id) => {
    const c = COMMON.get(id);
    if (!c) throw new Error(`Нет общей проверки ${id}`);
    return { ...c, ...fit[id], version: c.version + (fit[id]?.version ?? 0) };
  });
  return [...shared, ...(file.own as Check[])];
}

const LISTS: Record<HeroType, readonly Check[]> = { app: app.checks as Check[], web: listOf(web), ext: listOf(ext), bot: listOf(bot), lib: listOf(lib), deck: listOf(deck), doc: listOf(doc) };
const KITS = Object.fromEntries(HERO_TYPES.map((t) => [t, kit(t, LISTS[t])])) as Record<HeroType, Kit>;
const STAGED = Object.fromEntries(HERO_TYPES.map((t) => [t, Object.fromEntries(STAGES.map((s) => [s, kit(t, LISTS[t].filter((c) => needed(c, s)))]))])) as Record<HeroType, Record<Stage, Kit>>;

/** Набор героя: проверки его типа до выбранной ступени. По нему идут оценка, уровень и задания. */
export const kitFor = (h: { type: HeroType; stage: Stage }): Kit => STAGED[h.type][h.stage];
/** Все проверки типа. Нужны там, где ответ или задание могли остаться от другой ступени. */
export const kitOf = (type: HeroType): Kit => KITS[type];
/** Есть чем драться: у слайдов и документов тестов нет, а значит, нет и испытаний. */
export const hasTests = (type: HeroType): boolean => KITS[type].stats.includes('tst');

/** Название, вес и характеристика у номера одни во всех типах: их можно узнать и без набора. */
const KNOWN = new Map(HERO_TYPES.flatMap((t) => KITS[t].checks).map((c) => [c.id, c]));
export const titleOf = (id: string): string | undefined => KNOWN.get(id)?.title;
export const statOf = (id: string): Stat | undefined => KNOWN.get(id)?.stat;
/** Имя характеристики так, как оно звучит у типа этой проверки: у слайдов и документов наборы целиком свои. */
const NAMED = new Map([...HERO_TYPES].reverse().flatMap((t) => KITS[t].checks.map((c) => [c.id, KITS[t].names[c.stat]] as const)));
export const statNameOf = (id: string): string | undefined => NAMED.get(id);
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

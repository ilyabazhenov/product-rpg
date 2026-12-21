import data from '../../checks/app.json' with { type: 'json' };
import { STATS, type Check, type HeroType, type Stat } from './types.ts';

const APP = data.checks as Check[];
const BY_ID = new Map(APP.map((c) => [c.id, c]));

/** Проверки есть только у типа «Приложение»; остальные типы добавляются без оценки. */
export const checksFor = (type: HeroType): readonly Check[] => (type === 'app' ? APP : []);
export const checkById = (id: string): Check | undefined => BY_ID.get(id);
export const checksOf = (stat: Stat): readonly Check[] => APP.filter((c) => c.stat === stat);

/** Характеристики, которые оценивает исполнитель: «Тесты» ждут испытания. */
export const ASSESSED_STATS: readonly Stat[] = STATS.filter((s) => s !== 'tst');

/** Общее условие «не подходит» у проверок «ИИ». Стоит в начале поля `na`, своё условие идёт после точки. */
export const NO_MODEL = 'Продукт не обращается к модели';
/** Программа нашла в коде обращение к модели: сказать «модели нет» исполнитель уже не может, своё условие проверки остаётся. */
export function withModel(c: Check): Check {
  if (c.stat !== 'ai' || !c.na?.startsWith(NO_MODEL)) return c;
  const { na, ...rest } = c;
  const own = na.slice(NO_MODEL.length).replace(/^[.\s]+/, '');
  return own ? { ...rest, na: own } : rest;
}

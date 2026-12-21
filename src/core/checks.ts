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

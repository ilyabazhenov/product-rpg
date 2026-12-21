import type { Stat } from '../../core/types.ts';
import { bagScale, bannerLeft, lanternScale, pauldronRadius, shieldPlace, type Levels } from './knight.ts';

/** Место плаща, не закрытое рукой и сумкой: с восьмого уровня — левый край подола, раньше — просвет между рукой и телом. У рваного просвет сдвинут вырезом. */
function capePoint(level: number, torn: boolean): [number, number] {
  if (level >= 8) return [[49, 217], [47, 226], [45, 228]][level - 8] as [number, number];
  if (torn && level < 6) return [[70, 191], [67, 194], [64, 200], [62, 201], [61, 201]][level - 1] as [number, number];
  return [level === 1 ? 72 : level === 2 ? 69 : 65, 201];
}

/** Куда ведёт линия подписи, в единицах рисунка: видимая часть вещи на этом уровне, а не её середина под чужой вещью. */
export function pointOf(stat: Stat, levels: Levels, wounded: boolean): [number, number] {
  const lv = Math.max(stat === 'rel' || stat === 'ui' || stat === 'sec' ? 1 : 0, Math.min(10, levels[stat] ?? 0));
  switch (stat) {
    case 'rel': return wounded ? [22, 4] : [(33 + bannerLeft(lv)) / 2, 6];
    case 'ai': return [10 - (lv < 2 && !wounded ? 13 : 11) * lanternScale(lv), 134 + 2 * lanternScale(lv)];
    case 'tst': return wounded && lv < 4 ? [34, 188] : [40, 189];
    case 'ui': return capePoint(lv, wounded);
    case 'prt': return [72 - (lv < 2 && !wounded ? 17 : 11) * bagScale(lv), 235 + 2 * bagScale(lv)];
    case 'sp': return [91, 272];
    case 'agt': return [236, 52];
    case 'stk': { const r = pauldronRadius(lv); return [156 + r * 0.62, 146 - r * 0.6]; }
    case 'arm': return [146, 157];
    case 'sec': { const s = shieldPlace(lv); return [s.x + 28 * s.k, s.y - 14 * s.k]; }
    case 'arc': return [146, 229];
    case 'use': return lv < 2 ? [233, 268] : [230, 268];
  }
}

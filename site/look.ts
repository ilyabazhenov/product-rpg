import type { Beast, Hue, Stat } from '../src/core/types.ts';
import { HUE, mix, PAPER } from '../src/ui/figure/paint.ts';
import { knight, type Levels } from '../src/ui/figure/knight.ts';

/** Облики героев. Одни и те же числа берут и сборка, и скрипты страницы. */
export const VIEW = '-26 -34 290 326';
export const BOX = { x: -26, y: -34, w: 290, h: 326 };

export interface Look { beast: Beast; hue: Hue; levels: Levels; wounds?: readonly Stat[]; mode?: 'ok' | 'fog' }

const all = (n: number): Levels => ({ ui: n, sp: n, sec: n, arm: n, rel: n, arc: n, stk: n, tst: n, agt: n, prt: n, ai: n, use: n });

export const SHINY: Look = { beast: 'fox', hue: 'violet', levels: all(9) };
/** Тот же герой под лупой: плащ остался, остальное треснуло. */
export const TRUTH: Look = { beast: 'fox', hue: 'violet', levels: { ...all(9), sec: 2, arm: 5, rel: 3, tst: 2 }, wounds: ['sec', 'arm', 'rel', 'tst'] };
export const GEAR: Look = { beast: 'deer', hue: 'teal', levels: all(8) };
export const FIGHTER: Look = { beast: 'bear', hue: 'red', levels: { ...all(6), sec: 8, tst: 6 } };

/** Где на рисунке лежат трещины. */
export const CRACKS: Partial<Record<Stat, [number, number]>> = { sec: [182, 198], arm: [99, 154], tst: [43, 190], rel: [22, 10] };

/** Стена и пол за героем, как в карточке приложения. */
export const wall = (hue: Hue): string => mix(HUE[hue], PAPER, 0.8);
export const floor = (hue: Hue): string => mix(HUE[hue], PAPER, 0.62);

export const draw = (l: Look, id: string): string => knight({ ...l, id });

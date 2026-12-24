import { describe, expect, it } from 'vitest';
import { placeOf, USUAL } from '../src/main/bounds.ts';
import { isTight, stageOf } from '../src/ui/stage.ts';

const squad = (n: number, tall = 200): number[] => Array.from({ length: n }, () => tall);

describe('отряд на главной', () => {
  it('влезли — обычный рост, тесно — ряд поменьше, не влезли и так — сетка', () => {
    expect(stageOf(1104, squad(3))).toMatchObject({ as: 'row', k: 1, col: null });
    const six = stageOf(877, squad(6));
    expect(six).toMatchObject({ as: 'row', col: 138, k: 0.69 });
    expect([isTight(six), isTight(stageOf(1104, squad(3))), isTight(stageOf(1104, squad(7))), isTight(stageOf(1000, [...squad(4, 244)]))]).toEqual([true, false, true, false]);
    expect(stageOf(804, squad(6))).toEqual({ as: 'grid', k: 0.31, cols: 3, shown: 6 });
    expect(stageOf(1104, squad(14))).toMatchObject({ as: 'grid', cols: 4, shown: 8 });
  });
  it('ряд никогда не шире сцены', () => {
    for (let width = 804; width < 2600; width += 7) for (let n = 2; n < 20; n++) for (const tall of [132, 170, 244]) {
      const s = stageOf(width, squad(n, tall));
      if (s.as === 'row') expect((s.col ?? Math.max(188, tall)) * n + 4 * (n - 1) + 24).toBeLessThanOrEqual(width);
      if (s.as === 'row' && s.col !== null) expect(s.k * tall).toBeLessThanOrEqual(s.col);
    }
  });
  it('рост сравним и в тесном ряду: все меньше в одно число раз; неба над самым высоким столько же', () => {
    const s = stageOf(877, [244, 132, 200, 200, 200, 200]);
    expect(s).toMatchObject({ as: 'row', col: 138, k: 138 / 244, pic: Math.ceil(138 * 326 / 290) + 24 });
  });
});

describe('где открыть окно', () => {
  const main = { x: 0, y: 25, width: 1512, height: 920 }, side = { x: 1512, y: 0, width: 1920, height: 1080 };
  it('то же место и размер, в том числе на втором экране', () => {
    for (const r of [{ x: 100, y: 100, width: 1000, height: 700 }, { x: 1700, y: 50, width: 1600, height: 1000 }]) expect(placeOf(r, [main, side])).toEqual(r);
  });
  it('экрана больше нет — размер по тому, что остался, место выберет система', () => {
    expect(placeOf({ x: 1700, y: 50, width: 1800, height: 1000 }, [main])).toEqual({ width: 1512, height: 920 });
    expect(placeOf({ x: 100, y: 2000, width: 1000, height: 700 }, [main])).toEqual({ width: 1000, height: 700 });
  });
  it('испорченному файлу не верим', () => {
    for (const v of [undefined, null, 'x', {}, { width: 1e9, height: 700 }, { width: 100, height: 100 }, { width: '1000', height: 700 }, { width: NaN, height: 700 }]) expect(placeOf(v, [main])).toEqual(USUAL);
  });
});

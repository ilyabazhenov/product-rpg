import { useLayoutEffect, useRef, useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { kitFor } from '../../core/checks.ts';
import { GEAR_NAMES, STAT_NAMES } from '../../core/names.ts';
import type { Stat } from '../../core/types.ts';
import type { Levels } from '../figure/knight.ts';
import { pointOf } from '../figure/points.ts';
import { T } from '../texts.ts';

/** Рисунок занимает 66% квадрата карточки. Точка рисунка — место в этом квадрате, в процентах. */
const SIZE = 66;
const at = ([x, y]: [number, number]): [number, number] => { const k = SIZE / 290; return [(100 - SIZE) / 2 + (x + 26) * k, 98 - 326 * k + (y + 34) * k]; };
/** Подписи стоят на высоте своих вещей. Порядок — сверху вниз, слева направо: так же идёт Tab. `low` — не ниже стольких пикселей от низа: в маленьком окне нижние подписи иначе не помещаются. */
const LABELS: { stat: Stat; side: 'l' | 'r'; top: number; low?: number }[] = [
  { stat: 'rel', side: 'l', top: 20 }, { stat: 'ai', side: 'l', top: 47 }, { stat: 'tst', side: 'l', top: 61, low: 174 }, { stat: 'ui', side: 'l', top: 76, low: 133 }, { stat: 'prt', side: 'l', top: 84, low: 92 }, { stat: 'sp', side: 'l', top: 92, low: 51 },
  { stat: 'agt', side: 'r', top: 27 }, { stat: 'stk', side: 'r', top: 46 }, { stat: 'arm', side: 'r', top: 57 }, { stat: 'sec', side: 'r', top: 69 }, { stat: 'arc', side: 'r', top: 79 }, { stat: 'use', side: 'r', top: 89, low: 51 },
];
/** Просвет между словом и линией. */
const GAP = 8;

interface Start { name: number; edge: number; y: number }
interface Measure { size: number; starts: Partial<Record<Stat, Start>> }

/** Где кончается текст подписей, в пикселях: текст с окном не растёт, а рисунок растёт. */
function measure(box: HTMLElement): Measure {
  const b = box.getBoundingClientRect();
  const starts: Measure['starts'] = {};
  for (const g of box.querySelectorAll<HTMLElement>('.pr-gear')) {
    const [name, small] = [...g.children].map((e) => e.getBoundingClientRect()) as [DOMRect, DOMRect];
    const left = g.classList.contains('is-l');
    starts[g.dataset.stat as Stat] = {
      name: (left ? name.right + GAP : name.left - GAP) - b.left, edge: (left ? Math.max(name.right, small.right) + GAP : Math.min(name.left, small.left) - GAP) - b.left, y: name.top + name.height / 2 - b.top,
    };
  }
  return { size: b.width, starts };
}

/** Подписи вещей и линии от них. Линия идёт от слова ровно, за краем подписи поворачивает к вещи. */
export function Callouts({ hero, levels, wounds, stat, onStat }: { hero: HeroView; levels: Levels; wounds: readonly Stat[]; stat: Stat | undefined; onStat: (s: Stat) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [m, setM] = useState<Measure | null>(null);
  useLayoutEffect(() => {
    const box = ref.current!;
    const update = (): void => setM(measure(box));
    update();
    // Подписи тоже под наблюдением: их ширина меняется, когда догрузится шрифт.
    const o = new ResizeObserver(update);
    for (const e of [box, ...box.querySelectorAll('.pr-gear')]) o.observe(e);
    return () => o.disconnect();
  }, []);
  // Вещи, которой ещё нет на рисунке, линия не показывает.
  const labels = LABELS.filter((l) => kitFor(hero).stats.includes(l.stat));
  const drawn = labels.filter((l) => hero.grade !== null && levels[l.stat] !== null && levels[l.stat] !== undefined).map((l) => ({ ...l, to: at(pointOf(l.stat, levels, wounds.includes(l.stat))) }));
  const lines = m ? drawn.flatMap((l) => { const s = m.starts[l.stat]; return s ? [{ stat: l.stat, d: `M${s.name} ${s.y}H${s.edge}L${l.to[0] * m.size / 100} ${l.to[1] * m.size / 100}` }] : []; }) : [];
  return (
    <div className="pr-callouts" ref={ref}>
      <svg className="pr-lines-svg" aria-hidden="true">
        {lines.map((l) => <path key={l.stat} d={l.d} className="is-halo" />)}
        {lines.map((l) => <path key={l.stat} d={l.d} data-line={l.stat} className={stat === l.stat ? 'is-on' : ''} />)}
      </svg>
      {drawn.map((l) => <i key={l.stat} aria-hidden="true" data-dot={l.stat} className={`pr-dot ${stat === l.stat ? 'is-on' : ''}`} style={{ left: `${l.to[0]}%`, top: `${l.to[1]}%` }} />)}
      {labels.map((l) => {
        const v = hero.level.stats[l.stat];
        return (
          <button key={l.stat} type="button" data-stat={l.stat} className={`pr-gear is-${l.side}`} style={{ top: l.low ? `min(${l.top}%, calc(100% - ${l.low}px))` : `${l.top}%` }} aria-pressed={stat === l.stat} aria-label={T.hero.gear(GEAR_NAMES[l.stat], STAT_NAMES[l.stat], v.na ? T.verdicts.na : v.thin ? T.level.words.few.toLowerCase() : v.level === null ? T.verdicts.unknown : T.hero.gearLevel(v.level))} onClick={() => onStat(l.stat)}>
            <b>{GEAR_NAMES[l.stat]}</b><small>{STAT_NAMES[l.stat]}</small>
          </button>
        );
      })}
    </div>
  );
}

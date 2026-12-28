import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { DAY, SHOWN_DAYS } from '../../core/path.ts';
import { day } from '../format.ts';
import { above, dotsOf, dotText, draw, lone, nowLabel } from '../path.ts';
import { T } from '../texts.ts';

const P = T.path;
/** Место под датами и над верхней точкой. */
const DATES = 24;
const TOP = 20;
/** Ниже этого даты не помещаются, а в самом тесном окне остаётся одна линия. */
const WITH_DATES = 100;
const SMALL = 48;
const TIP = 250;

interface Room { w: number; h: number }
/** Сколько неба свободно: от таблички до верхней подписи или головы героя. */
function room(slot: HTMLElement, wide: boolean): Room {
  const below = slot.nextElementSibling!;
  const box = Math.min(below.clientWidth, below.clientHeight);
  const free = below.clientHeight - box * (wide ? 0.8 : 1.07) - 16;
  const most = wide ? 168 : 118;
  return { w: slot.clientWidth, h: free >= WITH_DATES ? Math.min(most, free) : SMALL };
}

/** Путь героя в небе над ним: ступени уровня за три месяца. */
export function Path({ hero, wide }: { hero: HeroView; wide: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [size, setSize] = useState<Room | null>(null);
  const [hot, setHot] = useState<number | null>(null);
  const now = Date.now();
  const today = day(new Date(now).toISOString(), now);
  const dots = useMemo(() => dotsOf(hero.path, Date.now()), [hero.path, new Date(now).toDateString()]); // eslint-disable-line react-hooks/exhaustive-deps
  const some = dots.length > 0;
  useLayoutEffect(() => {
    const slot = ref.current;
    if (!slot) return;
    const update = (): void => setSize(room(slot, wide));
    update();
    const o = new ResizeObserver(update);
    o.observe(slot.nextElementSibling!);
    return () => o.disconnect();
  }, [wide, some]);
  if (!some) return null;
  const pad = wide ? 24 : 16;
  // Ответов мало — числу верить рано: на виду его нет, как и рядом с именем. Подсказка точки его называет.
  const few = hero.grade === 'few';

  if (dots.length === 1) {
    const d = dots[0]!;
    return (
      <div ref={ref} className="pr-path-slot">
        <div className="pr-path is-one" style={{ insetInline: pad }}>
          <svg aria-hidden="true"><path d="M20 12H2000" /><circle cx="8" cy="12" r="5.5" /></svg>
          {(!size || size.h > SMALL) && <p><b>{lone(d, few, now)}.</b> {few ? P.fewText : P.begunText}.</p>}
        </div>
      </div>
    );
  }

  const w = (size?.w ?? 0) - pad * 2;
  const h = size?.h ?? 0;
  const dated = h >= WITH_DATES;
  const floor = h - (dated ? DATES : 4);
  const line = draw(dots, { left: 7, right: w - 7, top: dated ? TOP : 18, bottom: floor - (dated ? 8 : 4) }, now);
  // Точка до показанных дней — только начало линии, остановки на ней нет.
  const stops = dots.flatMap((d, i) => (d.before ? [] : [i]));
  const at = hot !== null && stops.includes(hot) ? hot : null;
  const tip = at === null ? null : dotText(dots[at]!, now);
  const text = (i: number): string => { const t = dotText(dots[i]!, now); return [t.title, ...t.lines].join('. '); };
  const first = line.dots[0]!;
  const last = stops.at(-1)!;
  const from = day(dots[0]!.before ? new Date(now - SHOWN_DAYS * DAY).toISOString() : dots[0]!.at, now);

  const onMove = (e: PointerEvent<HTMLElement>): void => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setHot(stops.reduce((a, i) => (Math.abs(line.dots[i]!.x - x) <= Math.abs(line.dots[a]!.x - x) ? i : a), stops[0]!));
  };
  const onKey = (e: KeyboardEvent): void => {
    const i = stops.indexOf(at ?? last);
    const next = { ArrowLeft: at === null ? i : i - 1, ArrowRight: at === null ? i : i + 1, Home: 0, End: stops.length - 1 }[e.key];
    if (next !== undefined) { e.preventDefault(); setHot(stops[Math.max(0, Math.min(stops.length - 1, next))]!); }
    // Сперва закрывается подсказка, и только потом Esc уводит с экрана.
    else if (e.key === 'Escape' && at !== null) { e.preventDefault(); setHot(null); }
  };
  return (
    <div ref={ref} className="pr-path-slot">
      {size && (
        <div className="pr-path" style={{ insetInline: pad, height: h }} role="slider" tabIndex={0} aria-label={P.title} aria-orientation="horizontal" aria-valuemin={1} aria-valuemax={stops.length} aria-valuenow={stops.indexOf(at ?? last) + 1} aria-valuetext={text(at ?? last)}
          onPointerMove={onMove} onPointerLeave={() => setHot(null)} onBlur={() => setHot(null)} onKeyDown={onKey}>
          <svg aria-hidden="true" width={w} height={h}>
            <clipPath id={id}><path d={`M0 -20H${w}V${floor}H0Z`} /></clipPath>
            <path d={line.area} className="is-area" clipPath={`url(#${id})`} />
            <path d={`M7 ${floor}H${w - 7}`} className="is-floor" />
            {at !== null && <path d={`M${line.dots[at]!.x} ${line.dots[at]!.y}V${floor}`} className="is-cross" />}
            <path d={line.line} /><path d={line.dash} className="is-dash" />
            {line.dots.map((d, i) => (d.shown || i === at) && <circle key={i} cx={d.x} cy={d.y} r={i === last || i === at ? 5.5 : 4} className={dots[i]!.own || dots[i]!.from === null ? '' : 'is-rule'} />)}
            {dated && !few && <text x={first.x - 5} y={above(line.dots, first, 0, first.x + 14)}>{dots[0]!.to}</text>}
            <text {...nowLabel(line.dots, w, dots.at(-1)!.to)} textAnchor="end" className={few ? 'is-few' : 'is-now'}>{few ? '?' : dots.at(-1)!.to}</text>
            {dated && <><text x={0} y={h - 4}>{from}</text>{from !== today && <text x={w} y={h - 4} textAnchor="end">{today}</text>}</>}
          </svg>
          {tip && <div className="pr-path-tip" style={{ left: Math.max(0, Math.min(Math.max(0, w - TIP), line.dots[at!]!.x - TIP / 2)), top: h + 4 }}><b>{tip.title}</b>{tip.lines.map((l) => <span key={l}>{l}</span>)}</div>}
        </div>
      )}
    </div>
  );
}

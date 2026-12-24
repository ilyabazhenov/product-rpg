import { useId, useMemo, type CSSProperties } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { STATS, type Beast, type HeroType, type Hue, type Stat } from '../../core/types.ts';
import { knight, type Levels, type Mode } from '../figure/knight.ts';
import { outfit } from '../figure/outfits.ts';
import { land, LAND_HUE, LAND_VIEW } from '../figure/scenes.ts';

/** Снаряжение по характеристикам нарисовано только рыцарю. У остальных наряд один, и называть его вещи нечем. */
export const hasGear = (type: HeroType): type is 'app' => type === 'app';

export const FULL = '-26 -34 290 326';
export const HEAD = '56 -4 128 136';

interface Look { type: HeroType; beast: Beast; hue: Hue; levels: Levels; wounds: readonly Stat[]; mode: Mode }

/** Цвет героя для меток и пять тонов его места. */
export const hueOf = (hue: Hue): CSSProperties => ({ '--hue': `var(--pj-${hue})`, ...Object.fromEntries(['sky', 'glow', 'far', 'mid', 'near'].map((t) => [`--${t}`, `oklch(var(--tone-${t}) ${LAND_HUE[hue]})`])) } as CSSProperties);

export function levelsOf(h: HeroView): Levels {
  // Ответов мало, а ранение уже есть: вещь рисуем, иначе трещину было бы не на чем показать.
  return Object.fromEntries(STATS.map((s) => { const l = h.level.stats[s]; return [s, l.level ?? (l.wounds.length > 0 ? 2 : null)]; }));
}
export const woundsOf = (h: HeroView): Stat[] => STATS.filter((s) => h.level.stats[s].wounds.length > 0);
export const lookOf = (h: HeroView): Look => ({ type: h.type, beast: h.beast, hue: h.hue, levels: levelsOf(h), wounds: woundsOf(h), mode: h.grade === null ? 'fog' : h.stale ? 'dim' : 'ok' });
/** Новичок на экране добавления: снаряжение среднее, уровней ещё нет. */
export const sample = (type: HeroType, beast: Beast, hue: Hue): Look => ({ type, beast, hue, levels: Object.fromEntries(STATS.map((s) => [s, 6])), wounds: [], mode: 'ok' });

interface FigureProps { look: Look; crop?: string; className?: string; style?: CSSProperties; onPart?: (s: Stat) => void }

/** Рисунок собран только из наших постоянных и чисел, чужого текста в нём нет. */
export function Figure({ look, crop = FULL, className, style, onPart }: FigureProps) {
  const id = `f${useId().replace(/[^a-z0-9]/gi, '')}`;
  const key = JSON.stringify(look);
  const inner = useMemo(() => (hasGear(look.type) ? knight({ ...look, id }) : outfit(look.type, look.beast, look.hue, id)), [key, id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <svg
      className={`pr-figure ${onPart ? 'is-live' : ''} ${look.mode === 'fog' && hasGear(look.type) ? 'is-fog' : ''} ${className ?? ''}`} viewBox={crop} style={style} aria-hidden="true" focusable="false"
      onClick={onPart ? (e) => { const s = (e.target as Element).closest('[data-part]')?.getAttribute('data-part'); if (s) onPart(s as Stat); } : undefined}
      dangerouslySetInnerHTML={{ __html: inner }}
    />
  );
}

/** Место героя. Низ рисунка всегда виден, лишнее срезается сверху и по бокам. */
export const Land = ({ beast }: { beast: Beast }) => (
  <svg className="pr-land" viewBox={LAND_VIEW} preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: land(beast) }} />
);

export const Face = ({ hero, size = 40 }: { hero: HeroView; size?: number }) => (
  <span className="pr-face" style={{ ...hueOf(hero.hue), width: size, height: size }}><Figure look={lookOf(hero)} crop={HEAD} /></span>
);

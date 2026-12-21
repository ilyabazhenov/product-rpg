import { useId, useMemo, type CSSProperties } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { STATS, type Beast, type HeroType, type Hue, type Stat } from '../../core/types.ts';
import { knight, type Levels, type Mode } from '../figure/knight.ts';
import { outfit } from '../figure/outfits.ts';

export const FULL = '-26 -34 290 326';
const HEAD = '56 -4 128 136';

interface Look { type: HeroType; beast: Beast; hue: Hue; levels: Levels; wounds: readonly Stat[]; mode: Mode }

export const hueOf = (hue: Hue): CSSProperties => ({ '--hue': `var(--pj-${hue})` } as CSSProperties);

export function levelsOf(h: HeroView): Levels {
  return Object.fromEntries(STATS.map((s) => [s, h.level.stats[s].level]));
}
export const woundsOf = (h: HeroView): Stat[] => STATS.filter((s) => h.level.stats[s].wounds.length > 0);
export const lookOf = (h: HeroView): Look => ({ type: h.type, beast: h.beast, hue: h.hue, levels: levelsOf(h), wounds: woundsOf(h), mode: h.level.level === null ? 'fog' : h.stale ? 'dim' : 'ok' });
/** Новичок на экране добавления: снаряжение среднее, уровней ещё нет. */
export const sample = (type: HeroType, beast: Beast, hue: Hue): Look => ({ type, beast, hue, levels: Object.fromEntries(STATS.map((s) => [s, 6])), wounds: [], mode: 'ok' });

interface FigureProps { look: Look; crop?: string; className?: string; style?: CSSProperties; onPart?: (s: Stat) => void }

/** Рисунок собран только из наших постоянных и чисел, чужого текста в нём нет. */
export function Figure({ look, crop = FULL, className, style, onPart }: FigureProps) {
  const id = `f${useId().replace(/[^a-z0-9]/gi, '')}`;
  const key = JSON.stringify(look);
  const inner = useMemo(() => (look.type === 'app' ? knight({ ...look, id }) : outfit(look.type, look.beast, look.hue, id)), [key, id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <svg
      className={`pr-figure ${onPart ? 'is-live' : ''} ${look.mode === 'fog' && look.type === 'app' ? 'is-fog' : ''} ${className ?? ''}`} viewBox={crop} style={style} aria-hidden="true" focusable="false"
      onClick={onPart ? (e) => { const s = (e.target as Element).closest('[data-part]')?.getAttribute('data-part'); if (s) onPart(s as Stat); } : undefined}
      dangerouslySetInnerHTML={{ __html: inner }}
    />
  );
}

export const Face = ({ hero, size = 40 }: { hero: HeroView; size?: number }) => (
  <span className="pr-face" style={{ ...hueOf(hero.hue), width: size, height: size }}><Figure look={lookOf(hero)} crop={HEAD} /></span>
);

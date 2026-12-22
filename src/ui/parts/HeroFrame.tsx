import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { HeroView, Scene } from '../../contract/state.ts';
import { STAGE_NAMES, TYPE_NAMES } from '../../core/names.ts';
import { hasTests, kitFor } from '../../core/checks.ts';
import type { Stat } from '../../core/types.ts';
import { useApp, type Place } from '../app.ts';
import { day } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { rowsOf } from '../lines.ts';
import { back as before, nameOf, tabOf, TABS, valid } from '../places.ts';
import { checkedAt, growthText } from '../path.ts';
import { T } from '../texts.ts';
import { Callouts } from './Callouts.tsx';
import { Path } from './Path.tsx';
import { Figure, hasGear, hueOf, Land, levelsOf, lookOf, woundsOf } from './Figure.tsx';

const H = T.hero;
const still = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Удар испытания: стрела летит, отбита или пробила. */
export type Hit = 'fly' | 'ok' | 'no' | '';
interface Frame { slot: HTMLElement | null; scenes: Scene[]; done: () => void; setHit: (h: Hit) => void }
const FrameContext = createContext<Frame | null>(null);
/** Общая сцена глазами экрана, который внутри неё. */
export const useFrame = (): Frame => useContext(FrameContext)!;

/** Кнопки экрана в строке вкладок. Сама строка при переходах остаётся на месте. */
export function Acts({ children }: { children: ReactNode }) {
  const { slot } = useFrame();
  return slot && createPortal(children, slot);
}

/** «Назад» первой строкой вложенного экрана: названо место, куда ведёт. */
export function Back() {
  const { place, state, back } = useApp();
  return <Button variant="ghost" size="sm" icon="chevronLeft" className="pr-back" onClick={back}>{nameOf(valid(before(place), state), state)}</Button>;
}

const wide = window.matchMedia('(min-width: 1100px)');
const onWide = (f: () => void): (() => void) => { wide.addEventListener('change', f); return () => wide.removeEventListener('change', f); };
/** В узком окне у сцены нет подписей, а у кнопок — слов. */
export const useWide = (): boolean => useSyncExternalStore(onWide, () => wide.matches);

/** Вещь меняется на глазах, один раз. Забираем сцены, только когда их видно: повторно они не покажутся. */
function useScenes(hero: HeroView, seen: boolean): { scenes: Scene[]; healing: boolean; done: () => void } {
  const { ask } = useApp();
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [healing, setHealing] = useState(false);
  useEffect(() => {
    if (!seen || hero.scenes.length === 0) return;
    setScenes((old) => [...old, ...hero.scenes]);
    setHealing(!still());
    void ask('seen', hero.id);
  }, [seen, hero.scenes.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!healing) return; const t = setTimeout(() => setHealing(false), 1400); return () => clearTimeout(t); }, [healing]);
  return { scenes, healing, done: () => setScenes([]) };
}

function Stage({ hero, stat, scenes, healing, hit }: { hero: HeroView; stat: Stat | undefined; scenes: Scene[]; healing: boolean; hit: Hit }) {
  const { go } = useApp();
  const wide = useWide();
  const callouts = wide && hasGear(hero.type);
  const growth = growthText(hero);
  const onStat = (s: Stat): void => go({ at: 'hero', id: hero.id, stat: s });
  const look = lookOf(hero);
  const old = healing ? { ...look, levels: { ...levelsOf(hero), ...Object.fromEntries(scenes.filter((s) => s.from !== null).map((s) => [s.stat, s.from])) }, wounds: [...new Set([...woundsOf(hero), ...scenes.filter((s) => s.healed.length > 0).map((s) => s.stat)])] } : look;
  const parts = [...new Set(scenes.map((s) => `is-fresh-${s.stat}`))].join(' ');
  const { level } = hero.level;
  const checked = checkedAt(hero);
  return (
    <section className="pr-scene" aria-label={hero.name}>
      <Land beast={hero.beast} />
      <header className="pr-plate">
        <span className="pr-plate-name"><h1 tabIndex={-1} data-title title={hero.name}>{hero.name}</h1><span title={hero.about || undefined}>{hero.about || TYPE_NAMES[hero.type]}</span></span>
        <span className="pr-plate-level" title={checked ? H.checkedAt(day(checked)) : undefined}><span><strong>{level ?? '?'}</strong> {level === null ? H.fresh : H.level}</span><small className="pr-for">{STAGE_NAMES[hero.stage].toLowerCase()}</small>{growth && <small className={`is-${growth.kind}`}>{growth.text}</small>}</span>
      </header>
      {level !== null && <Path hero={hero} wide={wide} />}
      <div className="pr-scene-room">
        <div className={`pr-scene-box ${hit ? `is-${hit}` : ''}`}>
          <Figure look={old} className={`pr-scene-figure ${healing ? 'is-healing' : ''} ${parts} ${stat ? `is-pick-${stat}` : ''}`} {...(hasGear(hero.type) ? { onPart: (s) => { if (kitFor(hero).stats.includes(s)) onStat(s); } } : {})} />
          {callouts && <Callouts hero={hero} levels={old.levels} wounds={old.wounds} stat={stat} onStat={onStat} />}
          <span className="pr-scene-target"><svg className="pr-arrow" viewBox="0 0 46 10" aria-hidden="true"><path d="M46 5H8M14 1L4 5l10 4Z" fill="currentColor" stroke="currentColor" strokeWidth="2" /></svg></span>
        </div>
      </div>
    </section>
  );
}

/** Каркас всех экранов героя: сцена с именем, вкладки и место для содержимого. Меняется только содержимое. */
export function HeroFrame({ hero, place, children }: { hero: HeroView; place: Extract<Place, { id: string }>; children: ReactNode }) {
  const { go } = useApp();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [hit, setHit] = useState<Hit>('');
  const { scenes, healing, done } = useScenes(hero, place.at === 'hero');
  const tab = tabOf(place);
  const { count } = rowsOf(hero);
  const root = place.at === 'hero' && !place.stat;
  const frame = useMemo<Frame>(() => ({ slot, scenes, done, setHit }), [slot, scenes]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pr-frame" style={hueOf(hero.hue)}>
      <Stage hero={hero} stat={place.at === 'hero' ? place.stat : undefined} scenes={scenes} healing={healing} hit={hit} />
      <div className="pr-pane">
        <header className="pr-tabs">
          {hero.level.level !== null && (
            <nav aria-label={H.sections}>{TABS.filter((t) => t !== 'trials' || hasTests(hero.type)).map((t) => <button key={t} type="button" aria-current={t === tab ? (root ? 'page' : true) : undefined} data-count={t === 'quests' && count > 0 ? count : undefined} aria-description={t === 'quests' && count > 0 ? String(count) : undefined} onClick={() => go({ at: 'hero', id: hero.id, tab: t })}>{H[t]}</button>)}</nav>
          )}
          <span className="pr-tabs-side"><span ref={setSlot} />
            <Button variant="ghost" size="sm" icon="sliders" label={H.tune} tipAlign="end" aria-current={place.at === 'tune' ? 'page' : undefined} onClick={() => { if (place.at !== 'tune') go({ at: 'tune', id: hero.id }); }} /></span>
        </header>
        <FrameContext.Provider value={frame}>{children}</FrameContext.Provider>
      </div>
    </div>
  );
}

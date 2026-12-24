import type { HeroView } from '../../contract/state.ts';
import { isPaper } from '../../core/names.ts';
import { kitFor } from '../../core/checks.ts';
import { useApp } from '../app.ts';
import { jobOf, knownText, levelText } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { weakFirst } from '../lines.ts';
import { Bar, Head, HeroInfo, Legend, Proof } from '../parts/common.tsx';
import { Figure, hueOf, Land, lookOf } from '../parts/Figure.tsx';
import { T } from '../texts.ts';

const H = T.hero;

/** Герой один: вместо пустой сцены — его характеристики. */
export function Solo({ hero }: { hero: HeroView }) {
  const { state, go } = useApp();
  const fresh = hero.grade === null && !hero.left && !jobOf(state.jobs, hero.id);
  return (
    <section className="pr-solo" style={hueOf(hero.hue)} aria-label={hero.name}>
      <button type="button" className="pr-solo-hero" onClick={() => go({ at: 'hero', id: hero.id })}>
        <Land beast={hero.beast} />
        <span className="pr-solo-info"><HeroInfo hero={hero} /></span>
        <span className="pr-solo-pic"><Figure look={lookOf(hero)} /></span>
      </button>
      <div className="pr-solo-side">
        {fresh ? <Proof mood="unknown" action={<Button variant="primary" onClick={() => go({ at: 'assess', id: hero.id })}>{H.study}</Button>}><h3>{H.freshTitle}</h3><p>{H.freshText(isPaper(hero.type))}</p></Proof>
            : (
              <>
                <Head title={H.stats} hint={<Legend />} />
                <ul className="pr-solo-stats">
                  {weakFirst(hero).map((s) => {
                    const l = hero.level.stats[s];
                    return <li key={s}><button type="button" onClick={() => go({ at: 'hero', id: hero.id, stat: s })}><b>{kitFor(hero).names[s]}{l.wounds.length > 0 && <Icon name="alert" size={14} label={H.wound} />}</b><strong>{levelText(l)}</strong><Bar hero={hero} stat={s} /><small title={H.knownTip}>{knownText(l)}</small><Icon name="chevronRight" /></button></li>;
                  })}
                </ul>
              </>
            )}
      </div>
    </section>
  );
}

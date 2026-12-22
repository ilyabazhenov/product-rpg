import type { CSSProperties } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { ASSESSED_STATS } from '../../core/checks.ts';
import { useApp, useTake } from '../app.ts';
import { ago, changedHeroes } from '../changed.ts';
import { about, estimate, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Menu } from '../kit/Menu.tsx';
import { linesOf } from '../lines.ts';
import { Gain, Head, HeroInfo, Proof, TopBar } from '../parts/common.tsx';
import { Face, Figure, hueOf, lookOf } from '../parts/Figure.tsx';
import { T } from '../texts.ts';
import { Solo } from './Solo.tsx';

const A = T.armory;
/** Сколько заданий видно, пока герой один. Остальные — в его карточке. */
const SOLO_LINES = 3;

/** Рост героя — его уровень из 100, а не сравнение с соседями. Неизученный стоит самым маленьким: первая оценка его только вырастит. */
const grown = (hero: HeroView): CSSProperties => ({ '--grown': (hero.level.level ?? 0) / 100 } as CSSProperties);
/** Сильные впереди, неизученные в конце; при равном уровне порядок прежний. */
const byLevel = (a: HeroView, b: HeroView): number => (b.level.level ?? -1) - (a.level.level ?? -1);

function Column({ hero, last, onOpen }: { hero: HeroView; last: boolean; onOpen: () => void }) {
  return (
    <button type="button" className={`pr-hero-col ${last ? 'is-last' : ''}`} style={{ ...hueOf(hero.hue), ...grown(hero) }} onClick={onOpen}>
      <span className="pr-hero-pic"><Figure look={lookOf(hero)} /></span>
      <span className="pr-hero-info"><HeroInfo hero={hero} /></span>
    </button>
  );
}

/** Чьи уровни могли устареть. Сама кнопка оценку не начинает: ведёт к её форме. */
function CheckChanged() {
  const { state, go } = useApp();
  const list = changedHeroes(state);
  if (list.length === 0) return null;
  return (
    <Menu
      trigger={({ open, toggle, id }) => <Button size="sm" icon="refresh" iconRight="chevronDown" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={toggle}>{A.changed(list.length)}</Button>}
      items={list.map(({ hero, editedAt, studiedAt }, i) => ({
        id: hero.id, label: hero.name, sub: A.edits(ago(editedAt), ago(studiedAt)), hint: about(estimate(hero, ASSESSED_STATS.length)), lead: <Face hero={hero} size={32} />,
        ...(i === 0 ? { heading: A.changedTitle } : {}), onSelect: () => go({ at: 'assess', id: hero.id }),
      }))}
    />
  );
}

export function Armory({ last }: { last: string | null }) {
  const { state, update, go, ask } = useApp();
  const takeQuest = useTake();
  // Герой один — показываем его подробно. Несколько — по одному делу на каждого.
  const solo = state.heroes.length === 1 ? state.heroes[0]! : null;
  const all = state.heroes.map((h) => linesOf(h, state.jobs));
  const lines = all.flatMap((x) => x.slice(0, solo ? SOLO_LINES : 1)).sort((a, b) => a.rank - b.rank);
  const studied = state.heroes.some((h) => h.level.level !== null);
  return (
    <>
      <TopBar title={A.title}>
        {update?.next && state.jobs.length === 0 && (update.phase === 'ready' || update.phase === 'installing')
          && <Button size="sm" disabled={update.phase === 'installing'} onClick={() => void window.prpg.installUpdate()}>{update.phase === 'ready' ? T.updates.to(update.next) : T.updates.installing(update.next)}</Button>}
        <CheckChanged />
        {/* Пока героев нет, такая же кнопка стоит посреди экрана. */}
        {state.heroes.length > 0 && <Button size="sm" icon="plus" onClick={() => go({ at: 'add' })}>{A.add}</Button>}
      </TopBar>
      <main className="pr-armory">
        {state.problems.length > 0 && <div className="pr-notice is-bad pr-unread"><Icon name="alert" /><p><b>{A.unread}.</b> {A.unreadText} {state.problems.join('. ')}</p></div>}
        {state.heroes.length === 0 ? (
          <div className="pr-empty"><Proof mood="checking" quiet action={<Button variant="primary" icon="plus" onClick={() => go({ at: 'add' })}>{A.add}</Button>}><h2>{A.emptyTitle}</h2><p>{A.emptyText}</p></Proof></div>
        ) : (
          <>
            {solo ? <Solo hero={solo} /> : (
              <section className="pr-stage" aria-label={A.heroes}><div className="pr-stage-row">
                {[...state.heroes].sort(byLevel).map((h) => <Column key={h.id} hero={h} last={h.id === last} onOpen={() => go({ at: 'hero', id: h.id })} />)}
              </div></section>
            )}
            <section className="pr-work">
              {/* Неизученного героя Solo уже предложил изучить: второй раз не говорим. */}
              {(lines.length > 0 || !solo || studied) && <Head title={A.quests} hint={lines.length > 1 ? A.order : undefined} />}
              {lines.length === 0 && (!solo || studied) && <Proof mood={studied ? 'proven' : 'unknown'}><p>{studied ? A.allDone : A.noQuestsText}</p></Proof>}
              <ul className="pr-lines">
                {lines.map((l, i) => (
                  <li key={l.key}>
                    {!solo && <Face hero={l.hero} />}
                    <span className="pr-line-main"><b>{l.wound && <Icon name="alert" size={14} className="pr-wound-icon" label={T.hero.wound} />}{l.title}</b><span>{!solo && <><em>{l.hero.name}.</em> </>}{l.why}</span></span>
                    {l.gain && <Gain>{l.gain}</Gain>}
                    <Button variant={i === 0 ? 'primary' : 'secondary'} size="sm" onClick={() => (l.take ? void takeQuest(l.hero, 'takeQuest', l.take) : go(l.to))}>{l.label}</Button>
                  </li>
                ))}
              </ul>
              {solo && solo.quests.length > 0 && all[0]!.length > lines.length && <Button variant="ghost" size="sm" iconRight="chevronRight" className="pr-work-more" onClick={() => go({ at: 'hero', id: solo.id, tab: 'quests' })}>{A.allQuests(solo.quests.length)}</Button>}
              {state.leftovers.length > 0 && <div className="pr-quiet"><span>{A.leftovers(plural(state.leftovers.length, 'копия', 'копии', 'копий'))}</span><Button variant="ghost" size="sm" icon="trash" disabled={state.waits.some((w) => w.kind === 'cleanup')} onClick={() => void ask('removeLeftovers')}>{A.removeLeftovers}</Button></div>}
            </section>
          </>
        )}
      </main>
    </>
  );
}

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { kitFor } from '../../core/checks.ts';
import { useApp, useShow } from '../app.ts';
import { ago, changedHeroes } from '../changed.ts';
import { about, estimate, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Menu } from '../kit/Menu.tsx';
import { linesOf, rowsOf } from '../lines.ts';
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
        id: hero.id, label: hero.name, sub: A.edits(ago(editedAt), ago(studiedAt)), hint: about(estimate(hero, kitFor(hero).assessed.length)), lead: <Face hero={hero} size={32} />,
        ...(i === 0 ? { heading: A.changedTitle } : {}), onSelect: () => go({ at: 'assess', id: hero.id }),
      }))}
    />
  );
}

/** Копии от прерванных испытаний. Вернуть их нельзя, поэтому сначала спрашиваем. */
function Leftovers() {
  const { state, ask } = useApp();
  const [sure, setSure] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  // Кнопки сменились: фокус ведём за ними, на безопасную.
  useEffect(() => { if (asked.current) first.current?.focus(); asked.current = true; }, [sure]);
  const n = state.leftovers.length;
  if (n === 0) return null;
  if (!sure) return <div className="pr-quiet"><span>{A.leftovers(plural(n, 'копия', 'копии', 'копий'))}</span><Button ref={first} variant="ghost" size="sm" icon="trash" disabled={state.waits.some((w) => w.kind === 'cleanup')} onClick={() => setSure(true)}>{A.removeLeftovers}</Button></div>;
  return (
    <div className="pr-quiet" role="group" aria-labelledby="pr-leftovers" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setSure(false); } }}>
      <span id="pr-leftovers">{A.sureLeftovers(plural(n, 'копию', 'копии', 'копий'))}</span>
      {/* «Отменить» встаёт туда, где была «Удалить копии»: второй щелчок подряд ничего не удалит. */}
      <span className="pr-quiet-acts"><Button variant="danger" size="sm" onClick={() => { setSure(false); void ask('removeLeftovers'); }}>{A.sureRemove}</Button><Button ref={first} variant="ghost" size="sm" onClick={() => setSure(false)}>{T.cancel}</Button></span>
    </div>
  );
}

export function Armory({ last }: { last: string | null }) {
  const { state, update, go } = useApp();
  const show = useShow();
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
        {(state.heroes.length > 0 || state.problems.length > 0) && <Button size="sm" icon="plus" onClick={() => go({ at: 'add' })}>{A.add}</Button>}
      </TopBar>
      <main className="pr-armory">
        {state.problems.length > 0 && <div className="pr-notice is-bad pr-unread"><Icon name="alert" /><p><b>{A.unread}.</b> {A.unreadText} {state.problems.join('. ')}</p></div>}
        {/* Герои есть, но не прочитались: «здесь пока никого» было бы неправдой. */}
        {state.heroes.length === 0 ? state.problems.length === 0 && (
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
                    <Button variant={i === 0 ? 'primary' : 'secondary'} size="sm" onClick={() => (l.show ? void show(l.hero, 'showQuest', l.show) : go(l.to))}>{l.label}</Button>
                  </li>
                ))}
              </ul>
              {solo && rowsOf(solo).count > 0 && all[0]!.length > lines.length && <Button variant="ghost" size="sm" iconRight="chevronRight" className="pr-work-more" onClick={() => go({ at: 'hero', id: solo.id, tab: 'quests' })}>{A.allQuests(rowsOf(solo).count)}</Button>}
              <Leftovers />
            </section>
          </>
        )}
      </main>
    </>
  );
}

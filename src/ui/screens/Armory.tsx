import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { kitFor } from '../../core/checks.ts';
import { useApp, useShow } from '../app.ts';
import { ago, changedHeroes } from '../changed.ts';
import { about, estimate, homeless, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Menu } from '../kit/Menu.tsx';
import { byLevel, byUrgency, criticalOf, linesOf, RUNNING, rowsOf, STARTED } from '../lines.ts';
import { Gain, Head, HeroInfo, Proof, TopBar } from '../parts/common.tsx';
import { Face, Figure, hueOf, lookOf } from '../parts/Figure.tsx';
import { isTight, stageOf, tallOf } from '../stage.ts';
import { T } from '../texts.ts';
import { Solo } from './Solo.tsx';

const A = T.armory;
/** Сколько заданий видно, пока герой один. Остальные — в его карточке. */
const SOLO_LINES = 3;

/** Развёрнута ли сетка. Помним, пока открыто окно: возвращаемся к тем же героям. */
export type Unfolded = [boolean, Dispatch<SetStateAction<boolean>>];

/** Весь отряд без прокрутки вбок. */
function Squad({ heroes, unfolded: [all, setAll] }: { heroes: HeroView[]; unfolded: Unfolded }) {
  const { go } = useApp();
  const root = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  // Первый размер узнаём до показа: иначе ряд мигнул бы сеткой.
  useLayoutEffect(() => {
    const measure = (): void => setWidth(root.current!.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(root.current!);
    return () => watch.disconnect();
  }, []);
  const stage = stageOf(width, heroes.map(tallOf));
  const grid = stage.as === 'grid';
  const more = grid && stage.shown < heroes.length;
  const size: Record<string, string | number> = { '--k': stage.k, ...(grid ? { '--cols': stage.cols } : { '--pic': `${stage.pic}px`, ...(stage.col === null ? {} : { '--col': `${stage.col}px` }) }) };
  return (
    <section ref={root} className={`pr-stage is-${stage.as} ${isTight(stage) ? 'is-tight' : ''}`} style={size as CSSProperties} aria-label={A.heroes}>
      <div className="pr-stage-row">
        {(more && !all ? heroes.slice(0, stage.shown) : heroes).map((h) => (
          <button key={h.id} type="button" className="pr-hero-col" style={{ ...hueOf(h.hue), '--tall': `${tallOf(h)}px` } as CSSProperties} onClick={() => go({ at: 'hero', id: h.id })}>
            <span className="pr-hero-pic"><Figure look={lookOf(h)} /></span>
            <span className="pr-hero-info"><HeroInfo hero={h} /></span>
          </button>
        ))}
      </div>
      {more && <Button variant="ghost" size="sm" iconRight={all ? 'chevronUp' : 'chevronDown'} className="pr-stage-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? A.fold : A.showAll(heroes.length)}</Button>}
    </section>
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

/** От каждого героя видно одно дело. Сколько их всего и сколько критичных — рядом, и нажатие ведёт к списку. */
function AllQuests({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  const rows = rowsOf(hero);
  if (rows.count < 2) return null;
  return <button type="button" className="pr-line-all" aria-label={`${hero.name}. ${A.allQuestsOf(rows.count, criticalOf(rows))}`} onClick={() => go({ at: 'hero', id: hero.id, tab: 'quests' })}>{A.allQuestsOf(rows.count, criticalOf(rows))}</button>;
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
  if (!sure) return <div className="pr-quiet"><span>{A.leftovers(plural(n, ...A.copyForms))}</span><Button ref={first} variant="ghost" size="sm" icon="trash" disabled={state.waits.some((w) => w.kind === 'cleanup')} onClick={() => setSure(true)}>{A.removeLeftovers}</Button></div>;
  return (
    <div className="pr-quiet" role="group" aria-labelledby="pr-leftovers" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setSure(false); } }}>
      <span id="pr-leftovers">{A.sureLeftovers(plural(n, ...A.sureForms))}</span>
      {/* «Отменить» встаёт туда, где была «Удалить копии»: второй щелчок подряд ничего не удалит. */}
      <span className="pr-quiet-acts"><Button variant="danger" size="sm" onClick={() => { setSure(false); void ask('removeLeftovers'); }}>{A.sureRemove}</Button><Button ref={first} variant="ghost" size="sm" onClick={() => setSure(false)}>{T.cancel}</Button></span>
    </div>
  );
}

export function Armory({ unfolded }: { unfolded: Unfolded }) {
  const { state, update, go } = useApp();
  const show = useShow();
  // Герой один — показываем его подробно. Несколько — по одному делу на каждого.
  const solo = state.heroes.length === 1 ? state.heroes[0]! : null;
  const all = state.heroes.map((h) => linesOf(h, state.jobs));
  const lines = all.flatMap((x) => x.slice(0, solo ? SOLO_LINES : 1)).sort(byUrgency);
  // Идущая работа рук не просит: главная кнопка — у первого дела, которое ждёт человека.
  const first = lines.find((l) => l.rank !== RUNNING);
  const studied = state.heroes.some((h) => h.grade !== null);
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
        {state.restored.length > 0 && <div className="pr-notice pr-unread"><Icon name="info" /><p>{homeless(state.restored.join('. '))}. {A.restoredText}</p></div>}
        {/* Герои есть, но не прочитались: «здесь пока никого» было бы неправдой. */}
        {state.heroes.length === 0 ? state.problems.length === 0 && (
          <div className="pr-empty"><Proof mood="checking" quiet action={<Button variant="primary" icon="plus" onClick={() => go({ at: 'add' })}>{A.add}</Button>}><h2>{A.emptyTitle}</h2><p>{A.emptyText}</p></Proof></div>
        ) : (
          <>
            {solo ? <Solo hero={solo} /> : <Squad heroes={[...state.heroes].sort(byLevel)} unfolded={unfolded} />}
            <section className="pr-work">
              {/* Неизученного героя Solo уже предложил изучить: второй раз не говорим. */}
              {(lines.length > 0 || !solo || studied) && <Head title={A.quests} hint={lines.length > 1 ? (lines.some((l) => l.rank <= STARTED) ? A.orderStarted : A.order) : undefined} />}
              {lines.length === 0 && (!solo || studied) && <Proof mood={studied ? 'proven' : 'unknown'}><p>{studied ? A.allDone : A.noQuestsText}</p></Proof>}
              <ul className="pr-lines">
                {lines.map((l) => (
                  <li key={l.key}>
                    {!solo && <Face hero={l.hero} />}
                    <span className="pr-line-main"><b>{l.wound && <Icon name="alert" size={14} className="pr-wound-icon" label={T.hero.wound} />}{l.title}</b><span>{!solo && <><em>{l.hero.name}.</em> </>}{l.why}</span>{!solo && <AllQuests hero={l.hero} />}</span>
                    {l.gain && <Gain>{l.gain}</Gain>}
                    <Button variant={l === first ? 'primary' : 'secondary'} size="sm" onClick={() => (l.show ? void show(l.hero, 'showQuest', l.show) : go(l.to))}>{l.label}</Button>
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

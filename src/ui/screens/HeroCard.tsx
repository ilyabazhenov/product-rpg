import { useEffect, useRef, useState } from 'react';
import type { HeroView, Scene } from '../../contract/state.ts';
import { checkById } from '../../core/checks.ts';
import { GEAR_NAMES, STAT_NAMES, TYPE_NAMES } from '../../core/names.ts';
import { STATS, type Stat } from '../../core/types.ts';
import { questOf, useApp, useHero, useTake, type HeroTab } from '../app.ts';
import { day, jobOf, moment } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Bar, Gain, JobNote, Proof, TopBar, problemText } from '../parts/common.tsx';
import { Figure, hueOf, levelsOf, lookOf, woundsOf } from '../parts/Figure.tsx';
import { T } from '../texts.ts';
import { Lessons } from './Lessons.tsx';
import { StatPanel } from './StatPanel.tsx';
import { Trials } from './Trials.tsx';

const H = T.hero;
/** Подпись вещи и точка на герое, в процентах сцены. Порядок — сверху вниз, слева направо: так же идёт Tab. */
/** Точка на рисунке в его собственных единицах — место внутри квадрата карточки, в процентах. */
const SIZE = 68;
const at = (x: number, y: number): [number, number] => { const k = SIZE / 290; return [(100 - SIZE) / 2 + (x + 26) * k, 98 - 326 * k + (y + 34) * k]; };
const LABELS: { stat: Stat; side: 'l' | 'r'; top: number; from?: number; to: [number, number] }[] = [
  { stat: 'rel', side: 'l', top: 22, to: at(20, 8) }, { stat: 'tst', side: 'l', top: 46, from: 21, to: at(53, 173) }, { stat: 'ui', side: 'l', top: 59, to: at(66, 206) }, { stat: 'prt', side: 'l', top: 72, from: 24, to: at(66, 238) }, { stat: 'sp', side: 'l', top: 86, to: at(98, 271) },
  { stat: 'agt', side: 'r', top: 33, to: at(226, 62) }, { stat: 'stk', side: 'r', top: 46, from: 78, to: at(162, 138) }, { stat: 'arm', side: 'r', top: 58, to: at(142, 157) }, { stat: 'sec', side: 'r', top: 70, to: at(204, 178) }, { stat: 'arc', side: 'r', top: 84, to: at(140, 229) },
];

const still = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Вещь меняется на глазах, один раз. Сцены забираем сразу: повторно они не покажутся. */
function useScenes(hero: HeroView): { scenes: Scene[]; healing: boolean; done: () => void } {
  const { ask } = useApp();
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [healing, setHealing] = useState(false);
  useEffect(() => {
    if (hero.scenes.length === 0) return;
    setScenes((old) => [...old, ...hero.scenes]);
    setHealing(!still());
    void ask('seen', hero.id);
  }, [hero.scenes.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!healing) return; const t = setTimeout(() => setHealing(false), 1400); return () => clearTimeout(t); }, [healing]);
  return { scenes, healing, done: () => setScenes([]) };
}

function Stage({ hero, stat, onStat, scenes, healing }: { hero: HeroView; stat: Stat | undefined; onStat: (s: Stat) => void; scenes: Scene[]; healing: boolean }) {
  const look = lookOf(hero);
  const before = healing ? { ...look, levels: { ...levelsOf(hero), ...Object.fromEntries(scenes.filter((s) => s.from !== null).map((s) => [s.stat, s.from])) }, wounds: [...new Set([...woundsOf(hero), ...scenes.filter((s) => s.healed.length > 0).map((s) => s.stat)])] } : look;
  // Вещи, которой ещё нет на рисунке, черта не показывает.
  const drawn = LABELS.filter((l) => hero.level.level !== null && hero.level.stats[l.stat].level !== null);
  const parts = [...new Set(scenes.map((s) => `is-fresh-${s.stat}`))].join(' ');
  return (
    <section className="pr-card-stage" style={hueOf(hero.hue)} aria-label={hero.name}>
      <div className="pr-card-box">
        <Figure look={before} className={`pr-card-figure ${healing ? 'is-healing' : ''} ${parts} ${stat ? `is-pick-${stat}` : ''}`} {...(hero.canAssess ? { onPart: onStat } : {})} />
        {hero.canAssess && (
          <>
            <svg className="pr-lines-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{drawn.map((l) => <path key={l.stat} d={`M${l.from ?? (l.side === 'l' ? 17 : 82)} ${l.top + 3}L${l.to[0]} ${l.to[1]}`} className={stat === l.stat ? 'is-on' : ''} />)}</svg>
            {drawn.map((l) => <i key={l.stat} aria-hidden="true" className={`pr-dot ${stat === l.stat ? 'is-on' : ''}`} style={{ left: `${l.to[0]}%`, top: `${l.to[1]}%` }} />)}
            {LABELS.map((l) => (
              <button key={l.stat} type="button" className={`pr-gear is-${l.side}`} style={{ top: `${l.top}%` }} aria-pressed={stat === l.stat} aria-label={H.gear(GEAR_NAMES[l.stat], STAT_NAMES[l.stat], String(hero.level.stats[l.stat].level ?? T.verdicts.unknown))} onClick={() => onStat(l.stat)}>
                <b>{GEAR_NAMES[l.stat]}</b><small>{STAT_NAMES[l.stat]}</small>
              </button>
            ))}
          </>
        )}
      </div>
      <div className="pr-card-name"><span><h2>{hero.name}</h2><span>{hero.about || TYPE_NAMES[hero.type]}</span></span><span className="pr-card-level"><strong>{hero.level.level ?? '?'}</strong> {hero.level.level === null ? H.fresh : H.level}</span></div>
    </section>
  );
}

function News({ scenes, onDone }: { scenes: Scene[]; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="pr-news" ref={ref} tabIndex={-1} role="status">
      <Proof mood="proven" action={<Button size="sm" onClick={onDone}>{H.sceneDone}</Button>}>
        {scenes.map((s, i) => (
          <p key={i}><b>{s.title}.</b> {s.from !== s.to ? `${STAT_NAMES[s.stat]} ${H.changed(String(s.from ?? '?'), String(s.to ?? '?'))}. ` : ''}{s.healed.length > 0 ? `${H.healed(s.healed.map((id) => checkById(id)?.title ?? id).join('; '))}.` : s.from === null && s.to === null ? H.defended : ''}</p>
        ))}
      </Proof>
    </div>
  );
}

/** Что сейчас важнее всего: работа идёт, остановилась, устарело, источник пропал. */
function Notices({ hero }: { hero: HeroView }) {
  const { state, go, ask } = useApp();
  const job = jobOf(state.jobs, hero.id);
  const bad = hero.sourceViews.filter((s) => s.problem && !(job?.kind === 'download' && s.problem === 'notLoaded'));
  return (
    <>
      {job && <JobNote job={job} onWatch={() => go({ at: job.kind === 'trial' ? 'trial' : job.kind === 'recheck' ? 'quest' : 'run', id: hero.id })} />}
      {bad.map((s) => <div key={s.id} className="pr-notice is-bad"><Icon name="alert" /><p>{problemText(s)}{hero.assessedAt ? `. ${T.sourceStays}` : ''}</p>{!job && hero.sources.some((x) => x.id === s.id && x.kind === 'repo') && <Button size="sm" icon="refresh" onClick={() => void ask('reload', hero.id)}>{H.load}</Button>}<Button size="sm" variant="ghost" onClick={() => go({ at: 'tune', id: hero.id })}>{H.tune}</Button></div>)}
      {!job && hero.left && (
        <div className="pr-notice"><Icon name="info" /><p><b>{H.left(hero.left.why)}.</b> {hero.left.stats.map((s) => STAT_NAMES[s]).join(', ')}{hero.left.until ? `. ${H.back(moment(hero.left.until))}` : ''}</p>
          <Button size="sm" onClick={() => void ask('resume', hero.id, null).then((r) => { if (r) go({ at: 'run', id: hero.id }); })}>{H.resume}</Button>
          <Button size="sm" variant="ghost" onClick={() => go({ at: 'assess', id: hero.id, stats: hero.left!.stats })}>{H.resumeOther}</Button>
          <Button size="sm" variant="ghost" icon="x" label={H.forget} tipAlign="end" onClick={() => void ask('forgetLeft', hero.id)} /></div>
      )}
      {!job && hero.stale && hero.assessedAt && <div className="pr-notice"><Icon name="clock" /><p><b>{H.staleTitle}.</b> {H.staleText(Math.floor((Date.now() - Date.parse(hero.assessedAt)) / 86_400_000))}</p></div>}
      {hero.sourceViews.some((s) => s.behind > 0) && <div className="pr-notice"><Icon name="info" /><p>{H.behind}</p></div>}
    </>
  );
}

function Stats({ hero, onStat }: { hero: HeroView; onStat: (s: Stat) => void }) {
  const { go } = useApp();
  const takeQuest = useTake();
  const list = [...STATS].sort((a, b) => (hero.level.stats[a].level ?? 11) - (hero.level.stats[b].level ?? 11));
  const line = (s: Stat): string => {
    const l = hero.level.stats[s];
    if (l.level === null) return s === 'tst' ? H.notTried : H.noStat;
    return hero.answers[l.wounds[0] ?? '']?.why || hero.summaries[s] || hero.quests.find((q) => q.gains.some((g) => g.stat === s))?.why || T.armory.unchecked(l.unknown, 10);
  };
  const q = questOf(hero);
  const plan = q?.plan ?? hero.quests[0];
  const gain = plan?.gains.find((g) => g.to > g.from);
  const open = (): void => { if (!q && plan) void takeQuest(hero, 'takeQuest', plan.key); else go({ at: 'quest', id: hero.id }); };
  return (
    <>
      <div className="pr-legend"><span><i className="is-on" />{H.proven}</span><span><i className="is-wound" />{H.wound}</span><span><i className="is-unknown" />{H.unchecked}</span></div>
      <ul className="pr-stats">
        {list.map((s) => (
          <li key={s}><button type="button" onClick={() => onStat(s)}><b>{STAT_NAMES[s]}</b><strong>{hero.level.stats[s].level ?? '?'}</strong><Bar hero={hero} stat={s} /><Icon name="chevronRight" /><span>{line(s)}</span></button></li>
        ))}
      </ul>
      {plan && <div className="pr-next"><span><small>{q ? H.current : H.next}</small><b>{plan.title}</b>{gain && <Gain>{STAT_NAMES[gain.stat]} {H.changed(String(gain.from), String(gain.to))}</Gain>}</span><Button variant="primary" onClick={open}>{q ? H.openQuest : H.take(STAT_NAMES[(gain ?? plan.gains[0])?.stat ?? 'ui'])}</Button></div>}
    </>
  );
}

function Quests({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  const takeQuest = useTake();
  const now = questOf(hero);
  if (hero.quests.length === 0) return <Proof mood={hero.assessedAt ? 'proven' : 'unknown'}><h3>{H.empty}</h3><p>{H.emptyText}</p></Proof>;
  return (
    <ul className="pr-quests">
      {hero.quests.map((q) => {
        const g = q.gains.filter((x) => x.to > x.from);
        const mine = now !== null && !now.lesson && now.plan.key === q.key;
        return (
          <li key={q.key}><button type="button" onClick={() => (mine ? go({ at: 'quest', id: hero.id }) : void takeQuest(hero, 'takeQuest', q.key))}>
            <span className={`pr-mark ${q.wound ? 'is-bad' : ''}`}><Icon name={q.wound ? 'alert' : 'task'} label={q.wound ? H.wound : undefined} /></span>
            <span className="pr-answer-main"><b>{q.title}</b><span>{q.why}</span>{mine && <span className="pr-notes"><em>{H.working}</em></span>}</span>{g.length > 0 && <Gain>{g.map((x) => `${STAT_NAMES[x.stat]} ${x.from} → ${x.to}`).join(', ')}</Gain>}<Icon name="chevronRight" className="pr-chevron" />
          </button></li>
        );
      })}
    </ul>
  );
}

export function HeroCard({ id, stat, tab = 'stats' }: { id: string; stat?: Stat; tab?: HeroTab }) {
  const { state, go } = useApp();
  const hero = useHero(id)!;
  const { scenes, healing, done } = useScenes(hero);
  const busy = jobOf(state.jobs, id) !== undefined;
  const onStat = (s: Stat): void => go({ at: 'hero', id, stat: s });
  const tabs: HeroTab[] = ['stats', 'quests', 'lessons', 'trials'];
  return (
    <>
      <TopBar title={hero.name} onBack={() => go(stat ? { at: 'hero', id } : { at: 'armory' })}>
        {hero.assessedAt && <small>{H.checkedAt(day(hero.assessedAt))}</small>}
        {hero.canAssess && !busy && hero.assessedAt && <Button size="sm" icon="refresh" onClick={() => go({ at: 'assess', id })}>{H.recheck}</Button>}
        <Button variant="ghost" size="sm" icon="sliders" label={H.tune} tipAlign="end" onClick={() => go({ at: 'tune', id })} />
      </TopBar>
      <main className="pr-card">
        <Stage hero={hero} stat={stat} onStat={onStat} scenes={scenes} healing={healing} />
        <section className="pr-card-side" style={hueOf(hero.hue)}>
          {scenes.length > 0 && <News scenes={scenes} onDone={done} />}
          <Notices hero={hero} />
          {stat ? <StatPanel key={stat} hero={hero} stat={stat} onBack={() => go({ at: 'hero', id })} /> : !hero.canAssess ? <Proof mood="unknown"><h3>{T.noChecks}</h3></Proof> : hero.level.level === null ? (
            <>{!busy && !hero.left && <Proof mood="unknown" action={<Button variant="primary" onClick={() => go({ at: 'assess', id })}>{H.study}</Button>}><h3>{H.freshTitle}</h3><p>{H.freshText}</p></Proof>}</>
          ) : (
            <>
              <div className="hx-seg pr-seg" role="group" aria-label={H.sections}>{tabs.map((t) => <button key={t} type="button" aria-pressed={t === tab} className={t === tab ? 'is-on' : ''} onClick={() => go({ at: 'hero', id, tab: t })}>{H[t]}</button>)}</div>
              {tab === 'stats' && <Stats hero={hero} onStat={onStat} />}
              {tab === 'quests' && <Quests hero={hero} />}
              {tab === 'lessons' && <Lessons hero={hero} />}
              {tab === 'trials' && <Trials hero={hero} />}
              {tab === 'stats' && hero.changes.length > 0 && <details className="pr-history"><summary>{H.history}</summary><ul>{hero.changes.slice(-12).reverse().map((c, i) => <li key={i}><small>{day(c.at)}</small><span>{STAT_NAMES[c.stat]} {H.changed(String(c.from ?? '?'), String(c.to ?? '?'))}</span><small>{c.note}</small></li>)}</ul></details>}
            </>
          )}
        </section>
      </main>
    </>
  );
}

import type { HeroView } from '../../contract/state.ts';
import type { QuestPlan } from '../../core/quest.ts';
import { checksFor } from '../../core/checks.ts';
import { STAT_NAMES } from '../../core/names.ts';
import { questOf, useApp, useTake, type Place } from '../app.ts';
import { jobOf, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Gain, Head, Proof, TopBar } from '../parts/common.tsx';
import { Face, Figure, hueOf, lookOf } from '../parts/Figure.tsx';
import { T } from '../texts.ts';

const A = T.armory;
const TOTAL = checksFor('app').length;
const gains = (q: QuestPlan): string => q.gains.filter((g) => g.to > g.from).map((g) => `${STAT_NAMES[g.stat]} ${g.from} → ${g.to}`).join(', ');

function Column({ hero, big, onOpen }: { hero: HeroView; big: boolean; onOpen: () => void }) {
  const { level } = hero.level;
  return (
    <button type="button" className={`pr-hero-col ${big ? 'is-big' : ''}`} style={hueOf(hero.hue)} onClick={onOpen}>
      <span className="pr-hero-pic"><Figure look={lookOf(hero)} /></span>
      <span className="pr-hero-info">
        <b>{hero.name}</b>
        <span className="pr-hero-level"><strong className={level === null ? 'is-none' : ''}>{level ?? '?'}</strong> <small>{level === null ? A.fresh : hero.stale ? `${A.level}, ${A.stale}` : A.level}</small></span>
        <small>{level === null ? (hero.canAssess ? A.study : T.noChecks) : A.unchecked(hero.level.unknown + missing(hero), TOTAL)}</small>
      </span>
    </button>
  );
}
/** Проверки характеристик, которые ещё не оценивали. */
const missing = (h: HeroView): number => Object.values(h.level.stats).filter((s) => s.level === null).length * 10;

interface Line { key: string; hero: HeroView; title: string; why: string; gain: string; wound: boolean; label: string; to: Place; rank: number; take?: string }

function useLines(): Line[] {
  const { state } = useApp();
  return state.heroes.flatMap((hero): Line[] => {
    const base = { key: hero.id, hero };
    const job = jobOf(state.jobs, hero.id);
    if (job) {
      const done = job.stats.filter((s) => s.state === 'done').length;
      return [{ ...base, title: T.run[job.kind], why: job.kind === 'assess' ? T.run.progress(done, job.stats.length) : job.note ?? T.run.leave, gain: '', wound: false, label: A.watch, rank: 0,
        to: job.kind === 'trial' ? { at: 'trial', id: hero.id } : job.kind === 'recheck' ? { at: 'quest', id: hero.id } : job.kind === 'assess' ? { at: 'run', id: hero.id } : { at: 'hero', id: hero.id } }];
    }
    if (hero.left) return [{ ...base, title: T.hero.left(hero.left.why), why: hero.left.stats.map((s) => STAT_NAMES[s]).join(', '), gain: '', wound: false, label: A.continue, to: { at: 'hero', id: hero.id }, rank: 1 }];
    const q = questOf(hero);
    if (q) return [{ ...base, title: q.plan.title, why: q.reason ?? (hero.works.length ? T.quest.seen : q.state === 'sent' ? T.quest.sent : q.plan.why), gain: gains(q.plan), wound: q.plan.wound, label: hero.works.length ? A.check : T.open, to: { at: 'quest', id: hero.id }, rank: hero.works.length ? 1 : 2 }];
    const next = hero.quests[0];
    return next ? [{ ...base, title: next.title, why: next.why, gain: gains(next), wound: next.wound, label: T.open, to: { at: 'quest', id: hero.id }, rank: next.wound ? 3 : 4, take: next.key }] : [];
  }).sort((a, b) => a.rank - b.rank);
}

export function Armory({ last }: { last: string | null }) {
  const { state, go, ask } = useApp();
  const takeQuest = useTake();
  const lines = useLines();
  const big = state.heroes.some((h) => h.id === last) ? last : state.heroes[0]?.id;
  const studied = state.heroes.some((h) => h.level.level !== null);
  return (
    <>
      <TopBar title={A.title}>
        <Button size="sm" icon="plus" onClick={() => go({ at: 'add' })}>{A.add}</Button>
        <Button variant="ghost" size="sm" icon="gear" label={A.settings} tipAlign="end" onClick={() => go({ at: 'settings' })} />
      </TopBar>
      <main className="pr-armory">
        {state.problems.length > 0 && <div className="pr-notice is-bad pr-unread"><Icon name="alert" /><p><b>{A.unread}.</b> {A.unreadText} {state.problems.join('. ')}</p></div>}
        {state.heroes.length === 0 ? (
          <div className="pr-empty"><Proof mood="checking" quiet action={<Button variant="primary" icon="plus" onClick={() => go({ at: 'add' })}>{A.add}</Button>}><h2>{A.emptyTitle}</h2><p>{A.emptyText}</p></Proof></div>
        ) : (
          <>
            <section className="pr-stage" aria-label={A.heroes}><div className="pr-stage-row">
              {state.heroes.map((h) => <Column key={h.id} hero={h} big={h.id === big} onOpen={() => go({ at: 'hero', id: h.id })} />)}
            </div></section>
            <section className="pr-work">
              <Head title={A.quests} hint={lines.length > 1 ? A.order : undefined} />
              {lines.length === 0 && <Proof mood={studied ? 'proven' : 'unknown'}><p>{studied ? A.allDone : A.noQuestsText}</p></Proof>}
              <ul className="pr-lines">
                {lines.map((l, i) => (
                  <li key={l.key}>
                    <Face hero={l.hero} />
                    <span className="pr-line-main"><b>{l.wound && <Icon name="alert" size={14} className="pr-wound-icon" label={T.hero.wound} />}{l.title}</b><span><em>{l.hero.name}.</em> {l.why}</span></span>
                    {l.gain && <Gain>{l.gain}</Gain>}
                    <Button variant={i === 0 ? 'primary' : 'secondary'} size="sm" onClick={() => (l.take ? void takeQuest(l.hero, 'takeQuest', l.take) : go(l.to))}>{l.label}</Button>
                  </li>
                ))}
              </ul>
              {state.leftovers.length > 0 && <div className="pr-quiet"><span>{A.leftovers(plural(state.leftovers.length, 'копия', 'копии', 'копий'))}</span><Button variant="ghost" size="sm" icon="trash" onClick={() => void ask('removeLeftovers')}>{A.removeLeftovers}</Button></div>}
            </section>
          </>
        )}
      </main>
    </>
  );
}

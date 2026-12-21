import { useState } from 'react';
import { ASSESSED_STATS } from '../../core/checks.ts';
import { STAT_NAMES } from '../../core/names.ts';
import { isApi, type Stat } from '../../core/types.ts';
import { useApp, useHero } from '../app.ts';
import { about, day, estimate, jobOf, modelName } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Check, Head, JobNote, Proof, TopBar, useNow } from '../parts/common.tsx';
import { duration } from '../format.ts';
import { Figure, hueOf, lookOf } from '../parts/Figure.tsx';
import { effortProblem, firstEffort, RunnerPicker, vendorOf } from '../parts/RunnerPicker.tsx';
import { T } from '../texts.ts';

const A = T.assess;

function Side({ id }: { id: string }) {
  const { state } = useApp();
  const hero = useHero(id)!;
  const run = hero.runs.filter((r) => r.by && r.reason === 'assess').at(-1);
  return (
    <aside className="pr-look" style={hueOf(hero.hue)}>
      <Figure look={lookOf(hero)} />
      <p><b>{hero.name}</b><small>{run ? A.last(modelName(run.by!, state.runners), day(run.at)) : A.first}</small></p>
    </aside>
  );
}

export function Assess({ id, stats }: { id: string; stats?: Stat[] }) {
  const { state, go, ask } = useApp();
  const hero = useHero(id)!;
  const [by, setBy] = useState(() => hero.left?.by ?? firstEffort(state));
  const [want, setWant] = useState<readonly Stat[]>(() => stats ?? ASSESSED_STATS);
  const [agreed, setAgreed] = useState(false);
  const [chats, setChats] = useState(hero.chats ?? false);
  const vendor = vendorOf(state, by.runner);
  const known = hero.readers.includes(by.runner);
  const folder = hero.sources.some((s) => s.kind === 'folder');
  const job = jobOf(state.jobs, id);
  const why = (job ? T.run[job.kind] : null) ?? effortProblem(state, by) ?? (want.length === 0 ? A.needStat : !known && !agreed ? A.needConsent : null);
  const start = async (): Promise<void> => {
    if (folder && chats !== hero.chats && !(await ask('updateHero', id, { chats }))) return;
    if (await ask('assess', id, [...want], { ...by, model: by.model.trim() }, agreed || known)) go({ at: 'run', id });
  };
  return (
    <>
      <TopBar title={A.title} onBack={() => go({ at: 'hero', id })} />
      <main className="pr-three">
        <Side id={id} />
        <section className="pr-form">
          {job && <JobNote job={job} {...(job.kind === 'assess' ? { onWatch: () => go({ at: 'run', id }) } : {})} />}
          <RunnerPicker value={by} onChange={(e) => { if (e.runner !== by.runner) setAgreed(false); setBy(e); }} />
          {folder && <Check checked={chats} onChange={setChats} hint={A.chatsHint}>{A.chats}</Check>}
          {!known && <Check checked={agreed} onChange={setAgreed}>{A.consent(hero.name, vendor)}</Check>}
          <div className="pr-foot">
            <span data-tip={why ?? undefined} data-tip-side="top" data-tip-align="start"><Button variant="primary" disabled={why !== null} onClick={() => void start()}>{A.start}</Button></span>
            <small>{why ?? A.agreed(vendor, isApi(by.runner))}</small>
          </div>
        </section>
        <section className="pr-aside">
          <Head title={A.what} hint={want.length ? about(estimate(hero, want.length)) : undefined} />
          {ASSESSED_STATS.map((s) => <Check key={s} checked={want.includes(s)} onChange={(v) => setWant(ASSESSED_STATS.filter((x) => (x === s ? v : want.includes(x))))}>{STAT_NAMES[s]}</Check>)}
          <p className="pr-muted">{A.tests}</p>
        </section>
      </main>
    </>
  );
}

/** Ход оценки: можно уйти и вернуться. */
export function Run({ id }: { id: string }) {
  const { state, go, ask } = useApp();
  const hero = useHero(id)!;
  const job = jobOf(state.jobs, id);
  const now = useNow(job !== undefined);
  if (!job) return null;
  const done = job.stats.filter((s) => s.state === 'done').length;
  return (
    <>
      <TopBar title={T.run[job.kind]} onBack={() => go({ at: 'hero', id })}>
        <Button size="sm" icon="stop" disabled={job.stopping} onClick={() => void ask('stop', job.id)}>{job.stopping ? T.stopping : T.stop}</Button>
      </TopBar>
      <main className="pr-two">
        <Side id={id} />
        <section className="pr-form">
          <Proof mood="checking"><p>{T.run.progress(done, job.stats.length)}. {T.run.passed} {duration(now - Date.parse(job.startedAt))}{job.by ? `. ${modelName(job.by, state.runners)}${job.by.effort === 'default' ? '' : `, ${(T.efforts[job.by.effort] ?? job.by.effort).toLowerCase()}`}` : ''}</p></Proof>
          {job.note && <p className="pr-muted" role="status">{job.note}{job.done !== null && `: ${Math.round(job.done * 100)}%`}</p>}
          <p className="pr-hidden" role="status">{T.run.progress(done, job.stats.length)}</p>
          <ul className="pr-progress">
            {job.stats.map((s) => {
              const l = hero.level.stats[s.stat].level;
              return (
                <li key={s.stat} className={`is-${s.state}`}>
                  <span className="pr-progress-mark" aria-hidden="true">{s.state === 'running' && <i className="hx-spin" />}</span>
                  <b>{STAT_NAMES[s.stat]}</b>
                  <span>{s.state === 'failed' ? s.note ?? T.run.states.failed : s.state === 'running' ? s.step ?? T.run.states.running : T.run.states[s.state]}</span>
                  <strong>{s.state === 'done' && l !== null ? l : ''}</strong>
                </li>
              );
            })}
          </ul>
          <div className="pr-foot"><small>{T.run.leave}</small></div>
        </section>
      </main>
    </>
  );
}

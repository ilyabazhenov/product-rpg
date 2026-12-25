import { useState } from 'react';
import { hasTests, kitFor } from '../../core/checks.ts';
import { unasked } from '../../core/levels.ts';
import { isPaper } from '../../core/names.ts';
import { isApi, type Stat } from '../../core/types.ts';
import { useApp, useHero } from '../app.ts';
import type { Job } from '../../contract/state.ts';
import { about, day, duration, estimate, jobOf, modelName, plural, stepText, stepTip, usual, usualText } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Check, Head, JobNote, Proof, useNow } from '../parts/common.tsx';
import { Acts, Back } from '../parts/HeroFrame.tsx';
import { effortProblem, firstEffort, RunnerPicker, vendorOf } from '../parts/RunnerPicker.tsx';
import { isFree, ReadPicker, useChanges, type Read } from '../parts/ReadPicker.tsx';
import { T } from '../texts.ts';

const A = T.assess;

export function Assess({ id, stats, missing }: { id: string; stats?: Stat[]; missing?: true }) {
  const { state, go, ask } = useApp();
  const hero = useHero(id)!;
  const kit = kitFor(hero);
  /** Осталось спросить; во всей оценке не нужно. */
  const lacks = missing ? unasked(kit, hero.answers) : [];
  const list = missing ? kit.assessed.filter((s) => lacks.some((c) => c.stat === s)) : kit.assessed;
  const [by, setBy] = useState(() => hero.left?.by ?? firstEffort(state));
  const [want, setWant] = useState<readonly Stat[]>(() => list.filter((s) => !stats || stats.includes(s)));
  const [agreed, setAgreed] = useState(false);
  const [chats, setChats] = useState(hero.chats ?? false);
  const vendor = vendorOf(state, by.runner);
  const known = hero.readers.includes(by.runner);
  const folder = hero.sources.some((s) => s.kind === 'folder');
  const job = jobOf(state.jobs, id);
  const who = { ...by, model: by.model.trim() };
  // Первую оценку сравнивать не с чем: выбора у неё нет.
  const again = !missing && hero.assessedAt !== null && want.length > 0;
  const changes = useChanges(id, want, who, again);
  const newChats = folder && chats && !hero.chats;
  const [picked, setPicked] = useState<Read | null>(null);
  const able = changes?.block === null;
  const read: Read = !again || (changes !== null && !able) ? 'all' : picked ?? (changes?.old ? 'all' : 'changes');
  const only = missing ? 'missing' : read === 'all' ? undefined : isFree(changes, newChats) ? 'free' : 'changes';
  const free = only === 'free';
  const why = (job ? T.run[job.kind] : null) ?? (want.length === 0 ? A.needStat : null) ?? (free ? null : effortProblem(state, by) ?? (!known && !agreed ? A.needConsent : null)) ?? (read === 'changes' && changes === null ? T.reading.looking : null);
  const asked = lacks.filter((c) => want.includes(c.stat)).length;
  const time = only ? null : usual(state.heroes, who, want.length);
  const part = missing ? asked / Math.max(1, want.flatMap((s) => kit.of(s)).filter((c) => c.by !== 'owner' && c.by !== 'trial').length) : 1;
  const start = async (): Promise<void> => {
    if (folder && chats !== hero.chats && !(await ask('updateHero', id, { chats }))) return;
    if (await ask('assess', id, [...want], who, agreed || known, only)) go({ at: 'run', id });
  };
  const run = hero.runs.filter((r) => r.by && r.reason === 'assess' && r.stats.length > 0).at(-1);
  return (
    <main className="pr-assess">
      <section className="pr-form">
        <Back />
        <h2 className="pr-title">{A.title}</h2>
        {job && <JobNote job={job} {...(job.kind === 'assess' ? { onWatch: () => go({ at: 'run', id }) } : {})} />}
        {again && changes?.block !== 'none' && <ReadPicker changes={changes} value={read} onChange={setPicked} paper={isPaper(hero.type)} chats={newChats} />}
        <RunnerPicker idle={free} value={by} onChange={(e) => { if (e.runner !== by.runner) setAgreed(false); setBy(e); }} />
        {folder && <Check checked={chats} onChange={setChats} hint={A.chatsHint}>{A.chats}</Check>}
        {!known && !free && <Check checked={agreed} onChange={setAgreed}>{A.consent(hero.name, vendor, isPaper(hero.type))}</Check>}
      </section>
      <section className="pr-aside">
        <Head level={3} title={A.what} hint={want.length && read === 'all' ? (time ? usualText(time) : about(estimate(hero, want.length, part))) : undefined} />
        <div className="pr-aside-list">{list.map((s) => <Check key={s} checked={want.includes(s)} onChange={(v) => setWant(list.filter((x) => (x === s ? v : want.includes(x))))}>{kit.names[s]}</Check>)}</div>
        {missing ? <p className="pr-muted">{A.only(plural(asked, ...T.hero.checkForms))}</p> : hasTests(hero.type) && <p className="pr-muted">{A.tests}</p>}
        <p className="pr-muted">{run ? A.last(modelName(run.by!, state.runners), day(run.at)) : A.first}</p>
      </section>
      <div className="pr-foot">
        <span data-tip={why ?? undefined} data-tip-side="top" data-tip-align="start"><Button variant="primary" disabled={why !== null} onClick={() => void start()}>{free ? T.reading.recount : read === 'changes' ? T.reading.start : A.start}</Button></span>
        <small>{why ?? (free ? T.reading.stays(isPaper(hero.type)) : A.agreed(vendor, isApi(by.runner), isPaper(hero.type)))}</small>
      </div>
    </main>
  );
}

const RANK = { done: 0, failed: 1, running: 2, waiting: 3 };

/** Деление на характеристику: готовые слева, поэтому полоса растёт. */
function RunBar({ job, time }: { job: Job; time: string | null }) {
  const done = job.stats.filter((s) => s.state === 'done').length;
  const reading = job.stats.filter((s) => s.state === 'running').length;
  const begun = job.stats.some((s) => s.state !== 'waiting');
  const parts = job.stats.map((s) => s.state).sort((a, b) => RANK[a] - RANK[b]);
  return (
    <div className="pr-run">
      <div className={`pr-run-bar ${begun || job.stopping ? '' : 'is-prep'}`} role="progressbar" aria-label={T.run[job.kind]} aria-valuemin={0} aria-valuemax={job.stats.length} aria-valuenow={done} aria-valuetext={T.run.progress(done, job.stats.length)}>
        {parts.map((s, i) => <i key={i} className={`is-${s}`} />)}
      </div>
      <p><span role="status">{!begun ? !job.stopping && <Note job={job} /> : reading > 0 && T.run.reading(reading, job.by === null)}</span><span>{time}</span></p>
    </div>
  );
}
const Note = ({ job }: { job: Job }) => <>{job.note ?? T.run.preparing}{job.done !== null && `: ${Math.round(job.done * 100)}%`}</>;

/** Ход оценки: можно уйти и вернуться. */
export function Run({ id }: { id: string }) {
  const { state, ask } = useApp();
  const hero = useHero(id)!;
  const job = jobOf(state.jobs, id);
  const now = useNow(job !== undefined);
  if (!job) return null;
  const done = job.stats.filter((s) => s.state === 'done').length;
  const passed = now - Date.parse(job.startedAt);
  // О недостающем спрашивают меньше: обычное время полной оценки к нему не подходит.
  const time = !hero.left?.missing && !hero.left?.changes && job.by && usual(state.heroes, job.by, job.stats.length);
  const begun = job.stats.some((s) => s.state !== 'waiting');
  return (
    <main className="pr-form">
      <Acts><Button size="sm" icon="stop" disabled={job.stopping} onClick={() => void ask('stop', job.id)}>{job.stopping ? T.stopping : T.stop}</Button></Acts>
      <Back />
          <Proof mood="checking"><p>{T.run.progress(done, job.stats.length)}. {T.run.passed} {duration(passed)}{job.by ? `. ${modelName(job.by, state.runners)}${job.by.effort === 'default' ? '' : `, ${(T.efforts[job.by.effort] ?? job.by.effort).toLowerCase()}`}` : ''}</p></Proof>
          <RunBar job={job} time={time ? usualText(time, passed) : null} />
          {begun && job.note && <p className="pr-muted" role="status"><Note job={job} /></p>}
          <p className="pr-hidden" role="status">{T.run.progress(done, job.stats.length)}</p>
          <ul className="pr-progress">
            {job.stats.map((s) => {
              const l = hero.level.stats[s.stat].level;
              const took = s.startedAt && s.state !== 'waiting' ? duration((s.endedAt ? Date.parse(s.endedAt) : now) - Date.parse(s.startedAt)) : null;
              return (
                <li key={s.stat} className={`is-${s.state}`}>
                  <span className="pr-progress-mark" aria-hidden="true">{s.state === 'running' && <i className="hx-spin" />}</span>
                  <b>{kitFor(hero).names[s.stat]}</b>
                  <span title={s.state === 'running' ? stepTip(s) : undefined}>{s.state === 'failed' ? s.note ?? T.run.states.failed : s.state === 'running' ? stepText(s) : (s.state === 'done' && s.note) || T.run.states[s.state]}</span>
                  <small className="tnum">{took && s.state === 'running' && s.steps > 0 ? `${plural(s.steps, ...T.run.reads)} · ${took}` : took}</small>
                  <strong>{s.state === 'done' && l !== null ? l : ''}</strong>
                </li>
              );
            })}
          </ul>
          <div className="pr-foot"><small>{T.run.leave}</small></div>
    </main>
  );
}

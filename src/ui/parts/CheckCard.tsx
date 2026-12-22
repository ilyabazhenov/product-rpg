import type { CheckProgress, Job } from '../../contract/state.ts';
import { useApp } from '../app.ts';
import checking from '../brand/checking.svg';
import { duration, stepNow, stepText, stepTip } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { T } from '../texts.ts';
import { useNow } from './common.tsx';

const C = T.checking;

/** Деление на этап. Что впереди, видно сразу. */
function Steps({ check }: { check: CheckProgress }) {
  const now = check.plan.indexOf(check.at);
  return (
    <ol className="pr-steps" aria-label={C.steps}>
      {check.plan.map((p, i) => <li key={p} className={i < now ? 'is-done' : i === now ? 'is-running' : ''} aria-current={i === now ? 'step' : undefined}><i aria-hidden="true" /><span>{C.names[p]}</span></li>)}
    </ol>
  );
}

/** Что происходит прямо сейчас, обычными словами. */
function nowText(job: Job): string {
  const now = job.stats.find((s) => s.state === 'running');
  if (job.trial) return T.trial.phases[job.trial.phase];
  if (job.note) return `${job.note}${job.done !== null ? `: ${Math.round(job.done * 100)}%` : ''}`;
  return job.check ? C.now[job.check.at] : now ? stepText(now) : T.run.preparing;
}

/** Герой занят, пока открыто задание: что идёт, сколько уже и как остановить. */
export function CheckCard({ job }: { job: Job }) {
  const { ask } = useApp();
  const passed = duration(useNow(true) - Date.parse(job.startedAt));
  const asking = job.check?.at === 'read' || job.check?.at === 'hunt' || job.check?.at === 'second';
  const now = asking ? job.stats.find((s) => s.state === 'running') : undefined;
  return (
    <div className="pr-checking">
      <div className="pr-checking-top">
        <img src={checking} alt={T.proof.name} width={44} height={44} />
        <div><p className="pr-proof-line">{T.proof.checking}</p><p className="pr-muted">{T.run[job.kind]} · <span className="tnum">{passed}</span></p></div>
        <Button size="sm" icon="stop" disabled={job.stopping} onClick={() => void ask('stop', job.id)}>{job.stopping ? T.stopping : T.stop}</Button>
      </div>
      {job.check && <Steps check={job.check} />}
      <div className="pr-checking-now"><p><span role="status">{nowText(job)}</span></p>{/* Показывает, что работа движется. Читалке экрана это не нужно. Место держим и без слов: карточка не прыгает. */}
        {asking && <span className="pr-checking-why" aria-hidden="true" title={now ? stepTip(now) : undefined}>{(now && stepNow(now)) ?? '\u00a0'}</span>}</div>
      <small>{job.check ? C.leave : T.run.leave}</small>
    </div>
  );
}

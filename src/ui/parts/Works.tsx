import type { Work } from '../../contract/state.ts';
import { tilde } from '../format.ts';
import { T } from '../texts.ts';

const Q = T.quest;

/** Где сделана работа. */
export function Works({ works, value, onPick, how }: { works: Work[]; value: string | null; onPick: (p: string) => void; /** Кто делает и что будет дальше. */ how?: string }) {
  if (works.length === 0) return <div className="pr-muted">{how && <p>{how}</p>}<p>{Q.noWork}</p></div>;
  return (
    <div className="pr-runners" role="radiogroup" aria-label={Q.where}>
      {works.map((w) => <label key={w.path} className={`pr-runner ${w.path === value ? 'is-on' : ''}`}><input type="radio" name="work" checked={w.path === value} onChange={() => onPick(w.path)} /><span className="pr-runner-main"><b>{w.label}</b><small title={tilde(w.path)}>{tilde(w.path)}</small></span><span className="pr-runner-state">{w.committed ? Q.committed : Q.dirty}</span></label>)}
    </div>
  );
}

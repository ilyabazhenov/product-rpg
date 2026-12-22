import type { Attack } from '../../contract/state.ts';

/** Ударов в бою. */
export const FIGHT = 12;
export const counts = (a: Pick<Attack, 'outcome'>): boolean => a.outcome === 'blocked' || a.outcome === 'missed';

/** Ход боя: деление на удар. */
export function Pips({ attacks, live, small }: { attacks: Attack[]; live?: boolean; small?: boolean }) {
  const list = attacks.filter(counts);
  return <span className={`pr-pips ${small ? 'is-sm' : ''}`} aria-hidden="true">{Array.from({ length: FIGHT }, (_, i) => <i key={i} className={list[i] ? (list[i].outcome === 'blocked' ? 'is-ok' : 'is-no') : live && i === list.length ? 'is-now' : ''} />)}</span>;
}

import { useEffect, useState, type ReactNode } from 'react';
import { REPO } from '../../contract/api.ts';
import type { Job, UpdateView } from '../../contract/state.ts';
import { day, time } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { T } from '../texts.ts';

const U = T.updates;
/** Адреса лежат здесь, а не приходят из ленты: оттуда берём только номер версии. */
const RELEASES = `${REPO}/releases`;

const about = (v: UpdateView): { title: string; text: string; busy?: boolean } => {
  const next = v.next ?? '';
  switch (v.phase) {
    case 'source': return { title: U.version(v.version), text: U.source };
    case 'place': return { title: U.version(v.version), text: U.place };
    case 'idle': return { title: U.version(v.version), text: U.never };
    case 'checking': return { title: U.version(v.version), text: U.checking, busy: true };
    case 'current': return { title: U.version(v.version), text: U.current(v.checkedAt ? T.units.at(day(v.checkedAt), time(v.checkedAt)) : '') };
    case 'found': return { title: U.found(next), text: U.now(v.version) };
    case 'loading': return { title: U.loading(next), text: `${U.now(v.version)}. ${U.goOn}` };
    case 'verifying': return { title: U.loaded(next), text: U.verifying, busy: true };
    case 'ready': return { title: U.ready(next), text: `${U.now(v.version)}. ${U.onQuit}` };
    case 'installing': return { title: U.installing(next), text: U.saving, busy: true };
    case 'failed': return { title: U.version(v.version), text: v.failed ? `${U.failed[v.failed.at](next)}: ${U.why[v.failed.why]}` : '' };
  }
};

/** Обновление ведёт главный процесс: узнаём, что с ним сейчас, и следим дальше. */
export function useUpdate(): UpdateView | null {
  const [view, setView] = useState<UpdateView | null>(null);
  useEffect(() => { const off = window.prpg.onUpdate(setView); void window.prpg.update().then(setView); return off; }, []);
  return view;
}

/** Для экрана, где сломалось всё остальное: починить программу может только новая версия. */
export function UpdateAlone() {
  const view = useUpdate();
  return view && view.phase !== 'source' ? <UpdateRow view={view} /> : null;
}

/** Что с обновлением и что можно сделать. Живёт и на экране сбоя, поэтому состояния героев не требует. `children` — строки в той же рамке. */
export function UpdateRow({ view: v, jobs = [], children }: { view: UpdateView; jobs?: readonly Job[]; children?: ReactNode }) {
  const a = about(v);
  const job = v.phase === 'ready' ? jobs[0] : undefined;
  const web = (path: string): void => { void window.prpg.openWeb(`${RELEASES}/${path}`); };
  const check = (): void => { void window.prpg.checkUpdate(); };
  return (
    <div className="pr-box">
      <div className="pr-source pr-update">
        <div className="pr-source-main" role="status">
          <b>{a.title}</b>
          <small className={a.busy ? 'pr-spinning' : undefined}>{a.busy && <span className="hx-spin" />}{job ? U.after(T.run[job.kind]) : a.text}</small>
          {v.phase === 'loading' && <span className="pr-update-bar" role="progressbar" aria-label={a.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v.percent}><i style={{ width: `${v.percent}%` }} /></span>}
        </div>
        <div className="pr-row">
          {v.next && ['found', 'loading', 'verifying', 'ready'].includes(v.phase) && <Button variant="ghost" size="sm" onClick={() => web(`tag/v${v.next}`)}>{U.news}</Button>}
          {['idle', 'current'].includes(v.phase) && <Button size="sm" onClick={check}>{U.check}</Button>}
          {['checking', 'loading', 'verifying'].includes(v.phase) && <Button size="sm" onClick={() => void window.prpg.cancelUpdate()}>{T.cancel}</Button>}
          {v.phase === 'found' && <Button variant="primary" size="sm" onClick={() => void window.prpg.downloadUpdate()}>{U.download}</Button>}
          {v.phase === 'ready' && <Button variant="primary" size="sm" disabled={job !== undefined} onClick={() => void window.prpg.installUpdate()}>{U.install}</Button>}
          {v.phase === 'failed' && <><Button variant="ghost" size="sm" onClick={() => web('latest')}>{U.site}</Button><Button size="sm" onClick={check}>{U.retry}</Button></>}
        </div>
      </div>
      {children}
    </div>
  );
}

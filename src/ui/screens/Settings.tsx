import { useState } from 'react';
import type { RunnerView } from '../../contract/state.ts';
import { isApi } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { Button } from '../kit/Button.tsx';
import { ApiForm, KeyForm } from '../parts/ApiForm.tsx';
import { Check, Head, TopBar } from '../parts/common.tsx';
import { stateText } from '../parts/RunnerPicker.tsx';
import { T } from '../texts.ts';
import { Lockup } from './Welcome.tsx';

const S = T.settings;
const P = T.api;

function RunnerRow({ r }: { r: RunnerView }) {
  const { state, ask, toast } = useApp();
  const [mode, setMode] = useState<'key' | 'remove' | null>(null);
  const [busy, setBusy] = useState(false);
  const s = stateText(r);
  const id = r.id;
  const api = state.settings.apis.find((a) => a.id === id);
  const remove = async (): Promise<void> => {
    if (!isApi(id)) return;
    setBusy(true);
    if (await ask('removeApi', id)) toast({ text: P.removed(r.name), tone: 'success' });
    else { setBusy(false); setMode(null); }
  };
  return (
    <div className="pr-source">
      <div className="pr-source-main"><b>{r.name}</b>
        <small>{[r.version ? S.version(r.version) : null, api ? `${api.model}, ${URL.canParse(api.url) ? new URL(api.url).host : api.url}` : null, r.note].filter(Boolean).join('. ')}</small>
        {isApi(id) && (mode === 'key' ? <KeyForm id={id} name={r.name} onClose={() => setMode(null)} />
          : mode === 'remove' ? <div className="pr-row" role="group" aria-label={P.sure}><span>{P.sure}</span><Button size="sm" variant="danger" disabled={busy} onClick={() => void remove()}>{P.remove}</Button><Button size="sm" variant="ghost" autoFocus onClick={() => setMode(null)}>{T.cancel}</Button></div>
          : <div className="pr-row pr-api-tools">{api?.key && <Button size="sm" onClick={() => setMode('key')}>{P.changeKey}</Button>}<Button size="sm" variant="ghost" onClick={() => setMode('remove')}>{P.remove}</Button></div>)}
      </div>
      <span className={`pr-runner-state is-${s.tone}`}>{s.text}</span>
    </div>
  );
}

export function SettingsScreen() {
  const { state, go, ask, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const refresh = (): void => { setBusy(true); void ask('refreshRunners').finally(() => setBusy(false)); };
  const gh = state.github;
  return (
    <>
      <TopBar title={S.title} onBack={() => go({ at: 'armory' })} />
      <main className="pr-page">
        <section><Head title={S.runners} hint={<Button variant="ghost" size="sm" icon="refresh" disabled={busy} onClick={refresh}>{S.refresh}</Button>} />
          {state.runners.length === 0 && <p className="pr-muted" role="status"><span className="hx-spin" /> {T.run.looking}</p>}
          <div className="pr-box">{state.runners.map((r) => <RunnerRow key={r.id} r={r} />)}</div>
          {adding ? <ApiForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); toast({ text: P.connected, tone: 'success' }); }} />
            : state.runners.length > 0 && <Button className="pr-api-add" size="sm" icon="plus" onClick={() => setAdding(true)}>{P.add}</Button>}
          {state.ignoredKeys.length > 0 && <p className="pr-muted">{S.keys(state.ignoredKeys.join(', '))}</p>}</section>
        <section><Head title={S.github} /><p>{gh.state === 'ready' && gh.login ? S.githubReady(gh.login) : gh.note ?? T.run.looking}</p><p className="pr-muted">{S.githubText}</p></section>
        <section><Head title={S.net} /><Check checked={state.settings.net} onChange={(net) => void ask('saveSettings', { net })} hint={T.welcome.netHint}>{T.welcome.net}</Check></section>
        <section className="pr-about"><Head title={S.about} /><Lockup /><p>{T.motto}</p><p className="pr-muted">{S.data}</p></section>
      </main>
    </>
  );
}

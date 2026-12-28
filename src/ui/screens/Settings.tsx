import { useEffect, useState, type ReactNode } from 'react';
import type { AppState, RunnerView, UpdateView } from '../../contract/state.ts';
import { NEW_ISSUE } from '../../contract/api.ts';
import { isApi } from '../../core/types.ts';
import { agentsNote, type AgentCommand } from '../agents.ts';
import { useApp, type Place } from '../app.ts';
import icon from '../brand/icon.svg';
import { aboutNote, dataNote, runnersNote, type PartNote } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { ApiForm, KeyForm } from '../parts/ApiForm.tsx';
import { Head, Hint, SwitchRow, TopBar } from '../parts/common.tsx';
import { stateText } from '../parts/RunnerPicker.tsx';
import { UpdateRow } from '../parts/Update.tsx';
import { WaitLine } from '../parts/Waits.tsx';
import { T } from '../texts.ts';
import { LANG_NAMES, LANG_PART, LANGUAGE } from '../texts/language.ts';
import { spendNote, useSpending, type Counted } from '../spend.ts';
import { Agents } from './Agents.tsx';
import { LanguagePart } from './Language.tsx';
import { Spend } from './Spend.tsx';
import { Name } from './Welcome.tsx';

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
    <div className={`pr-source ${isApi(id) ? '' : 'is-middle'}`}>
      <div className="pr-source-main"><b>{r.name}</b>
        <small>{[r.version ? S.version(r.version) : null, api ? `${api.model}, ${URL.canParse(api.url) ? new URL(api.url).host : api.url}` : null, api ? r.note : null].filter(Boolean).join('. ')}{!api && r.note && <>{r.version && '. '}<Hint text={r.note} /></>}</small>
        {isApi(id) && (mode === 'key' ? <KeyForm id={id} name={r.name} onClose={() => setMode(null)} />
          : mode === 'remove' ? <div className="pr-row" role="group" aria-label={P.sure}><span>{P.sure}</span><Button size="sm" variant="danger" disabled={busy} onClick={() => void remove()}>{P.remove}</Button><Button size="sm" variant="ghost" autoFocus onClick={() => setMode(null)}>{T.cancel}</Button></div>
          : <div className="pr-row pr-api-tools">{api?.key && <Button size="sm" onClick={() => setMode('key')}>{P.changeKey}</Button>}<Button size="sm" variant="ghost" onClick={() => setMode('remove')}>{P.remove}</Button></div>)}
      </div>
      <span className={`pr-runner-state is-${s.tone}`}>{s.text}</span>
    </div>
  );
}

type Part = NonNullable<Extract<Place, { at: 'settings' }>['part']> | 'runners';
const PARTS: readonly { id: Part; icon: IconName; note: (s: AppState, u: UpdateView | null, c: AgentCommand | undefined, m: Counted) => PartNote | null }[] = [
  { id: 'runners', icon: 'people', note: runnersNote }, { id: 'spend', icon: 'bars', note: (_s, _u, _c, m) => spendNote(m) }, { id: 'data', icon: 'globe', note: dataNote }, { id: 'agents', icon: 'plug', note: (s, _, c) => agentsNote(s, c) }, { id: 'language', icon: 'chat', note: (s) => ({ text: s.settings.language === 'system' ? LANGUAGE.system : LANG_NAMES[s.settings.language] }) }, { id: 'about', icon: 'info', note: (_, u) => aboutNote(u) },
];

function Runners({ again }: { again: ReactNode }) {
  const { state, toast } = useApp();
  const [adding, setAdding] = useState(false);
  const looking = state.runners.length === 0;
  return (
    <section>
      <Head title={S.runners} hint={again} />
      {!looking && <div className="pr-box">{state.runners.map((r) => <RunnerRow key={r.id} r={r} />)}</div>}
      {adding ? <ApiForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); toast({ text: P.connected, tone: 'success' }); }} />
        : !looking && <Button className="pr-api-add" size="sm" icon="plus" onClick={() => setAdding(true)}>{P.add}</Button>}
      {state.ignoredKeys.length > 0 && <p className="pr-set-keys"><small>{S.keys(state.ignoredKeys.join(', '))}</small></p>}
    </section>
  );
}

function Data({ again }: { again: ReactNode }) {
  const { state, ask } = useApp();
  const gh = state.github;
  const tone = gh.state === 'ready' ? 'is-ok' : gh.state === 'unknown' ? '' : 'is-bad';
  return (
    <>
      <section>
        <Head title={S.facts} hint={again} />
        <div className="pr-box">
          <div className="pr-source is-middle">
            <div className="pr-source-main"><b>{S.github}</b><small>{gh.state === 'ready' && gh.login ? `${S.githubReady(gh.login)}. ` : gh.note ? <><Hint text={gh.note} />{'. '}</> : ''}{S.githubText}</small></div>
            <span className={`pr-runner-state ${tone}`}>{S.githubStates[gh.state]}</span>
          </div>
          <SwitchRow checked={state.settings.net} onChange={(net) => void ask('saveSettings', { net })} title={T.welcome.net} hint={T.welcome.netHint} />
        </div>
      </section>
      <section><Head title={S.stored} /><p className="pr-muted">{S.storedText}</p></section>
    </>
  );
}

function About() {
  const { state, update, ask, toast } = useApp();
  const licenses = async (): Promise<void> => { if (!(await window.prpg.licenses())) toast({ text: S.noLicenses, tone: 'danger' }); };
  return (
    <>
      <div><span className="pr-lockup"><img src={icon} alt="" width={40} height={40} /><Name /></span><p>{T.motto}</p></div>
      {update && (
        <section>
          <Head title={T.updates.title} />
          <UpdateRow view={update} jobs={state.jobs}>
            {update.phase !== 'source' && <SwitchRow checked={state.settings.updates} onChange={(updates) => void ask('saveSettings', { updates })} title={T.updates.auto} hint={T.updates.autoHint} />}
          </UpdateRow>
        </section>
      )}
      <section>
        <Head title={S.trouble} />
        <p className="pr-muted">{S.troubleText}</p>
        <div className="pr-row"><Button size="sm" icon="external" onClick={() => void window.prpg.openWeb(NEW_ISSUE)}>{S.report}</Button><Button size="sm" icon="folder" onClick={() => void window.prpg.journal()}>{S.journal}</Button></div>
      </section>
      <div className="pr-row"><Button variant="ghost" size="sm" icon="doc" onClick={() => void licenses()}>{S.licenses}</Button></div>
    </>
  );
}

export function SettingsScreen({ place }: { place: Extract<Place, { at: 'settings' }> }) {
  const { state, update, go, ask } = useApp();
  const part: Part = place.part ?? 'runners';
  const spent = useSpending();
  const [command, setCommand] = useState<AgentCommand>();
  useEffect(() => { void window.prpg.agent().then(setCommand, () => undefined); }, []);
  // Одна проверка и для исполнителей, и для GitHub: кнопка нужна в обоих разделах.
  const again = state.waits.some((w) => w.kind === 'runners') ? <WaitLine kind="runners" /> : <Button variant="ghost" size="sm" icon="refresh" onClick={() => void ask('refreshRunners')}>{S.refresh}</Button>;
  return (
    <>
      <TopBar title={S.title} />
      <main className="pr-set">
        <nav className="pr-set-nav" aria-label={S.parts}>
          {PARTS.map(({ id, icon, note }) => {
            const n = note(state, update, command, spent);
            return (
              <button key={id} type="button" className={`pr-item ${id === part ? 'is-on' : ''}`} aria-current={id === part ? 'page' : undefined} onClick={() => { if (id !== part) go(id === 'runners' ? { at: 'settings' } : { at: 'settings', part: id }); }}>
                <Icon name={icon} size={16} />
                <span className="pr-item-main"><b>{id === 'language' ? LANG_PART : S[id]}</b>{n && <small className={n.tone ? `is-${n.tone}` : undefined}>{n.text}</small>}</span>
              </button>
            );
          })}
        </nav>
        {/* Другой раздел начинается сверху и без чужих открытых форм. */}
        <div key={part} className="pr-set-body">{part === 'runners' ? <Runners again={again} /> : part === 'spend' ? <Spend spent={spent} /> : part === 'data' ? <Data again={again} /> : part === 'agents' ? <Agents command={command} /> : part === 'language' ? <LanguagePart /> : <About />}</div>
      </main>
    </>
  );
}

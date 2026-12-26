import { useState } from 'react';
import { AGENT_DAY } from '../../core/quest.ts';
import { CLIENTS, configFor, lastText, type AgentCommand, type Client } from '../agents.ts';
import { useApp } from '../app.ts';
import { Button } from '../kit/Button.tsx';
import { Chips, CopyButton, Head, Hint, SwitchRow, useNow } from '../parts/common.tsx';
import { T } from '../texts.ts';

const A = T.agents;

function Connect({ command }: { command: NonNullable<AgentCommand> }) {
  const [client, setClient] = useState<Client>('any');
  const text = configFor(client, command);
  const { hint, copy } = A.clients[client];
  return (
    <section>
      <Head title={A.connect} />
      <Chips label={A.connect} value={client} options={CLIENTS.map((value) => ({ value, label: A.clients[value].name }))} onPick={setClient} />
      {/* Команда длиннее окна прокручивается, в том числе с клавиатуры. */}
      <pre className="pr-config" tabIndex={0} aria-label={A.clients[client].name}>{text}</pre>
      <div className="pr-config-foot"><small>{hint}</small><CopyButton key={client} size="sm" label={copy} get={async () => text} /></div>
      {client === 'claude' && <p className="pr-config-moved"><small><Hint text={A.moved} /></small></p>}
    </section>
  );
}

/** Доступ для агентов: Claude Code, Codex и другие спрашивают ProductRPG сами. */
export function Agents({ command }: { command: AgentCommand | undefined }) {
  const { state, ask } = useApp();
  const { settings, agents } = state;
  const [busy, setBusy] = useState(false);
  const now = useNow(agents.last !== null, 30_000);
  const again = async (): Promise<void> => { setBusy(true); await ask('saveSettings', { agents: true }); setBusy(false); };
  return (
    <>
      <section>
        <Head title={T.settings.agents} />
        <div className="pr-box">
          <SwitchRow checked={settings.agents} onChange={(on) => void ask('saveSettings', { agents: on })} title={A.access} hint={A.accessHint} />
          {settings.agents && !agents.problem && command && (
            <>
              <SwitchRow checked={settings.agentsAll} onChange={(agentsAll) => void ask('saveSettings', { agentsAll })} title={A.all} hint={settings.agentsAll ? A.allOn : A.allOff} />
              <SwitchRow checked={settings.agentsSubmit} onChange={(agentsSubmit) => void ask('saveSettings', { agentsSubmit })} title={A.submit} hint={A.submitHint} />
              {settings.agentsSubmit && (
                <div className="pr-source is-middle pr-per-day">
                  <div className="pr-source-main"><b>{A.perDay}</b><small>{settings.agentsPerDay === null ? A.perDayNone : A.perDayHint}</small></div>
                  <Chips label={A.perDay} value={String(settings.agentsPerDay)} options={AGENT_DAY.map((n) => ({ value: String(n), label: n === null ? A.noLimit : String(n) }))} onPick={(v) => void ask('saveSettings', { agentsPerDay: AGENT_DAY.find((n) => String(n) === v)! })} />
                </div>
              )}
              <div className="pr-source is-middle"><div className="pr-source-main"><b>{A.last}</b><small>{lastText(agents.last, now)}</small></div></div>
            </>
          )}
        </div>
      </section>
      {settings.agents && (agents.problem
        ? <div className="pr-notice" role="status"><p>{A.failed(agents.problem)}</p><Button size="sm" disabled={busy} onClick={() => void again()}>{A.again}</Button></div>
        : command === null ? <div className="pr-notice" role="status"><p>{A.place}</p></div> : command && <Connect command={command} />)}
      <section><Head title={A.gets} /><p className="pr-muted">{A.getsText}</p></section>
    </>
  );
}

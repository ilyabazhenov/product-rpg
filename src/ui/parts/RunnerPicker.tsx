import { useId, useState } from 'react';
import type { AppState, Effort, RunnerView } from '../../contract/state.ts';
import { peakEnd } from '../../core/peak.ts';
import { isApi, type RunnerId } from '../../core/types.ts';
import { moment, time } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { TextInput } from '../kit/Field.tsx';
import { T } from '../texts.ts';
import { useApp } from '../app.ts';
import { ApiForm } from './ApiForm.tsx';
import { Chips, Head } from './common.tsx';
import { WaitLine } from './Waits.tsx';

const A = T.assess;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export function stateText(r: RunnerView): { text: string; tone: 'ok' | 'bad' | '' } {
  if (r.state === 'ready') return { text: r.pays === 'subscription' ? A.subscription : r.pays === 'key' ? A.key : A.ready, tone: 'ok' };
  if (r.state === 'limit') return { text: r.until ? A.limitTill(moment(r.until)) : A.limit, tone: 'bad' };
  return { text: A[r.state], tone: r.state === 'stopped' ? '' : 'bad' };
}

const OWN = 'default';
const usual = (efforts: readonly string[]): string => (efforts.includes(OWN) ? OWN : efforts.includes('medium') ? 'medium' : efforts[0] ?? 'medium');
const of = (r: RunnerView): Effort => ({ runner: r.id, model: r.models[0]?.id ?? '', effort: usual(r.models[0]?.efforts ?? []) });

/** С кого начать: прошлый выбор, иначе первый готовый. */
export function firstEffort(s: AppState): Effort {
  if (s.settings.last) return s.settings.last;
  const r = s.runners.find((x) => x.state === 'ready') ?? s.runners[0];
  return r ? of(r) : { runner: 'claude', model: 'opus', effort: 'medium' };
}

/** Почему этим исполнителем начать нельзя; null — можно. */
export function effortProblem(s: AppState, by: Effort): string | null {
  const r = s.runners.find((x) => x.id === by.runner);
  // Живое подключение без строки в списке ещё проверяется.
  if (!r && isApi(by.runner) && !s.settings.apis.some((a) => a.id === by.runner && !a.removed)) return A.removed;
  if (r && r.state !== 'ready' && r.state !== 'limit') return r.note ?? stateText(r).text;
  return by.model.trim() ? null : A.needModel;
}

export function RunnerPicker({ value, onChange, title = A.who, idle = false }: { /** Модель в этот раз не понадобится: о её цене молчим. */ idle?: boolean; value: Effort; onChange: (e: Effort) => void; title?: string }) {
  const { state, ask } = useApp();
  const [adding, setAdding] = useState(false);
  const names = useId();
  const now = state.runners.find((r) => r.id === value.runner);
  const known = now?.models.some((m) => m.id === value.model) ?? false;
  const [own, setOwn] = useState(false);
  // Имя не из списка вписано раньше. Пока программы ищутся, судить об этом рано.
  const typing = own || !now?.models.length || (!known && value.model !== '');
  const efforts = now?.models.find((m) => m.id === value.model)?.efforts ?? now?.models[0]?.efforts ?? EFFORTS;
  const link = state.settings.apis.find((a) => a.id === value.runner && !a.removed);
  const peak = link && !idle ? peakEnd(link.url, Date.now()) : null;
  const busy = state.waits.some((w) => w.kind === 'runners');
  const again = <Button variant="ghost" size="sm" icon="refresh" onClick={() => void ask('refreshRunners')}>{A.refresh}</Button>;
  return (
    <>
      <section>
        <Head level={3} title={title} hint={busy && state.runners.length > 0 ? <WaitLine kind="runners" /> : now && now.state !== 'ready' ? again : undefined} />
        <div className="pr-runners" role="radiogroup" aria-label={title}>
          {state.runners.map((r) => {
            const s = stateText(r);
            const on = r.id === value.runner;
            return (
              <label key={r.id} className={`pr-runner ${on ? 'is-on' : ''}`}>
                <input type="radio" name="runner" checked={on} onChange={() => { setOwn(false); onChange(of(r)); }} />
                <span className="pr-runner-main"><b>{r.name}</b><small>{r.state === 'ready' || !r.note ? A.reads : r.note}</small></span>
                <span className={`pr-runner-state ${s.tone ? `is-${s.tone}` : ''}`}>{s.text}</span>
              </label>
            );
          })}
          {state.runners.length === 0 && <WaitLine kind="runners" />}
        </div>
        {link && peak !== null && <div className="pr-notice"><p><b>{T.reading.peak(link.name)}</b> {T.reading.peakEnd(time(new Date(peak).toISOString()))}</p></div>}
        {adding ? <ApiForm onClose={() => setAdding(false)} onDone={(id, model) => { setAdding(false); setOwn(false); onChange({ runner: id, model, effort: OWN }); }} />
          : state.runners.length > 0 && <Button className="pr-api-add" variant="ghost" size="sm" icon="plus" onClick={() => setAdding(true)}>{T.api.add}</Button>}
      </section>
      {/* Пока подключают новую, модель и усилие прежнего исполнителя только сбивают. */}
      {!adding && <><section>
        <Head level={3} title={A.model} hint={now?.models.length ? A.modelHint : busy ? A.findModels : now?.state === 'ready' ? A.noModels : undefined} />
        <div className="pr-row">
          {!!now?.models.length && (
            <Chips<string> label={A.model} value={typing ? '-' : value.model} onPick={(m) => { if (m === '-') { setOwn(true); onChange({ ...value, model: '' }); return; }
              const e = now.models.find((x) => x.id === m)!.efforts; setOwn(false); onChange({ ...value, model: m, effort: e.includes(value.effort) ? value.effort : usual(e) }); }}
              options={[...now.models.map((m) => ({ value: m.id, label: m.name })), ...(now.freeModel ? [{ value: '-', label: A.other }] : [])]} />
          )}
          {typing && <TextInput className="pr-model" aria-label={A.otherLabel} placeholder={A.otherLabel} value={value.model} {...(now?.more?.length ? { list: names } : {})} onChange={(e) => onChange({ ...value, model: e.target.value })} />}
          {typing && !!now?.more?.length && <datalist id={names}>{now.more.map((m) => <option key={m} value={m} />)}</datalist>}
        </div>
      </section>
      <section>
        <Head level={3} title={A.effort} />
        <Chips label={A.effort} value={value.effort} onPick={(effort) => onChange({ ...value, effort })} options={efforts.map((e) => ({ value: e, label: T.efforts[e] ?? e }))} />
      </section></>}
    </>
  );
}

export const vendorOf = (s: AppState, id: RunnerId): string => s.runners.find((r) => r.id === id)?.vendor ?? s.settings.apis.find((a) => a.id === id)?.name ?? (id === 'claude' ? 'Anthropic' : id === 'codex' ? 'OpenAI' : A.gone);

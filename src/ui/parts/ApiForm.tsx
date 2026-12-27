import { useEffect, useId, useRef, useState } from 'react';
import type { ApiWork } from '../../contract/api.ts';
import type { ApiId } from '../../core/types.ts';
import { messageOf } from '../app.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { Icon } from '../kit/Icon.tsx';
import { SERVICES } from '../services.ts';
import { T } from '../texts.ts';
import { Chips, Head } from './common.tsx';

const P = T.api;
const OTHER = 'other';
/** Больше моделей кнопками не показать: ищем по имени. */
const FEW = 12;

/** Выполнить запрос с ошибкой прямо в форме: всплывающая закрылась бы раньше, чем её прочтут. */
function useTry(): { busy: string | null; error: string | null; clear: () => void; run: <R>(what: string, work: ApiWork, job: () => Promise<R>) => Promise<R | undefined>; cancel: () => void } {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  const running = useRef<ApiWork | null>(null);
  /** Отменил сам: сообщать об этом как об ошибке незачем. */
  const dropped = useRef(false);
  const cancel = (): void => { dropped.current = true; if (running.current) window.prpg.call('cancelApi', running.current).catch(() => undefined); };
  // Ушли с экрана — подключение не должно появиться само.
  useEffect(() => { live.current = true; return () => { live.current = false; cancel(); }; }, []);
  return {
    busy, error, cancel, clear: () => setError(null),
    async run(what, work, job) {
      setBusy(what); setError(null);
      running.current = work;
      dropped.current = false;
      try { return await job(); } catch (e) { if (live.current && !dropped.current) setError(messageOf(e)); return undefined; } finally { running.current = null; if (live.current) setBusy(null); }
    },
  };
}

/** Длинная причина в низком окне уходила под нижний край: показываем её целиком. */
function Trouble({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }); }, [text]);
  return <p ref={ref} className="pr-api-error" role="alert"><Icon name="alert" size={16} /><span>{text}</span></p>;
}

/** Подключить модель по API: сервис и ключ, потом модель и проба. */
export function ApiForm({ onDone, onClose }: { onDone: (id: ApiId, model: string) => void; onClose: () => void }) {
  const [pick, setPick] = useState(SERVICES[0]!.id);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [key, setKey] = useState('');
  const [found, setFound] = useState<{ url: string; models: { id: string; name: string }[] | null } | null>(null);
  const [model, setModel] = useState('');
  const t = useTry();
  const list = useId();
  const service = SERVICES.find((s) => s.id === pick);
  const url = service?.url ?? address;
  const few = found?.models && found.models.length > 0 && found.models.length <= FEW ? found.models : null;
  const ready = !t.busy && (found ? model.trim() !== '' : url.trim() !== '' && (!service?.keys || key.trim() !== ''));
  // Другой адрес или ключ — и список моделей уже не тот.
  const change = (job: () => void): void => { job(); setFound(null); setModel(''); t.clear(); };
  const next = async (): Promise<void> => {
    if (!found) {
      const r = await t.run(P.looking, 'models', () => window.prpg.call('apiModels', url, key));
      if (r) { setFound(r); if (r.models?.length === 1) setModel(r.models[0]!.id); }
      return;
    }
    const id = await t.run(P.probing, 'probe', () => window.prpg.call('addApi', { name: service?.name ?? name, url: found.url, key, model }));
    if (id) onDone(id, model.trim());
  };
  return (
    <form className="pr-note pr-api" aria-label={P.title} onSubmit={(e) => { e.preventDefault(); if (ready) void next(); }}>
      <Head title={P.title} level={3} hint={<Button variant="ghost" size="sm" icon="x" label={T.close} tipAlign="end" onClick={onClose} />} />
      <fieldset disabled={t.busy !== null}>
        <Chips label={P.service} value={pick} onPick={(v) => change(() => { setPick(v); setKey(''); })} options={[...SERVICES.map((s) => ({ value: s.id, label: s.name })), { value: OTHER, label: P.other }]} />
        {!service && <Field label={P.address} hint={P.addressHint}>{({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} className="is-mono" placeholder="https://api.example.com/v1" value={address} onChange={(e) => change(() => setAddress(e.target.value))} />}</Field>}
        {!service && <Field label={P.name} hint={P.nameHint}>{({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
        {service?.keys !== null && (
          <Field label={P.key} hint={service ? P.keyHint : P.keyMaybe} aside={service?.keys && <Button variant="ghost" size="sm" icon="external" onClick={() => void window.prpg.openWeb(service.keys!)}>{P.getKey}</Button>}>
            {({ id, describedBy }) => <TextInput id={id} type="password" aria-describedby={describedBy} value={key} onChange={(e) => change(() => setKey(e.target.value))} />}
          </Field>
        )}
        {service?.keys === null && <p className="pr-muted">{P.local(service.name)}</p>}
        {found && (few
          ? <div className="hx-field"><span className="hx-field-label">{P.model}</span><Chips label={P.model} value={model} onPick={(m) => { setModel(m); t.clear(); }} options={few.map((m) => ({ value: m.id, label: m.name }))} /></div>
          : <Field label={P.model} hint={found.models?.length ? P.many(found.models.length) : P.noList}>{({ id, describedBy }) => <><TextInput id={id} autoFocus aria-describedby={describedBy} list={list} className="is-mono" value={model} onChange={(e) => { setModel(e.target.value); t.clear(); }} /><datalist id={list}>{found.models?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist></>}</Field>)}
      </fieldset>
      {t.error && <Trouble text={t.error} />}
      <div className="pr-row">
        <Button type="submit" variant={found ? 'primary' : 'secondary'} disabled={!ready}>{found ? P.connect : P.next}</Button>
        {t.busy ? <small className="pr-api-busy" role="status"><span className="hx-spin" />{t.busy}</small> : found && <small>{P.probeHint}</small>}
        {t.busy && <Button variant="ghost" size="sm" onClick={t.cancel}>{T.cancel}</Button>}
      </div>
    </form>
  );
}

/** Новый ключ к прежнему подключению. */
export function KeyForm({ id, name, onClose }: { id: ApiId; name: string; onClose: () => void }) {
  const [key, setKey] = useState('');
  const t = useTry();
  const save = async (): Promise<void> => { if ((await t.run(P.probing, 'probe', async () => { await window.prpg.call('setApiKey', id, key); return true; }))) onClose(); };
  return (
    <form className="pr-api-key" onSubmit={(e) => { e.preventDefault(); if (key.trim() && !t.busy) void save(); }}>
      <div className="pr-row">
        <TextInput autoFocus type="password" aria-label={P.newKey(name)} placeholder={P.newKey(name)} disabled={t.busy !== null} value={key} onChange={(e) => { setKey(e.target.value); t.clear(); }} />
        <Button type="submit" size="sm" disabled={!key.trim() || t.busy !== null}>{T.save}</Button>
        <Button size="sm" variant="ghost" onClick={() => { if (t.busy) t.cancel(); else onClose(); }}>{T.cancel}</Button>
      </div>
      {t.busy && <small className="pr-api-busy" role="status"><span className="hx-spin" />{t.busy}</small>}
      {t.error && <Trouble text={t.error} />}
    </form>
  );
}

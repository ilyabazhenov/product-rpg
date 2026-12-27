import { useState } from 'react';
import { useApp } from '../app.ts';
import face from '../brand/proven.svg';
import dark from '../brand/name-dark.svg';
import light from '../brand/name-light.svg';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { lang, LANGS } from '../../lang/index.ts';
import { homeless } from '../format.ts';
import { Check, Chips } from '../parts/common.tsx';
import { firstEffort, RunnerPicker } from '../parts/RunnerPicker.tsx';
import { UpdateRow } from '../parts/Update.tsx';
import { T } from '../texts.ts';
import { LANG_NAMES, LANGUAGE } from '../texts/language.ts';
import { useLanguage } from './Language.tsx';

const W = T.welcome;

export const Name = () => (
  <><img className="is-light" src={light} alt={T.app} height={40} /><img className="is-dark" src={dark} alt={T.app} height={40} /></>
);

/** `showUpdate` — обновление попросили из меню: настроек до первого входа ещё нет. */
export function Welcome({ showUpdate }: { showUpdate: boolean }) {
  const { state, update, ask } = useApp();
  const [by, setBy] = useState<ReturnType<typeof firstEffort> | null>(null);
  const [net, setNet] = useState(state.settings.net);
  const now = by ?? firstEffort(state);
  const language = useLanguage();
  const last = now.model ? { last: now } : {};
  const ready = state.runners.some((r) => r.state === 'ready');
  return (
    <main className="pr-welcome">
      <aside><span className="pr-lockup"><Name /></span><img src={face} alt={T.proof.name} width={220} height={220} /><h1>{W.title}</h1><p>{W.text}</p><small>{T.motto}</small></aside>
      <section className="pr-form">
        {/* Окно откроется заново: выбранное записываем раньше, чтобы оно не потерялось. Чего человек не выбирал, не пишем: исполнителей могли ещё не найти. */}
        <Chips label={LANGUAGE.title} value={lang()} options={LANGS.map((l) => ({ value: l, label: LANG_NAMES[l] }))} onPick={(l) => { if (!language.busy) void ask('saveSettings', { net, ...(by ? last : {}) }).then((ok) => { if (ok) void language.change(l); }); }} />
        {/* Настройки сбросились сами: без объяснения человек решил бы, что пропало всё. */}
        {state.restored.length > 0 && <div className="pr-notice"><Icon name="info" /><p>{homeless(state.restored.join('. '))}. {T.armory.restoredText}</p></div>}
        {showUpdate && update && <UpdateRow view={update} />}
        <p className="pr-muted">{W.reads}</p>
        {/* Согласие на сеть — до выбора модели: в низком окне оно не должно прятаться под кнопкой. */}
        <Check checked={net} onChange={setNet} hint={W.netHint}>{W.net}</Check>
        <RunnerPicker key={state.runners.length} value={now} onChange={setBy} />
        <div className="pr-foot">
          <Button variant="primary" onClick={() => void ask('saveSettings', { welcomed: true, net, ...last })}>{W.start}</Button>
          {!ready && state.runners.length > 0 && <small>{W.later}</small>}
        </div>
      </section>
    </main>
  );
}

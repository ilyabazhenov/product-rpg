import { useState } from 'react';
import { LANGS, type LangChoice } from '../../lang/index.ts';
import { useApp } from '../app.ts';
import { Head } from '../parts/common.tsx';
import { returnTo } from '../places.ts';
import { LANG_NAMES, LANGUAGE as L } from '../texts/language.ts';

let leaving: number | undefined;
/** Смена языка открывает окно заново. Не вышло — остаёмся здесь и говорим почему. */
export function useLanguage(): { busy: boolean; change: (to: LangChoice, back?: boolean) => Promise<void> } {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    async change(to, back = false) {
      setBusy(true);
      window.clearTimeout(leaving);
      if (back) returnTo.set('language');
      const why = await window.prpg.language(to).catch((e: unknown) => String(e));
      if (why !== null) { returnTo.take(); toast({ text: why, tone: 'danger' }); }
      // Язык на деле тот же, и окно осталось: возвращать некуда. Если его открывают заново, таймер уйдёт вместе с ним.
      else if (back) leaving = window.setTimeout(() => { returnTo.take(); }, 3_000);
      setBusy(false);
    },
  };
}

export function LanguagePart() {
  const { state } = useApp();
  const { busy, change } = useLanguage();
  const now = state.settings.language;
  const job = state.jobs[0];
  const off = busy || job !== undefined;
  const rows: { id: LangChoice; name: string; note?: string }[] = [{ id: 'system', name: L.system, ...(now === 'system' ? { note: L.now } : {}) }, ...LANGS.map((id) => ({ id, name: LANG_NAMES[id] }))];
  return (
    <section>
      <Head title={L.title} />
      <div className="pr-runners" role="radiogroup" aria-label={L.title}>
        {rows.map((r) => (
          <label key={r.id} className={`pr-runner ${now === r.id ? 'is-on' : ''} ${off ? 'is-off' : ''}`}>
            <input type="radio" name="language" checked={now === r.id} disabled={off} onChange={() => void change(r.id, true)} />
            <span className="pr-runner-main"><b lang={r.id === 'system' ? undefined : r.id}>{r.name}</b>{r.note && <small>{r.note}</small>}</span>
          </label>
        ))}
      </div>
      {busy ? <div className="pr-notice" role="status"><span className="hx-spin" /><p>{L.changing}</p></div> : job && <div className="pr-notice"><p>{L.busy(state.heroes.find((h) => h.id === job.heroId)?.name ?? '')}</p></div>}
      <p className="pr-muted pr-language-note">{L.note}</p>
    </section>
  );
}

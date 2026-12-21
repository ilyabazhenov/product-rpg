import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { AppState } from '../contract/state.ts';
import { AppContext, messageOf, type App, type Place, type ToastSpec } from './app.ts';
import { Button } from './kit/Button.tsx';
import { jobOf } from './format.ts';
import { Toasts, type Shown } from './parts/Toasts.tsx';
import { UpdateAlone, UpdateRow, useUpdate } from './parts/Update.tsx';
import { AddHero } from './screens/AddHero.tsx';
import { Armory } from './screens/Armory.tsx';
import { Assess, Run } from './screens/Assess.tsx';
import { HeroCard } from './screens/HeroCard.tsx';
import { QuestScreen } from './screens/Quest.tsx';
import { SettingsScreen } from './screens/Settings.tsx';
import { TrialScreen } from './screens/Trial.tsx';
import { Tune } from './screens/Tune.tsx';
import { Welcome } from './screens/Welcome.tsx';
import './styles/tokens.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/forms.css';
import './styles/app.css';
import './styles/screens.css';
import { T } from './texts.ts';

function Screen({ place, last }: { place: Place; last: string | null }) {
  switch (place.at) {
    case 'armory': return <Armory last={last} />;
    case 'add': return <AddHero />;
    case 'settings': return <SettingsScreen place={place} />;
    case 'hero': return <HeroCard key={place.id} {...place} />;
    case 'assess': return <Assess {...place} />;
    case 'run': return <Run {...place} />;
    case 'quest': return <QuestScreen {...place} />;
    case 'trial': return <TrialScreen {...place} />;
    case 'tune': return <Tune {...place} />;
  }
}

class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError(): { broken: boolean } { return { broken: true }; }
  override componentDidCatch(e: unknown): void { console.error(e); }
  override render(): ReactNode {
    return this.state.broken ? <main className="pr-empty"><div className="pr-fatal"><h2>{T.broken}</h2><button type="button" className="hx-btn hx-btn--primary hx-btn--md" onClick={() => window.location.reload()}>{T.reload}</button><UpdateAlone /></div></main> : this.props.children;
  }
}

function Root() {
  const [state, setState] = useState<AppState | null>(null);
  const [place, setPlace] = useState<Place>({ at: 'armory' });
  const [last, setLast] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Shown[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const [showUpdate, setShowUpdate] = useState(false);
  // Подписка на просьбу из меню — раньше первого вопроса об обновлении: после него главный процесс считает, что его слышат.
  useEffect(() => window.prpg.onShowUpdate(() => { setShowUpdate(true); setPlace({ at: 'settings', part: 'about' }); }), []);
  const update = useUpdate();
  const next = useRef(1);

  const toast = useCallback((t: ToastSpec) => {
    const id = next.current++;
    setToasts((all) => [{ ...t, id }, ...all.filter((x) => x.text !== t.text)].slice(0, 3));
  }, []);
  const go = useCallback((p: Place) => { if ('id' in p) setLast(p.id); setPlace(p); }, []);
  const ask = useCallback<App['ask']>(async (method, ...args) => {
    try {
      const value = await window.prpg.call(method, ...args);
      // Новый экран не должен открыться раньше, чем придёт новое состояние.
      setState(await window.prpg.call('state'));
      return { value };
    } catch (e) { toast({ text: messageOf(e) || T.failed, tone: 'danger' }); return undefined; }
  }, [toast]);

  useEffect(() => {
    const off = window.prpg.onState(setState);
    window.prpg.call('state').then(setState, (e: unknown) => setFatal(messageOf(e)));
    const look = (): void => { void window.prpg.call('refreshHeroes').catch(() => undefined); };
    window.addEventListener('focus', look);
    return () => { off(); window.removeEventListener('focus', look); };
  }, []);
  const restart = async (): Promise<void> => {
    setFatal('');
    try { await window.prpg.restart(); setState(await window.prpg.call('state')); setFatal(null); } catch (e) { setFatal(messageOf(e)); }
  };

  // Герой исчез или работа кончилась, пока экран открыт.
  const id = 'id' in place ? place.id : null;
  const stat = place.at === 'hero' ? place.stat : undefined;
  const part = place.at === 'settings' ? place.part : undefined;
  const alive = id === null || (state?.heroes.some((h) => h.id === id) ?? true);
  const running = place.at === 'run' && state !== null && jobOf(state.jobs, place.id) !== undefined;
  useEffect(() => {
    if (!state) return;
    if (!alive) setPlace({ at: 'armory' });
    else if (place.at === 'run' && !running) setPlace({ at: 'hero', id: place.id });
  }, [state, alive, running, place]);
  useEffect(() => { for (const e of document.querySelectorAll('main, .pr-card-side, .pr-form')) e.scrollTo(0, 0); }, [place]);
  // Новый экран начинается с заголовка: иначе фокус теряется вместе с нажатой кнопкой.
  useEffect(() => { if (document.activeElement === document.body || !document.activeElement) document.querySelector<HTMLElement>('.pr-top-title')?.focus({ preventScroll: true }); }, [place.at, id, stat, part]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const cmd = e.metaKey || e.ctrlKey;
      if (cmd && e.key === 'n') { e.preventDefault(); go({ at: 'add' }); return; }
      if (cmd && e.key === ',') { e.preventDefault(); if (place.at !== 'settings') go({ at: 'settings' }); return; }
      const field = e.target instanceof HTMLElement && e.target.matches('input:not([type=checkbox]):not([type=radio]), textarea, select');
      if (e.key !== 'Escape' || e.defaultPrevented || field) return;
      if (place.at === 'hero') go(place.stat ? { at: 'hero', id: place.id } : { at: 'armory' });
      else if (id !== null) go({ at: 'hero', id }); else go({ at: 'armory' });
    };
    if (!state?.settings.welcomed) return;
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [place, id, go, state?.settings.welcomed]);

  const app = useMemo<App | null>(() => (state ? { state, update, go, toast, ask } : null), [state, update, go, toast, ask]);
  return (
    <div className={`pr-app ${navigator.userAgent.includes('Mac') ? 'is-mac' : ''}`}>
      {fatal !== null && !state ? (
        <main className="pr-empty" role="alert"><div className="pr-fatal"><h2>{T.fatal}</h2><p>{fatal}</p><p className="pr-muted">{T.fatalText}</p><Button variant="primary" disabled={fatal === ''} onClick={() => void restart()}>{fatal === '' ? T.restarting : T.reload}</Button>{update && update.phase !== 'source' && <UpdateRow view={update} />}</div></main>
      ) : !app ? <main className="pr-empty"><div className="pr-fatal"><p className="pr-muted" role="status"><span className="hx-spin" /> {T.loading}</p>{showUpdate && update && <UpdateRow view={update} />}</div></main> : (
        <AppContext.Provider value={app}>{!app.state.settings.welcomed ? <Welcome showUpdate={showUpdate} /> : alive && !(place.at === 'run' && !running) ? <Screen place={place} last={last} /> : null}</AppContext.Provider>
      )}
      <Toasts list={toasts} onClose={(x) => setToasts((all) => all.filter((t) => t.id !== x))} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Guard><Root /></Guard>);

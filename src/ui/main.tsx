import './lang.ts';
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { STOPPED, type MenuPlace } from '../contract/api.ts';
import type { AppState } from '../contract/state.ts';
import { AppContext, messageOf, moved, useApp, useHero, type App, type Place, type ToastSpec } from './app.ts';
import { Button } from './kit/Button.tsx';
import { Icon } from './kit/Icon.tsx';
import { HeroFrame } from './parts/HeroFrame.tsx';
import { BatchEnd } from './parts/BatchEnd.tsx';
import { Opening } from './parts/Opening.tsx';
import { Rail } from './parts/Rail.tsx';
import { back as before, enter, inOrder, returnTo, valid, visit } from './places.ts';
import { Toasts, type Shown } from './parts/Toasts.tsx';
import { UpdateAlone, UpdateRow, useUpdate } from './parts/Update.tsx';
import { AddHero } from './screens/AddHero.tsx';
import { Armory, type Unfolded } from './screens/Armory.tsx';
import { Assess, Run } from './screens/Assess.tsx';
import { LOG, type LogView } from './parts/History.tsx';
import { CheckAll } from './screens/CheckAll.tsx';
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
import './styles/spend.css';
import { T } from './texts.ts';

/** Стоит под любым экраном: человек должен узнать об этом раньше, чем закроет программу. */
function Unsaved() {
  const { state, ask } = useApp();
  const [busy, setBusy] = useState(false);
  if (state.unsaved === null) return null;
  const again = async (): Promise<void> => { setBusy(true); await ask('saveAgain'); setBusy(false); };
  return <div className="pr-notice is-bad pr-unsaved" role="alert"><Icon name="alert" /><p><b>{T.unsaved}.</b> {state.unsaved}. {T.unsavedText}</p><Button size="sm" disabled={busy} onClick={() => void again()}>{T.saveAgain}</Button></div>;
}

function Screen({ place, unfolded }: { place: Place; unfolded: Unfolded }) {
  switch (place.at) {
    case 'armory': return <Armory unfolded={unfolded} />;
    case 'add': return <AddHero />;
    case 'settings': return <SettingsScreen place={place} />;
    // Ключ отделяет героев друг от друга: согласие, команда тестов и набранный текст живут в экранах и к другому герою не переходят.
    default: return <HeroRoom key={place.id} place={place} />;
  }
}

function HeroRoom({ place }: { place: Extract<Place, { id: string }> }) {
  const hero = useHero(place.id)!;
  const why = useState(false);
  const log = useState<LogView>(LOG);
  return (
    <HeroFrame hero={hero} place={place}>
      {place.at === 'hero' ? <HeroCard {...place} why={why} log={log} /> : place.at === 'assess' ? <Assess {...place} /> : place.at === 'run' ? <Run {...place} /> : place.at === 'checkAll' ? <CheckAll {...place} /> : place.at === 'quest' ? <QuestScreen key={place.quest} {...place} /> : place.at === 'trial' ? <TrialScreen {...place} /> : <Tune {...place} />}
    </HeroFrame>
  );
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
  const [raw, setPlace] = useState<Place>(() => (returnTo.take() === 'language' ? { at: 'settings', part: 'language' } : { at: 'armory' }));
  const unfolded = useState(false);
  const [toasts, setToasts] = useState<Shown[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const [showUpdate, setShowUpdate] = useState(false);
  // Подписка на просьбу из меню — раньше первого вопроса об обновлении: после него главный процесс считает, что его слышат.
  useEffect(() => window.prpg.onShowUpdate(() => { setShowUpdate(true); setPlace({ at: 'settings', part: 'about' }); }), []);
  const [menuAsk, setMenuAsk] = useState<MenuPlace | null>(null);
  useEffect(() => window.prpg.onMenu(setMenuAsk), []);
  const update = useUpdate();
  const next = useRef(1);

  const toast = useCallback((t: ToastSpec) => {
    const id = next.current++;
    setToasts((all) => [{ ...t, id }, ...all.filter((x) => (x.key ?? x.text) !== (t.key ?? t.text))].filter((x, i) => i < 3 || x.key !== undefined));
  }, []);
  useEffect(moved, [raw]);
  const go = useCallback((p: Place) => setPlace((now) => enter(now, p)), []);
  const back = useCallback(() => setPlace(before), []);
  /** Где оставили каждого героя. Помним, пока открыта программа. */
  const left = useRef(new Map<string, Place>());
  const toHero = useCallback((id: string) => setPlace((now) => visit(now, id, left.current)), []);
  const ask = useCallback<App['ask']>(async (method, ...args) => {
    try {
      const value = await window.prpg.call(method, ...args);
      // Новый экран не должен открыться раньше, чем придёт новое состояние.
      setState(await window.prpg.call('state'));
      return { value };
    } catch (e) { if (messageOf(e) !== STOPPED) toast({ text: messageOf(e) || T.failed, tone: 'danger' }); return undefined; }
  }, [toast]);

  const reads = useRef(0);
  /** Узнать состояние; `again` — подняв сценарии заново. Прежний вопрос при этом отвечает отказом: он уже ничего не значит. */
  const read = useCallback(async (again = false): Promise<void> => {
    const n = ++reads.current;
    try {
      if (again) await window.prpg.restart();
      const s = await window.prpg.call('state');
      if (n === reads.current) { setState(s); setFatal(null); }
    } catch (e) { if (n === reads.current) setFatal(messageOf(e)); }
  }, []);
  useEffect(() => {
    const off = window.prpg.onState(setState);
    void read();
    const look = (): void => { void window.prpg.call('refreshHeroes').catch(() => undefined); };
    window.addEventListener('focus', look);
    return () => { off(); window.removeEventListener('focus', look); };
  }, [read]);
  // Экран сбоя сменяется экраном загрузки: зависнет и новый процесс — кнопка там вернётся.
  const restart = (): void => { setFatal(null); void read(true); };

  // Герой исчез или работа кончилась, пока экран открыт: новое место — уже в этом кадре, а запоминаем его следом.
  const place = useMemo(() => (state ? valid(raw, state) : raw), [raw, state]);
  useEffect(() => { if (place !== raw) setPlace((now) => (now === raw ? place : now)); }, [place, raw]);
  useEffect(() => { if ('id' in place) left.current.set(place.id, place); }, [place]);
  const id = 'id' in place ? place.id : null;
  const stat = place.at === 'hero' ? place.stat : undefined;
  const tab = place.at === 'hero' ? place.tab : undefined;
  const quest = place.at === 'quest' ? place.quest : undefined;
  const part = place.at === 'settings' ? place.part : undefined;
  // К проверке из уведомления прокручивает сама её строка.
  useEffect(() => { if (place.at === 'hero' && place.check) return; for (const e of document.querySelectorAll('main, .pr-card-side')) e.scrollTo(0, 0); }, [place]);
  // Новый экран начинается с заголовка: иначе фокус теряется вместе с нажатой кнопкой.
  useEffect(() => { if (document.activeElement === document.body || !document.activeElement) document.querySelector<HTMLElement>('[data-title]')?.focus({ preventScroll: true }); }, [place.at, id, stat, tab, quest, part]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const cmd = e.metaKey || e.ctrlKey;
      if (cmd && e.key === 'n') { e.preventDefault(); go({ at: 'add' }); return; }
      if (cmd && e.key === ',') { e.preventDefault(); if (place.at !== 'settings') go({ at: 'settings' }); return; }
      // По месту клавиши: в русской раскладке буква другая.
      if (cmd && e.shiftKey && e.code === 'KeyH') { e.preventDefault(); go({ at: 'armory' }); return; }
      const n = cmd && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key) ? inOrder(state?.heroes ?? [])[Number(e.key) - 1] : undefined;
      if (n) { e.preventDefault(); toHero(n.id); return; }
      const field = e.target instanceof HTMLElement && e.target.matches('input:not([type=checkbox]):not([type=radio]), textarea, select');
      if (e.key !== 'Escape' || e.defaultPrevented || field) return;
      back();
    };
    if (!state?.settings.welcomed) return;
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [place, go, back, toHero, state?.heroes, state?.settings.welcomed]);

  // Из меню: до первого запуска такие экраны не нужны, просьбу просто забываем.
  useEffect(() => {
    if (!menuAsk || !state) return;
    if (state.settings.welcomed && !(menuAsk === 'settings' && place.at === 'settings')) go({ at: menuAsk });
    setMenuAsk(null);
  }, [menuAsk, state, place.at, go]);

  const app = useMemo<App | null>(() => (state ? { state, update, place, go, back, toast, ask } : null), [state, update, place, go, back, toast, ask]);
  return (
    <div className="pr-app">
      {fatal !== null && !state ? (
        <main className="pr-empty" role="alert"><div className="pr-fatal"><h2>{T.fatal}</h2><p>{fatal}</p><p className="pr-muted">{T.fatalText}</p><Button variant="primary" onClick={restart}>{T.reload}</Button><Button variant="ghost" onClick={() => void window.prpg.journal()}>{T.settings.journal}</Button>{update && update.phase !== 'source' && <UpdateRow view={update} />}</div></main>
      ) : !app ? <main className="pr-empty"><div className="pr-fatal"><Opening onAgain={() => void read(true)} />{showUpdate && update && <UpdateRow view={update} />}</div></main> : (
        <AppContext.Provider value={app}>{!app.state.settings.welcomed ? <Welcome showUpdate={showUpdate} /> : <><BatchEnd /><Rail onHero={toHero} /><div className="pr-room"><Screen place={place} unfolded={unfolded} /><Unsaved /></div></>}</AppContext.Provider>
      )}
      <Toasts list={toasts} onClose={(x) => setToasts((all) => all.filter((t) => t.id !== x))} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Guard><Root /></Guard>);

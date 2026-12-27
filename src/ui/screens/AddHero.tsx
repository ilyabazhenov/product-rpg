import { useEffect, useMemo, useRef, useState } from 'react';
import { STOPPED } from '../../contract/api.ts';
import type { Candidate, Source, WaitKind } from '../../contract/state.ts';
import { kitFor } from '../../core/checks.ts';
import { ROLE_NAMES, TYPE_NAMES, STAT_NAMES } from '../../core/names.ts';
import { BEASTS, HERO_TYPES, HUES, type Beast, type HeroType, type Hue, type Stage } from '../../core/types.ts';
import { messageOf, useApp } from '../app.ts';
import { Drafts } from '../drafts.ts';
import { day, shortPath, size } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Chips, Head, Hint, Proof, TopBar } from '../parts/common.tsx';
import { Figure, hueOf, Land, sample } from '../parts/Figure.tsx';
import { cancelWait, WaitLine } from '../parts/Waits.tsx';
import { Whom } from '../parts/Whom.tsx';
import { T } from '../texts.ts';

const A = T.add;
const SHOWN = 8;
type Tab = 'mac' | 'github';

const place = (s: Source): string => (s.kind === 'folder' ? shortPath(s.path) : s.repo);
/** Две папки с одинаковыми концами пути — разные папки. */
const keyOf = (s: Source): string => (s.kind === 'folder' ? s.path : s.repo.toLowerCase());
const pick = <V,>(list: readonly V[], seed: string): V => list[[...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % list.length]!;

/** `kind` — чем показать ход и что прервать, если с экрана ушли. */
function useList(kind: WaitKind, load: () => Promise<Candidate[]>, on: boolean): { list: Candidate[] | null; error: string | null; again: () => void } {
  const [list, setList] = useState<Candidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on || (list && n === 0)) return;
    let live = true;
    let busy = true;
    setError(null);
    load().then((l) => { if (live) setList(l); }, (e: unknown) => { if (live) { setError(messageOf(e)); setList([]); } }).finally(() => { busy = false; });
    return () => { live = false; if (busy) cancelWait(kind); };
  }, [on, n]); // eslint-disable-line react-hooks/exhaustive-deps
  return { list, error, again: () => { setList(null); setN((x) => x + 1); } };
}

function Rows({ list, chosen, onPick }: { list: Candidate[]; chosen: string | null; onPick: (c: Candidate) => void }) {
  return (
    <ul className="pr-rows">
      {list.map((c) => (
        <li key={keyOf(c.source)}>
          <button type="button" className={`pr-item ${chosen === keyOf(c.source) ? 'is-on' : ''}`} aria-pressed={chosen === keyOf(c.source)} onClick={() => onPick(c)}>
            <Icon name={c.source.kind === 'folder' ? 'folder' : 'branch'} />
            <span className="pr-item-main"><b>{c.name}</b><small>{c.source.kind === 'repo' ? [c.detail, c.source.closed ? A.closed : A.public].filter(Boolean).join(' · ') : TYPE_NAMES[c.type]}</small></span>
            {c.at && <small>{day(c.at)}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
}

interface Form { name: string; about: string; type: HeroType; typeBy: string | null; /** Тип ещё узнаём; выбранный руками не трогаем. */ typing: boolean; /** Не выбрана — добавить нельзя: набор проверок решает владелец. */ stage: Stage | null; beast: Beast; hue: Hue; sources: Candidate[] }

/** Начатые карточки переживают и уход на другой экран, и выбор другого проекта. */
const drafts = new Drafts<Form>();

export function AddHero() {
  const { state, go, ask, toast } = useApp();
  const [tab, setTab] = useState<Tab>('mac');
  const [all, setAll] = useState(false);
  const [find, setFind] = useState('');
  const [form, setForm] = useState<Form | null>(drafts.now && { ...drafts.now, typing: false });
  const [taken, setTaken] = useState<Candidate | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Что читаем и откуда попросили: слева, чтобы начать, или в карточке, чтобы добавить. */
  const [look, setLook] = useState<{ kind: 'folder' | 'repo'; more: boolean } | null>(null);
  const added = useRef(false);
  /** В низком окне выбор «для кого» ниже края: надпись у кнопок ведёт к нему. */
  const whom = useRef<HTMLElement>(null);
  useEffect(() => { drafts.now = added.current ? null : form; }, [form]);
  useEffect(() => () => { cancelWait('folder'); cancelWait('repo'); cancelWait('type'); }, []);
  const gh = state.github;
  const mac = useList('claude', () => window.prpg.call('claudeProjects'), tab === 'mac');
  const repos = useList('repos', () => window.prpg.call('repos'), tab === 'github' && gh.state === 'ready');
  const now = tab === 'mac' ? mac : repos;
  const list = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (now.list ?? []).filter((c) => (tab === 'mac' ? c.heroId === null : c.heroId === null || q !== '') && (tab === 'mac' || !q || keyOf(c.source).includes(q)));
  }, [now.list, find, tab]);
  const isLink = /github\.com\/|^[\w.-]+\/[\w.-]+$/.test(find.trim());
  const heroName = (id: string | null): string => state.heroes.find((h) => h.id === id)?.name ?? '';

  const choose = (c: Candidate, typing = false): void => {
    if (form?.sources[0] && keyOf(form.sources[0].source) === keyOf(c.source)) return;
    if (form?.sources[0]) drafts.keep(keyOf(form.sources[0].source), form);
    if (c.heroId) { setTaken(c); setForm(null); return; }
    setTaken(null);
    const was = drafts.take(keyOf(c.source));
    // Тип в прошлый раз не успели узнать — узнаём снова, выбранный руками не трогаем.
    if (was) { setForm({ ...was, typing: typing && was.typing }); return; }
    const used = new Set(state.heroes.map((h) => h.hue));
    const hues = HUES.filter((h) => !used.has(h));
    setForm({ name: c.name, stage: null, about: '', type: c.type, typeBy: c.typeBy, typing, beast: pick(BEASTS, c.name), hue: pick(hues.length ? hues : HUES, c.name), sources: [c] });
  };
  const run = async (kind: 'folder' | 'repo', what: string, more: boolean, then: (c: Candidate) => void): Promise<void> => {
    if (look) return;
    setBusy(true); setLook({ kind, more });
    const r = await (kind === 'folder' ? ask('inspectFolder', what) : ask('inspectRepo', what));
    setBusy(false); setLook(null);
    if (r) then(r.value);
  };
  const folder = async (more: boolean, then: (c: Candidate) => void): Promise<void> => { const path = await window.prpg.pickFolder(); if (path) await run('folder', path, more, then); };
  const more = (c: Candidate): void => {
    if (c.heroId) { toast({ text: A.taken(heroName(c.heroId)), tone: 'danger' }); return; }
    setLink(null);
    setForm((f) => (f && !f.sources.some((s) => keyOf(s.source) === keyOf(c.source)) ? { ...f, sources: [...f.sources, c] } : f));
  };
  /** Из списка тип репозитория не виден: читаем его файлы после выбора. */
  const pickRepo = (c: Candidate): void => {
    const ours = keyOf(c.source);
    if (form?.sources[0] && keyOf(form.sources[0].source) === ours) return;
    const look = c.source.kind === 'repo' && !c.heroId;
    choose(c, look);
    if (!look || c.source.kind !== 'repo') return;
    const found = (x: Partial<Form>): void => setForm((f) => (f?.typing && f.sources[0] && keyOf(f.sources[0].source) === ours ? { ...f, ...x, typing: false } : f));
    cancelWait('type');
    window.prpg.call('inspectRepo', c.source.repo, 'type').then((x) => found({ type: x.type, typeBy: x.typeBy }), () => found({}));
  };
  const add = async (study: boolean): Promise<void> => {
    if (!form?.stage) return;
    setBusy(true);
    const r = await ask('addHero', { name: form.name, about: form.about, type: form.type, stage: form.stage, beast: form.beast, hue: form.hue, sources: form.sources.map((s) => s.source) });
    setBusy(false);
    if (r) { added.current = true; drafts.now = null; }
    if (r) go(study ? { at: 'assess', id: r.value } : { at: 'hero', id: r.value });
  };
  const join = async (c: Candidate): Promise<void> => { if (await ask('addSource', c.heroId!, c.source)) { toast({ text: A.joined(heroName(c.heroId)), tone: 'success' }); go({ at: 'hero', id: c.heroId! }); } };
  const kit = form && kitFor({ type: form.type, stage: form.stage ?? 'all' });
  const why = form?.stage === null ? T.ready.need : null;
  const chosen = form?.sources[0] ?? taken;
  const owner = state.heroes.find((h) => h.id === taken?.heroId);
  // Подключать есть что, только если папки у героя ещё нет: она заменит копию с GitHub.
  const joins = taken?.source.kind === 'folder' && owner !== undefined && !owner.sources.some((s) => s.kind === 'folder');

  return (
    <>
      <TopBar title={A.title} />
      <main className="pr-add">
        <section className="pr-add-list" aria-label={A.from}>
          <div className="hx-seg pr-seg" role="group" aria-label={A.from}>
            {(['mac', 'github'] as const).map((t) => <button key={t} type="button" aria-pressed={tab === t} className={tab === t ? 'is-on' : ''} onClick={() => { setTab(t); setAll(false); setFind(''); }}>{A[t]}</button>)}
          </div>
          {tab === 'mac'
            ? <Button icon="folder" disabled={busy} onClick={() => void folder(false, (c) => choose(c))}>{A.pick}</Button>
            : <form className="pr-row" onSubmit={(e) => { e.preventDefault(); if (isLink) void run('repo', find, false, (c) => choose(c)); }}>
                <TextInput aria-label={A.find} placeholder={A.find} value={find} onChange={(e) => setFind(e.target.value)} />
                {isLink && <Button type="submit" disabled={busy}>{A.addLink}</Button>}
              </form>}
          {look && !look.more && <WaitLine kind={look.kind} />}
          {tab === 'github' && gh.state !== 'ready' && <div className="pr-note">{state.waits.some((w) => w.kind === 'runners') ? <p className="pr-spinning" role="status"><span className="hx-spin" />{T.waits.runners}</p> : <p>{gh.note ? <Hint text={gh.note} /> : T.stopped}</p>}<p>{A.linkOnly}</p>{!state.waits.some((w) => w.kind === 'runners') && <Button size="sm" icon="refresh" onClick={() => void ask('refreshRunners')}>{A.retry}</Button>}</div>}
          {(tab === 'mac' || gh.state === 'ready') && (
            <>
              <h2 className="pr-cap">{tab === 'mac' ? A.fromClaude : A.repos}</h2>
              {now.list === null && <WaitLine kind={tab === 'mac' ? 'claude' : 'repos'} />}
              {now.error && <div className="pr-note"><p>{now.error === STOPPED ? T.stopped : tab === 'mac' ? A.claudeFailed : now.error}</p><Button size="sm" icon="refresh" onClick={now.again}>{A.retry}</Button></div>}
              {now.list !== null && !now.error && list.length === 0 && <p className="pr-muted">{tab === 'mac' ? A.noClaude : A.noRepos}</p>}
              <Rows list={all ? list : list.slice(0, SHOWN)} chosen={chosen ? keyOf(chosen.source) : null} onPick={tab === 'mac' ? choose : pickRepo} />
              <div className="pr-add-more">
                {!all && list.length > SHOWN && <Button variant="ghost" size="sm" onClick={() => setAll(true)}>{A.showAll(list.length)}</Button>}
                {tab === 'github' && gh.login && <small>{A.login(gh.login)}</small>}
              </div>
            </>
          )}
        </section>

        {!form && (
          <section className="pr-add-none">
            {taken
              ? <Proof mood="checking" quiet action={<>{joins && <Button variant="primary" onClick={() => void join(taken)}>{A.joinTo(heroName(taken.heroId))}</Button>}<Button variant={joins ? 'secondary' : 'primary'} onClick={() => go({ at: 'hero', id: taken.heroId! })}>{A.openHero}</Button></>}><h2>{taken.name}</h2><p>{A.taken(heroName(taken.heroId))}{joins ? `. ${A.joinText}` : ''}</p></Proof>
              : <Proof mood="checking" quiet><h2>{look ? T.waits[look.kind] : A.choose}</h2><p>{A.chooseText}</p></Proof>}
          </section>
        )}
        {form && kit && (
          <>
            <section className="pr-form">
              <Field label={A.name}>{({ id }) => <TextInput id={id} value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
              <Field label={A.about} hint={A.aboutHint}>{({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} value={form.about} maxLength={120} onChange={(e) => setForm({ ...form, about: e.target.value })} />}</Field>
              <section>
                <Head level={3} title={A.type} hint={form.typing ? <WaitLine kind="type" /> : form.typeBy ? A.typeBy(form.typeBy) : undefined} />
                <Chips label={A.type} value={form.type} onPick={(type) => setForm({ ...form, type, typeBy: null, typing: false })} options={HERO_TYPES.map((t) => ({ value: t, label: TYPE_NAMES[t] }))} />
              </section>
              <section ref={whom}><Whom type={form.type} value={form.stage} onPick={(stage) => setForm({ ...form, stage })} /></section>
              <section>
                <Head level={3} title={A.sources} />
                <div className="pr-box">
                  {form.sources.map((s, i) => (
                    <div key={keyOf(s.source)} className="pr-box-row">
                      <Icon name={s.source.kind === 'folder' ? 'folder' : 'branch'} /><span className="pr-ellipsis">{place(s.source)}</span>
                      <small>{s.source.kind === 'folder' ? A.code : [A.github, size(s.source.sizeKb)].join(', ')}</small>
                      {i > 0 && <Button variant="ghost" size="sm" icon="x" label={A.remove} tipAlign="end" onClick={() => setForm({ ...form, sources: form.sources.filter((x) => x !== s) })} />}
                    </div>
                  ))}
                  {link === null
                    ? <div className="pr-box-row"><Button variant="ghost" size="sm" icon="plus" disabled={busy} onClick={() => void folder(true, more)}>{A.folder}</Button><Button variant="ghost" size="sm" icon="plus" disabled={busy} onClick={() => setLink('')}>{A.repo}</Button></div>
                    : <form className="pr-box-row" onSubmit={(e) => { e.preventDefault(); void run('repo', link, true, more); }}>
                        <TextInput autoFocus aria-label={A.linkLabel} placeholder="github.com/owner/name" value={link} onChange={(e) => setLink(e.target.value)} />
                        <Button type="submit" disabled={busy || !link.trim()}>{A.addLink}</Button><Button variant="ghost" icon="x" label={T.cancel} tipAlign="end" onClick={() => { cancelWait('repo'); setLink(null); }} />
                      </form>}
                  {look?.more && <div className="pr-box-row"><WaitLine kind={look.kind} /></div>}
                </div>
              </section>
              <section>
                <Head level={3} title={A.grows} hint={A.growsHint} />
                <ul className="pr-tags" style={hueOf(form.hue)}>{kit.stats.map((s) => <li key={s}>{STAT_NAMES[s]}</li>)}</ul>
              </section>
              <div className="pr-foot">
                <Button variant="primary" disabled={busy || !form.name.trim() || why !== null} onClick={() => void add(true)}>{A.addStudy}</Button><Button disabled={busy || !form.name.trim() || why !== null} onClick={() => void add(false)}>{A.addOnly}</Button>
                {why && <Button size="sm" variant="ghost" onClick={() => { whom.current?.scrollIntoView({ block: 'center' }); whom.current?.querySelector('button')?.focus(); }}>{why}</Button>}
                <small>{why ? null : (form.sources.some((s) => s.source.kind === 'repo') ? A.noteRepo : A.note)}</small>
              </div>
            </section>
            <aside className="pr-look" style={hueOf(form.hue)} aria-label={A.look}>
              <span className="pr-look-pic"><Land beast={form.beast} /><Figure look={sample(form.type, form.beast, form.hue)} /></span>
              <p><b>{ROLE_NAMES[form.type]}</b><small>{A.strength}</small></p>
              <div className="pr-hues" role="group" aria-label={A.color}>
                {HUES.map((h) => <button key={h} type="button" style={hueOf(h)} aria-label={T.hues[h]} aria-pressed={form.hue === h} data-tip={T.hues[h]} data-tip-side="top" onClick={() => setForm({ ...form, hue: h })} />)}
              </div>
              <Button size="sm" icon="refresh" tip={T.beasts[form.beast]} tipSide="top" onClick={() => setForm({ ...form, beast: BEASTS[(BEASTS.indexOf(form.beast) + 1) % BEASTS.length]! })}>{A.beast}</Button>
            </aside>
          </>
        )}
      </main>
    </>
  );
}

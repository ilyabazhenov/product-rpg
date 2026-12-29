import { useEffect, useRef, useState } from 'react';
import type { HeroView, Source } from '../../contract/state.ts';
import { TYPE_NAMES } from '../../core/names.ts';
import { HERO_TYPES } from '../../core/types.ts';
import { useApp, useAutosave, useHero } from '../app.ts';
import { day, jobOf, shortPath, size } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Check, Chips, Head, JobNote, problemText } from '../parts/common.tsx';
import { tilde } from '../format.ts';
import { Back } from '../parts/HeroFrame.tsx';
import { vendorOf } from '../parts/RunnerPicker.tsx';
import { cancelWait, WaitLine } from '../parts/Waits.tsx';
import { Repick } from '../parts/Picks.tsx';
import { Restage } from '../parts/Whom.tsx';
import { T } from '../texts.ts';

const U = T.tune;

function SourceRow({ hero, source, busy }: { hero: HeroView; source: Source; busy: boolean }) {
  const { ask, toast } = useApp();
  const [branch, setBranch] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const move = async (path: string): Promise<void> => { setMoving(true); await ask('moveFolder', hero.id, source.id, path); setMoving(false); };
  const view = hero.sourceViews.find((v) => v.id === source.id);
  const pick = async (then: (path: string) => Promise<unknown>): Promise<void> => { const p = await window.prpg.pickFolder(); if (p) await then(p); };
  const remove = async (): Promise<void> => {
    if (await ask('removeSource', hero.id, source.id)) toast({ text: U.removed(source.kind === 'folder' ? shortPath(source.path) : source.repo), tone: 'info', action: { label: T.undo, run: () => void ask('addSource', hero.id, source) } });
  };
  return (
    <div className="pr-source">
      <Icon name={source.kind === 'folder' ? 'folder' : 'branch'} />
      <div className="pr-source-main"><b>{source.kind === 'folder' ? shortPath(source.path) : source.repo}</b>
        <small>{source.kind === 'folder' ? tilde(source.path) : [`${U.branch}: ${source.branch ?? U.branchMain}`, U.size(size(source.sizeKb)), source.fetchedAt ? U.fetched(day(source.fetchedAt)) : null].filter(Boolean).join(', ')}</small>
        {view?.problem && <p className="pr-bad"><Icon name="alert" size={14} /> {problemText(view)}</p>}
        {branch !== null && source.kind === 'repo' && <form className="pr-row" onSubmit={(e) => { e.preventDefault(); void ask('setBranch', hero.id, source.id, branch).then((r) => { if (r) setBranch(null); }); }}><TextInput autoFocus aria-label={U.branch} placeholder={U.branchMain} value={branch} onChange={(e) => setBranch(e.target.value)} /><Button type="submit" size="sm" disabled={busy}>{T.save}</Button><Button size="sm" variant="ghost" onClick={() => setBranch(null)}>{T.cancel}</Button></form>}
        <div className="pr-row">
          {source.kind === 'folder' ? view?.problem === 'moved' && <Button size="sm" icon="folder" disabled={busy || moving} onClick={() => void pick(move)}>{U.move}</Button>
            : <>{view?.problem && <Button size="sm" icon="refresh" disabled={busy} onClick={() => void ask('reload', hero.id)}>{T.hero.load}</Button>}<Button size="sm" icon="download" disabled={busy} onClick={() => void pick((p) => ask('download', hero.id, source.id, p))}>{U.download}</Button>{branch === null && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setBranch(source.branch ?? '')}>{U.setBranch}</Button>}</>}
        </div>
        {moving && <WaitLine kind="folder" />}</div>
      {hero.sources.length > 1 && <Button variant="ghost" size="sm" icon="x" label={U.remove} tipAlign="end" disabled={busy} onClick={() => void remove()} />}
    </div>
  );
}

export function Tune({ id }: { id: string }) {
  const { state, go, ask, toast } = useApp();
  const hero = useHero(id)!;
  const [name, setName] = useState(hero.name);
  const [about, setAbout] = useState(hero.about);
  const [tests, setTests] = useState(hero.testCommand ?? '');
  const [link, setLink] = useState<string | null>(null);
  const job = jobOf(state.jobs, id);
  const gone = useRef(false);
  const patch = (p: Parameters<typeof window.prpg.call<'updateHero'>>[2]): Promise<unknown> | undefined => (gone.current ? undefined : ask('updateHero', id, p));
  const saveName = useAutosave(name.trim() ? name : hero.name, hero.name, (v) => patch({ name: v }));
  const saveAbout = useAutosave(about, hero.about, (v) => patch({ about: v }));
  const saveTests = useAutosave(tests, hero.testCommand ?? '', (v) => patch({ testCommand: v }));
  /** Что читаем перед тем, как подключить. */
  const [look, setLook] = useState<'folder' | 'repo' | null>(null);
  // Ушли с экрана — источник не должен появиться сам.
  useEffect(() => () => { cancelWait('folder'); cancelWait('repo'); }, []);
  const addFolder = async (): Promise<void> => {
    const p = await window.prpg.pickFolder();
    if (!p) return;
    setLook('folder');
    const c = await ask('inspectFolder', p);
    setLook(null);
    if (c) await ask('addSource', id, c.value.source);
  };
  const addRepo = async (): Promise<void> => {
    setLook('repo');
    const c = await ask('inspectRepo', link ?? '');
    setLook(null);
    if (c && await ask('addSource', id, c.value.source)) setLink(null);
  };
  const drop = async (): Promise<void> => {
    gone.current = true;
    if (!(await ask('removeHero', id))) { gone.current = false; return; }
    go({ at: 'armory' });
    toast({ text: U.dropped(hero.name), tone: 'info', action: { label: T.undo, run: () => void ask('restoreHero', id) } });
  };
  return (
    <main className="pr-form">
      <Back />
      <div><h2 className="pr-title">{U.title}</h2><p className="pr-muted">{U.saves}</p></div>
      {job && <JobNote job={job} />}
      <Field label={U.name}>{({ id: f }) => <TextInput id={f} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim()) saveName(); else setName(hero.name); }} />}</Field>
      <Field label={U.about}>{({ id: f }) => <TextInput id={f} maxLength={120} value={about} onChange={(e) => setAbout(e.target.value)} onBlur={saveAbout} />}</Field>
      {hero.canRetype && <section><Head level={3} title={U.type} hint={U.typeHint} /><Chips label={U.type} value={hero.type} onPick={(type) => { if (!job) void patch({ type }); }} options={HERO_TYPES.map((t) => ({ value: t, label: TYPE_NAMES[t] }))} /></section>}
      <Restage hero={hero} />
      <Repick hero={hero} />
      <section><Head level={3} title={U.sources} /><div className="pr-box">
        {hero.sources.map((s) => <SourceRow key={s.id} hero={hero} source={s} busy={job !== undefined || look !== null} />)}
        {link === null ? <div className="pr-box-row"><Button variant="ghost" size="sm" icon="plus" disabled={job !== undefined || look !== null} onClick={() => void addFolder()}>{U.addFolder}</Button><Button variant="ghost" size="sm" icon="plus" disabled={job !== undefined || look !== null} onClick={() => setLink('')}>{U.addRepo}</Button></div>
          : <form className="pr-box-row" onSubmit={(e) => { e.preventDefault(); if (!look) void addRepo(); }}><TextInput autoFocus aria-label={T.add.linkLabel} placeholder="github.com/owner/name" value={link} onChange={(e) => setLink(e.target.value)} /><Button type="submit" disabled={!link.trim() || look !== null || job !== undefined}>{T.add.addLink}</Button><Button variant="ghost" icon="x" label={T.cancel} tipAlign="end" onClick={() => { cancelWait('repo'); setLink(null); }} /></form>}
        {look && <div className="pr-box-row"><WaitLine kind={look} /></div>}
      </div></section>
      <section className="pr-stack">
          <Check checked={hero.mayTeach} onChange={(mayTeach) => void patch({ mayTeach })} hint={U.teachHint}>{U.teach}</Check>
          {hero.sources.some((s) => s.kind === 'folder') && <Check checked={hero.chats ?? false} onChange={(chats) => void patch({ chats })} hint={U.chatsHint}>{U.chats}</Check>}
          <p className="pr-muted">{U.readers}: {hero.readers.map((r) => vendorOf(state, r)).join(', ') || U.nobody}</p>
          <Field label={U.tests} hint={U.testsHint}>{({ id: f, describedBy }) => <TextInput id={f} aria-describedby={describedBy} className="is-mono" maxLength={500} value={tests} onChange={(e) => setTests(e.target.value)} onBlur={saveTests} />}</Field>
      </section>
      <div className="pr-danger"><Button variant="danger" icon="trash" onClick={() => void drop()}>{U.drop}</Button><small>{U.dropText}</small></div>
    </main>
  );
}

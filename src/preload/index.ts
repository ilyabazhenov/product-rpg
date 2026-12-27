import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Bridge } from '../contract/api.ts';
import type { AppState, UpdateView } from '../contract/state.ts';

/** Поля, которым есть что дописать перед закрытием программы. */
const leaving = new Set<() => Promise<void>>();
ipcRenderer.on('prpg:leaving', () => { void Promise.allSettled([...leaving].map((f) => f())).then(() => ipcRenderer.send('prpg:saved')); });

const bridge: Bridge = {
  async call(method, ...args) {
    const r = await ipcRenderer.invoke('prpg:call', method, args) as { ok: true; value: never } | { ok: false; error: string };
    if (!r.ok) throw new Error(r.error);
    return r.value;
  },
  onState(listener) {
    const f = (_e: IpcRendererEvent, s: AppState): void => listener(s);
    ipcRenderer.on('prpg:state', f);
    return () => { ipcRenderer.removeListener('prpg:state', f); };
  },
  pickFolder: () => ipcRenderer.invoke('prpg:pickFolder') as Promise<string | null>,
  openChat: (url) => ipcRenderer.invoke('prpg:openChat', url) as Promise<boolean>,
  openWeb: (url) => ipcRenderer.invoke('prpg:openWeb', url) as Promise<void>,
  reveal: (path) => ipcRenderer.invoke('prpg:reveal', path) as Promise<void>,
  copy: (text) => ipcRenderer.invoke('prpg:copy', text) as Promise<void>,
  journal: () => ipcRenderer.invoke('prpg:journal') as Promise<void>,
  licenses: () => ipcRenderer.invoke('prpg:licenses') as Promise<boolean>,
  agent: () => ipcRenderer.invoke('prpg:agent') as Promise<{ command: string; args: string[] } | null>,
  restart: () => ipcRenderer.invoke('prpg:restart') as Promise<void>,
  language: (choice) => ipcRenderer.invoke('prpg:language', choice) as Promise<string | null>,
  update: () => ipcRenderer.invoke('prpg:update') as Promise<UpdateView>,
  checkUpdate: () => ipcRenderer.invoke('prpg:checkUpdate') as Promise<void>,
  downloadUpdate: () => ipcRenderer.invoke('prpg:downloadUpdate') as Promise<void>,
  cancelUpdate: () => ipcRenderer.invoke('prpg:cancelUpdate') as Promise<void>,
  installUpdate: () => ipcRenderer.invoke('prpg:installUpdate') as Promise<void>,
  onUpdate(listener) {
    const f = (_e: IpcRendererEvent, v: UpdateView): void => listener(v);
    ipcRenderer.on('prpg:update', f);
    return () => { ipcRenderer.removeListener('prpg:update', f); };
  },
  onShowUpdate(listener) {
    const f = (): void => listener();
    ipcRenderer.on('prpg:showUpdate', f);
    return () => { ipcRenderer.removeListener('prpg:showUpdate', f); };
  },
  onLeave(listener) {
    leaving.add(listener);
    return () => { leaving.delete(listener); };
  },
  onMenu(listener) {
    const f = (_e: IpcRendererEvent, to: unknown): void => { if (to === 'settings' || to === 'add' || to === 'armory') listener(to); };
    ipcRenderer.on('prpg:menu', f);
    return () => { ipcRenderer.removeListener('prpg:menu', f); };
  },
};
contextBridge.exposeInMainWorld('prpg', bridge);

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Bridge } from '../contract/api.ts';
import type { AppState } from '../contract/state.ts';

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
  restart: () => ipcRenderer.invoke('prpg:restart') as Promise<void>,
};
contextBridge.exposeInMainWorld('prpg', bridge);

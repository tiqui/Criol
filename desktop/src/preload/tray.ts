import { contextBridge, ipcRenderer } from 'electron';

import type { TrayMenuApi } from './api.d';

const api: TrayMenuApi = {
    close: () => ipcRenderer.send('tray-menu:close'),
    onOpen: (callback) => void ipcRenderer.on('tray-menu:open', () => callback()),
    onState: (callback) => void ipcRenderer.on('tray-menu:state', (_event, state: Parameters<typeof callback>[0]) => callback(state)),
    run: (command) => ipcRenderer.send('tray-menu:run', command),
};

contextBridge.exposeInMainWorld('criolTray', api);

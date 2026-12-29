import { contextBridge, ipcRenderer } from 'electron';

import type { CriolDesktopApi } from './api.d';

const api: CriolDesktopApi = {
    answerClose: (action) => ipcRenderer.send('window:close-answer', action),
    appInfo: () => ipcRenderer.invoke('app:info'),
    indexLyricsFolders: (folders) => ipcRenderer.invoke('lyrics:indexFolders', folders),
    installInfo: () => ipcRenderer.invoke('update:info'),
    installUpdate: (url) => ipcRenderer.invoke('update:install', url),
    loadLocal: (sourceId, root) => ipcRenderer.invoke('local:load', sourceId, root),
    localEmbeddedLyrics: (sourceId, songId) => ipcRenderer.invoke('local:embeddedLyrics', sourceId, songId),
    onCloseRequest: (callback) => {
        const listener = () => callback();
        ipcRenderer.on('window:close-request', listener);
        return () => ipcRenderer.removeListener('window:close-request', listener);
    },
    onLocalProgress: (callback) => {
        const listener = (_event: unknown, sourceId: string, progress: Parameters<typeof callback>[1]) =>
            callback(sourceId, progress);
        ipcRenderer.on('local:progress', listener);
        return () => ipcRenderer.removeListener('local:progress', listener);
    },
    onMaximized: (callback) => {
        const listener = (_event: unknown, value: boolean) => callback(value);
        ipcRenderer.on('window:maximized', listener);
        return () => ipcRenderer.removeListener('window:maximized', listener);
    },
    onPlayerCommand: (callback) => {
        const listener = (_event: unknown, command: Parameters<typeof callback>[0]) => callback(command);
        ipcRenderer.on('player:command', listener);
        return () => ipcRenderer.removeListener('player:command', listener);
    },
    onUpdateProgress: (callback) => {
        const listener = (_event: unknown, received: number, total: number) => callback(received, total);
        ipcRenderer.on('update:progress', listener);
        return () => ipcRenderer.removeListener('update:progress', listener);
    },
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
    getPerformance: () => ipcRenderer.invoke('performance:get'),
    setPerformance: async (patch) => {
        const next = await ipcRenderer.invoke('performance:set', patch);
        ipcRenderer.send('performance:changed');
        return next;
    },
    relaunch: () => ipcRenderer.invoke('app:relaunch'),
    onWillUnload: (callback) => {
        const listener = async () => {
            let ok = false;
            try {
                ok = await callback();
            } finally {
                ipcRenderer.send('window:unload-answer', ok);
            }
        };
        ipcRenderer.on('window:will-unload', listener);
        return () => ipcRenderer.removeListener('window:will-unload', listener);
    },
    pickFolder: (title) => ipcRenderer.invoke('dialog:pickFolder', title),
    platform: process.platform,
    readLyricsFile: (path) => ipcRenderer.invoke('lyrics:readFile', path),
    removeLocal: (sourceId) => ipcRenderer.invoke('local:remove', sourceId),
    scanLocal: (sourceId, root) => ipcRenderer.invoke('local:scan', sourceId, root),
    setCloseAction: (action) => ipcRenderer.send('window:close-action', action),
    setTitleBarColors: (color, symbolColor) => ipcRenderer.invoke('window:setTitleBarColors', color, symbolColor),
    updateTray: (state) => ipcRenderer.send('tray:update', state),
};

contextBridge.exposeInMainWorld('criolDesktop', api);

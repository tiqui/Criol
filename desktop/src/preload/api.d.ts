import type { CloseAction, PerformancePrefs, PerformanceState, PlayerCommand, TrayCommand, TrayState } from '../shared/desktop';
import type { LyricsIndexEntry } from '../shared/lyrics/folder-match';
import type { InstallInfo } from '../shared/updates';
import type { LocalScanResult, ScanProgress } from '../shared/types';

/** API do app desktop exposta para a interface (window.criolDesktop). Ausente na versão web. */
export interface CriolDesktopApi {
    platform: string;
    appInfo: () => Promise<{ platform: string; version: string }>;
    pickFolder: (title?: string) => Promise<null | string>;
    /** roots: pasta principal primeiro, depois as extras. */
    loadLocal: (sourceId: string, roots: string[]) => Promise<LocalScanResult | null>;
    scanLocal: (sourceId: string, roots: string[]) => Promise<LocalScanResult>;
    removeLocal: (sourceId: string) => Promise<void>;
    onLocalProgress: (callback: (sourceId: string, progress: ScanProgress) => void) => () => void;
    localEmbeddedLyrics: (sourceId: string, songId: string) => Promise<null | string>;
    indexLyricsFolders: (folders: string[]) => Promise<LyricsIndexEntry[]>;
    readLyricsFile: (path: string) => Promise<null | string>;
    setTitleBarColors: (color: string, symbolColor: string) => Promise<void>;
    onMaximized: (callback: (maximized: boolean) => void) => () => void;
    openExternal: (url: string) => Promise<void>;
    /** Diz ao app o que o X da janela faz. */
    setCloseAction: (action: CloseAction) => void;
    /** O X foi clicado e a escolha é "perguntar". */
    onCloseRequest: (callback: () => void) => () => void;
    answerClose: (action: 'background' | 'quit') => void;
    updateTray: (state: TrayState) => void;
    /** Comandos do menu da bandeja. */
    onPlayerCommand: (callback: (command: PlayerCommand) => void) => () => void;
    /** Como o app foi instalado (para escolher o arquivo da atualização). */
    installInfo: () => Promise<InstallInfo>;
    /** Baixa o instalador da release e abre (no Windows, o Criol fecha para ele rodar). */
    installUpdate: (url: string) => Promise<void>;
    onUpdateProgress: (callback: (received: number, total: number) => void) => () => void;
    /** Opções de memória (só Windows). */
    getPerformance: () => Promise<PerformanceState>;
    setPerformance: (patch: Partial<PerformancePrefs>) => Promise<PerformancePrefs>;
    /** Fecha e abre o Criol de novo (a economia de memória só muda assim). */
    relaunch: () => Promise<void>;
    /** O app quer liberar a janela (escondida e pausada na bandeja): true se pode, depois de salvar a fila. */
    onWillUnload: (callback: () => boolean | Promise<boolean>) => () => void;
}

/** API do menu da bandeja (window.criolTray), só na janelinha dele. */
export interface TrayMenuApi {
    onState: (callback: (state: TrayState) => void) => void;
    /** O menu acabou de aparecer. */
    onOpen: (callback: () => void) => void;
    run: (command: TrayCommand) => void;
    close: () => void;
}

declare global {
    interface Window {
        criolDesktop?: CriolDesktopApi;
        criolTray?: TrayMenuApi;
    }
    const __CRIOL_WEB__: boolean;
    /** Versão do app (do package.json), definida no build. */
    const __CRIOL_VERSION__: string;
}

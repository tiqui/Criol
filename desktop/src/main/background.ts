import { app, type BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, Tray } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CloseAction, PlayerCommand, TrayCommand, TrayState } from '../shared/desktop';
import macIcon from './icons/tray-mac.png?asset';
import trayIcon from './icons/tray.png?asset';
import { performanceSupported, readPerformancePrefs, relaunchArgs } from './performance';
import { closeTrayMenu, openTrayMenu, registerTrayMenu, setTrayMenuState } from './tray-menu';

/**
 * Segundo plano: o X da janela pergunta, esconde ou fecha, conforme a escolha da pessoa, e o ícone
 * da bandeja controla a música com a janela escondida.
 *
 * A escolha e os textos moram na interface, que avisa o processo principal. Enquanto ela não
 * avisou (ou se travou), o X fecha o app: ele nunca pode ficar preso numa janela que não responde.
 */
let getWindow: () => BrowserWindow | null = () => null;
let closeAction: CloseAction = 'quit';
let quitting = false;
let tray: null | Tray = null;

/** No macOS e no Linux o menu é o do sistema, que não anima texto: o nome comprido é cortado. */
const NATIVE_SONG_LENGTH = 34;
const ownMenu = process.platform === 'win32';

// ---------------------------------------------------------------------------
// Memória liberada na bandeja (Windows): pausado e escondido por um tempo, o app se reabre só com
// o ícone, sem janela. Fechar só a janela não bastava: o processo de vídeo do Chromium segura uns
// 150 MB enquanto o app estiver aberto. Abrir, tocar ou as teclas de mídia criam a janela de novo,
// que volta na mesma música (a fila é salva antes).
// ---------------------------------------------------------------------------

const UNLOAD_AFTER_MS = 5 * 60_000;
let unloaded = false;
let unloadTimer: NodeJS.Timeout | undefined;
let playing = false;
let recreateWindow: (options: { show: boolean }) => Promise<void> = async () => undefined;
/** Comando da bandeja (ou tecla de mídia) que espera a janela nova ficar pronta. */
let pendingCommand: null | PlayerCommand = null;
let pendingTimer: NodeJS.Timeout | undefined;
/** O que a bandeja mostrava (guardado para o app reaberto só com o ícone). */
let lastTrayState: null | TrayState = null;
const trayStateFile = () => join(app.getPath('userData'), 'tray-state.json');
const MEDIA_KEYS: [string, PlayerCommand][] = [
    ['MediaPlayPause', 'toggle'],
    ['MediaNextTrack', 'next'],
    ['MediaPreviousTrack', 'previous'],
];

/** O app está sem janela, só com o ícone da bandeja. */
export const isUnloaded = () => unloaded;

function scheduleUnload() {
    clearTimeout(unloadTimer);
    const window = getWindow();
    if (!performanceSupported || unloaded || !window || window.isVisible() || playing) return;
    if (!readPerformancePrefs().unloadInTray) return;
    unloadTimer = setTimeout(() => void unload(), UNLOAD_AFTER_MS);
}

/** Pergunta à interface se pode fechar (ela salva a fila) e reabre o app só com o ícone. */
async function unload() {
    const window = getWindow();
    if (!window || window.isVisible() || playing) return;
    const answer = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
            ipcMain.removeListener('window:unload-answer', listener);
            resolve(false);
        }, 3000);
        const listener = (_event: unknown, ok: boolean) => {
            clearTimeout(timer);
            ipcMain.removeListener('window:unload-answer', listener);
            resolve(ok);
        };
        ipcMain.on('window:unload-answer', listener);
        window.webContents.send('window:will-unload');
    });
    // Um instante para a fila salva chegar ao disco.
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (!answer || window.isDestroyed() || window.isVisible() || playing) return;
    try {
        writeFileSync(trayStateFile(), JSON.stringify({ ...lastTrayState, playing: false }));
    } catch {
        /* sem o arquivo, a bandeja abre sem o nome da música */
    }
    app.relaunch({ args: relaunchArgs(true) });
    app.quit();
}

/** App aberto só com o ícone (reaberto por unload): sem janela até alguém pedir. */
export function startInTray() {
    unloaded = true;
    try {
        updateTray(JSON.parse(readFileSync(trayStateFile(), 'utf8')) as TrayState);
    } catch {
        updateTray({
            colors: { border: '#2a2a2a', fg: '#e1e1e1', hover: '#262626', muted: '#9a9a9a', surface: '#161616' },
            labels: { next: 'Próxima', nothing: 'Nada tocando', open: 'Abrir o Criol', pause: 'Pausar', play: 'Tocar', previous: 'Anterior', quit: 'Sair' },
            playing: false,
            song: '',
        });
    }
    for (const [key, command] of MEDIA_KEYS) {
        try {
            globalShortcut.register(key, () => run(command));
        } catch {
            /* outra app já usa a tecla */
        }
    }
}

/** Cria a janela de novo (aberta, ou escondida para obedecer a um comando da bandeja). */
async function restore(show: boolean, command: null | PlayerCommand = null) {
    if (command) pendingCommand = command;
    if (!unloaded) return;
    unloaded = false;
    for (const [key] of MEDIA_KEYS) globalShortcut.unregister(key);
    await recreateWindow({ show });
    if (pendingCommand) {
        // Se a fila não voltar (fonte fora do ar), o comando não fica esperando para sempre.
        clearTimeout(pendingTimer);
        pendingTimer = setTimeout(flushCommand, 15_000);
    }
}

function flushCommand() {
    clearTimeout(pendingTimer);
    const command = pendingCommand;
    pendingCommand = null;
    if (command) getWindow()?.webContents.send('player:command', command);
}

export function showWindow() {
    if (unloaded) {
        void restore(true);
        return;
    }
    clearTimeout(unloadTimer);
    const window = getWindow();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
}

function hideWindow() {
    const window = getWindow();
    if (!window) return;
    // No macOS, esconder uma janela em tela cheia deixa a tela preta.
    if (process.platform === 'darwin' && window.isFullScreen()) {
        window.once('leave-full-screen', () => window.hide());
        window.setFullScreen(false);
    } else {
        window.hide();
    }
    scheduleUnload();
}

function trayImage() {
    const source = nativeImage.createFromPath(process.platform === 'darwin' ? macIcon : trayIcon);
    const base = process.platform === 'linux' ? 24 : 16;
    const image = nativeImage.createEmpty();
    // Uma versão para cada escala da tela, para não sair borrado.
    for (const scaleFactor of [1, 1.25, 1.5, 2, 3]) {
        const size = Math.round(base * scaleFactor);
        image.addRepresentation({ buffer: source.resize({ height: size, quality: 'best', width: size }).toPNG(), height: size, scaleFactor, width: size });
    }
    if (process.platform === 'darwin') image.setTemplateImage(true);
    return image;
}

function run(command: TrayCommand) {
    if (command === 'open') showWindow();
    else if (command === 'quit') app.quit();
    else if (unloaded) void restore(false, command);
    else getWindow()?.webContents.send('player:command', command);
}

function updateTray(state: TrayState) {
    const { labels, song } = state;
    playing = state.playing;
    lastTrayState = state;
    scheduleUnload();
    // Janela recriada para um comando: a fila voltou, pode tocar.
    if (pendingCommand && song) flushCommand();
    if (!tray) {
        const created = new Tray(trayImage());
        tray = created;
        // No macOS o clique já abre o menu.
        if (process.platform !== 'darwin') created.on('click', showWindow);
        if (ownMenu) created.on('right-click', () => openTrayMenu(created, !app.isPackaged));
    }
    tray.setToolTip(song ? `Criol\n${song}`.slice(0, 120) : 'Criol');
    if (ownMenu) {
        setTrayMenuState(state);
        return;
    }
    const send = (command: TrayCommand) => () => run(command);
    const enabled = Boolean(song);
    const shown = song.length > NATIVE_SONG_LENGTH ? `${song.slice(0, NATIVE_SONG_LENGTH - 1).trimEnd()}…` : song;
    tray.setContextMenu(
        Menu.buildFromTemplate([
            // O & sozinho viraria atalho de teclado do menu.
            { enabled: false, label: (shown || labels.nothing).replace(/&/g, '&&') },
            { type: 'separator' },
            { click: send('toggle'), enabled, label: state.playing ? labels.pause : labels.play },
            { click: send('next'), enabled, label: labels.next },
            { click: send('previous'), enabled, label: labels.previous },
            { type: 'separator' },
            { click: send('open'), label: labels.open },
            { click: send('quit'), label: labels.quit },
        ]),
    );
}

/** Liga o comportamento do X numa janela nova. */
export function watchClose(window: BrowserWindow) {
    closeAction = 'quit';
    let hung = false;
    window.on('unresponsive', () => {
        hung = true;
    });
    window.on('responsive', () => {
        hung = false;
    });
    window.webContents.on('render-process-gone', () => {
        if (quitting) return;
        // Sem interface não há música: não deixa uma janela morta escondida.
        closeAction = 'quit';
        showWindow();
    });
    // O menu da bandeja é uma janela: aberto, seguraria o app depois de a principal fechar.
    window.on('closed', closeTrayMenu);
    window.on('close', (event) => {
        if (quitting || hung || closeAction === 'quit') return;
        event.preventDefault();
        if (closeAction === 'background') {
            hideWindow();
            return;
        }
        // Fechada pela barra de tarefas, a janela pode estar minimizada: a pergunta precisa aparecer.
        showWindow();
        window.webContents.send('window:close-request');
    });
}

export function registerBackground(currentWindow: () => BrowserWindow | null, recreate: (options: { show: boolean }) => Promise<void>) {
    getWindow = currentWindow;
    recreateWindow = recreate;
    app.on('before-quit', () => {
        quitting = true;
    });
    ipcMain.on('window:close-action', (_event, action: CloseAction) => {
        closeAction = action;
        scheduleUnload();
    });
    ipcMain.on('performance:changed', () => scheduleUnload());
    ipcMain.on('window:close-answer', (_event, action: 'background' | 'quit') => {
        if (action === 'background') hideWindow();
        else app.quit();
    });
    registerTrayMenu(run);
    ipcMain.on('tray:update', (_event, state: TrayState) => updateTray(state));
}

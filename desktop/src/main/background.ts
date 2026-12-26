import { app, type BrowserWindow, ipcMain, Menu, nativeImage, Tray } from 'electron';

import type { CloseAction, TrayCommand, TrayState } from '../shared/desktop';
import macIcon from './icons/tray-mac.png?asset';
import trayIcon from './icons/tray.png?asset';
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

export function showWindow() {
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
    else getWindow()?.webContents.send('player:command', command);
}

function updateTray(state: TrayState) {
    const { labels, playing, song } = state;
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
            { click: send('toggle'), enabled, label: playing ? labels.pause : labels.play },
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

export function registerBackground(currentWindow: () => BrowserWindow | null) {
    getWindow = currentWindow;
    app.on('before-quit', () => {
        quitting = true;
    });
    ipcMain.on('window:close-action', (_event, action: CloseAction) => {
        closeAction = action;
    });
    ipcMain.on('window:close-answer', (_event, action: 'background' | 'quit') => {
        if (action === 'background') hideWindow();
        else app.quit();
    });
    registerTrayMenu(run);
    ipcMain.on('tray:update', (_event, state: TrayState) => updateTray(state));
}

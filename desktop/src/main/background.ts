import { app, type BrowserWindow, ipcMain, Menu, nativeImage, Tray } from 'electron';

import type { CloseAction, PlayerCommand, TrayState } from '../shared/desktop';
import macIcon from './icons/tray-mac.png?asset';
import trayIcon from './icons/tray.png?asset';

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

function updateTray({ labels, playing, song }: TrayState) {
    if (!tray) {
        tray = new Tray(trayImage());
        // No macOS o clique já abre o menu.
        if (process.platform !== 'darwin') tray.on('click', showWindow);
    }
    const send = (command: PlayerCommand) => () => getWindow()?.webContents.send('player:command', command);
    const enabled = Boolean(song);
    tray.setToolTip(song ? `Criol\n${song}`.slice(0, 120) : 'Criol');
    tray.setContextMenu(
        Menu.buildFromTemplate([
            // O & sozinho viraria atalho de teclado do menu.
            { enabled: false, label: (song || labels.nothing).replace(/&/g, '&&') },
            { type: 'separator' },
            { click: send('toggle'), enabled, label: playing ? labels.pause : labels.play },
            { click: send('next'), enabled, label: labels.next },
            { click: send('previous'), enabled, label: labels.previous },
            { type: 'separator' },
            { click: showWindow, label: labels.open },
            { click: () => app.quit(), label: labels.quit },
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
    ipcMain.on('tray:update', (_event, state: TrayState) => updateTray(state));
}

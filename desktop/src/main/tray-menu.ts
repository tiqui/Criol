import { BrowserWindow, ipcMain, screen, type Tray } from 'electron';
import { join } from 'node:path';

import type { TrayCommand, TrayState } from '../shared/desktop';

/**
 * Menu próprio do ícone da bandeja, no Windows. O menu do sistema estica conforme o nome da música
 * e não anima texto; este tem sempre a mesma largura, e o nome comprido passa em loop.
 *
 * O tamanho inclui a folga em volta do cartão, onde fica a sombra (renderer/tray-menu.css).
 */
const WIDTH = 284;
const HEIGHT = 260;
const SHADOW = 12;
const GAP = 6;

let menu: BrowserWindow | null = null;
let state: null | TrayState = null;

function createMenu(isDev: boolean) {
    const window = new BrowserWindow({
        alwaysOnTop: true,
        frame: false,
        fullscreenable: false,
        hasShadow: false,
        height: HEIGHT,
        maximizable: false,
        minimizable: false,
        movable: false,
        resizable: false,
        show: false,
        skipTaskbar: true,
        transparent: true,
        webPreferences: { contextIsolation: true, preload: join(__dirname, '../preload/tray.cjs'), sandbox: true },
        width: WIDTH,
    });
    // Acima da barra de tarefas e do painel de ícones escondidos.
    window.setAlwaysOnTop(true, 'pop-up-menu');
    window.on('blur', () => window.hide());
    window.on('closed', () => {
        menu = null;
    });
    if (isDev && process.env.ELECTRON_RENDERER_URL) void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/tray-menu.html`);
    else void window.loadFile(join(__dirname, '../renderer/tray-menu.html'));
    return window;
}

/** Encostado no ícone e centralizado nele, sempre dentro da tela. */
function place(window: BrowserWindow, tray: Tray) {
    const icon = tray.getBounds();
    const cursor = screen.getCursorScreenPoint();
    const anchor = icon.width ? icon : { ...cursor, height: 0, width: 0 };
    const area = screen.getDisplayNearestPoint(anchor).workArea;
    const above = anchor.y + anchor.height / 2 > area.y + area.height / 2;
    const x = anchor.x + anchor.width / 2 - WIDTH / 2;
    const y = above ? Math.min(anchor.y, area.y + area.height) - HEIGHT + SHADOW - GAP : Math.max(anchor.y + anchor.height, area.y) - SHADOW + GAP;
    window.setBounds({
        height: HEIGHT,
        width: WIDTH,
        x: Math.round(Math.max(area.x - SHADOW + GAP, Math.min(x, area.x + area.width - WIDTH + SHADOW - GAP))),
        y: Math.round(Math.max(area.y - SHADOW, Math.min(y, area.y + area.height - HEIGHT + SHADOW))),
    });
}

export function openTrayMenu(tray: Tray, isDev: boolean) {
    const reveal = (window: BrowserWindow) => {
        place(window, tray);
        window.webContents.send('tray-menu:state', state);
        window.show();
        window.focus();
        window.webContents.send('tray-menu:open');
    };
    if (menu) {
        reveal(menu);
        return;
    }
    // Criado no primeiro uso e guardado: nas próximas vezes abre na hora.
    const window = createMenu(isDev);
    menu = window;
    window.webContents.once('did-finish-load', () => reveal(window));
}

export function setTrayMenuState(next: TrayState) {
    state = next;
    menu?.webContents.send('tray-menu:state', next);
}

export const closeTrayMenu = () => menu?.destroy();

export function registerTrayMenu(run: (command: TrayCommand) => void) {
    ipcMain.on('tray-menu:run', (_event, command: TrayCommand) => {
        menu?.hide();
        run(command);
    });
    ipcMain.on('tray-menu:close', () => menu?.hide());
}

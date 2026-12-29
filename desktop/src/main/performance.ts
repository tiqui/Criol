import { app, ipcMain } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PerformancePrefs, PerformanceState } from '../shared/desktop';

/**
 * Opções de memória do app desktop (por enquanto só no Windows, onde foram medidas).
 *
 * Ficam num arquivo do processo principal, e não nas configurações da interface, porque a
 * aceleração de vídeo precisa ser decidida antes de o app abrir a janela.
 */

export const performanceSupported = process.platform === 'win32';

/** Argumento do app reaberto só com o ícone da bandeja (sem janela). */
export const TRAY_FLAG = '--criol-tray';

/** Argumentos para reabrir o app: os de agora, com ou sem o modo só bandeja. */
export const relaunchArgs = (trayOnly: boolean) => [...process.argv.slice(1).filter((arg) => arg !== TRAY_FLAG), ...(trayOnly ? [TRAY_FLAG] : [])];

const DEFAULTS: PerformancePrefs = { saveMemory: false, unloadInTray: true };

const file = () => join(app.getPath('userData'), 'performance.json');

export function readPerformancePrefs(): PerformancePrefs {
    try {
        return { ...DEFAULTS, ...(JSON.parse(readFileSync(file(), 'utf8')) as Partial<PerformancePrefs>) };
    } catch {
        return { ...DEFAULTS };
    }
}

/** Antes de o app ficar pronto: sem aceleração de vídeo, se a pessoa escolheu economizar memória. */
export function applyStartupPerformance() {
    if (performanceSupported && readPerformancePrefs().saveMemory) app.disableHardwareAcceleration();
}

export function registerPerformance() {
    ipcMain.handle('performance:get', (): PerformanceState => {
        const prefs = readPerformancePrefs();
        return { ...prefs, activeSaveMemory: !app.isHardwareAccelerationEnabled(), supported: performanceSupported };
    });
    ipcMain.handle('performance:set', (_event, patch: Partial<PerformancePrefs>) => {
        const next = { ...readPerformancePrefs(), ...patch };
        writeFileSync(file(), JSON.stringify(next));
        return next;
    });
    ipcMain.handle('app:relaunch', () => {
        app.relaunch({ args: relaunchArgs(false) });
        app.quit();
    });
}

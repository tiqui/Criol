/**
 * Atualizar o app desktop: baixa o instalador da release do GitHub e abre.
 *
 * - Windows (instalado pelo instalador): roda o instalador novo e fecha o Criol, para ele
 *   poder trocar os arquivos.
 * - macOS: abre o .dmg (a pessoa arrasta o app para Aplicativos, como na primeira vez).
 * - Linux e Windows pelo .zip: a interface abre a página da release.
 */
import { app, BrowserWindow, ipcMain, net, shell } from 'electron';
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, promises as fs } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { DOWNLOAD_PREFIX, type InstallInfo } from '../shared/updates';

const installInfo = (): InstallInfo => ({
    arch: process.arch,
    // O instalador deixa um desinstalador ao lado do executável; o .zip não.
    installer: process.platform === 'win32' && app.isPackaged && existsSync(join(dirname(process.execPath), 'Uninstall Criol.exe')),
    platform: process.platform,
});

let downloading = false;

async function download(url: string, onProgress: (received: number, total: number) => void): Promise<string> {
    const dir = join(app.getPath('temp'), 'criol-update');
    await fs.mkdir(dir, { recursive: true });
    const file = join(dir, basename(new URL(url).pathname));
    const response = await net.fetch(url);
    if (!response.ok || !response.body) throw new Error(`O GitHub respondeu ${response.status}`);
    const total = Number(response.headers.get('content-length')) || 0;
    const out = createWriteStream(`${file}.part`);
    let received = 0;
    let lastSent = 0;
    try {
        const reader = response.body.getReader();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += value.length;
            if (!out.write(value)) await new Promise<void>((resolve) => out.once('drain', () => resolve()));
            if (Date.now() - lastSent > 150) {
                lastSent = Date.now();
                onProgress(received, total);
            }
        }
        await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));
    } catch (error) {
        out.destroy();
        await fs.rm(`${file}.part`, { force: true });
        throw error;
    }
    if (total && received !== total) throw new Error('O download veio incompleto');
    await fs.rm(file, { force: true });
    await fs.rename(`${file}.part`, file);
    onProgress(received, total || received);
    return file;
}

export function registerUpdater() {
    ipcMain.handle('update:info', () => installInfo());
    ipcMain.handle('update:install', async (event, url: string) => {
        if (typeof url !== 'string' || !url.startsWith(DOWNLOAD_PREFIX)) throw new Error('Endereço de atualização inválido');
        if (downloading) throw new Error('A atualização já está sendo baixada');
        downloading = true;
        const sender = BrowserWindow.fromWebContents(event.sender)?.webContents;
        try {
            const file = await download(url, (received, total) => sender?.send('update:progress', received, total));
            if (process.platform === 'win32') {
                spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
                setTimeout(() => app.quit(), 800);
            } else {
                const error = await shell.openPath(file);
                if (error) throw new Error(error);
            }
        } finally {
            downloading = false;
        }
    });
}

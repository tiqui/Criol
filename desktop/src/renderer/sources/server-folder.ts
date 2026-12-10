import type { Song } from '@shared/types';

import { type MusicSource, type SourceConfig, SourceError, type SyncProgress } from './types';

/**
 * Pasta de músicas montada no servidor do Criol (versão web no Docker, CRIOL_MUSIC_DIR).
 *
 * O servidor lê os arquivos com o mesmo código do app desktop (tags, capas e letras vêm dos
 * próprios arquivos) e confere a pasta sozinho de tempos em tempos. Abrir o app só busca a lista;
 * "Escanear de novo" pede uma leitura na hora.
 */

interface MusicStatus {
    count: number;
    error: null | string;
    progress: null | { phase: string; done: number; total: number };
    scannedAt: number;
    scanning: boolean;
}

const POLL_MS = 700;

async function call<T>(path: string, method = 'GET'): Promise<T> {
    let response: Response;
    try {
        response = await fetch(`./api/music${path}`, { credentials: 'same-origin', headers: { 'X-Criol': '1' }, method });
    } catch {
        throw new SourceError('Não foi possível falar com o servidor do Criol.', 'network');
    }
    if (response.status === 401) throw new SourceError('Entre na sua conta de novo.', 'auth');
    if (response.status === 404) throw new SourceError('O servidor do Criol não tem uma pasta de músicas montada.', 'notFound');
    if (!response.ok) throw new SourceError(`O servidor do Criol respondeu ${response.status}.`, 'server');
    return (await response.json()) as T;
}

const list = () => call<MusicStatus & { songs: Song[] }>('');

export function createServerFolderSource(config: SourceConfig): MusicSource {
    return {
        capabilities: { scrobble: false, serverFavorites: false, serverPlaylists: false, serverRatings: false },
        config,

        async loadCached() {
            const result = await list().catch(() => null);
            return result && result.scannedAt ? { songs: result.songs } : null;
        },

        async sync(onProgress: (progress: SyncProgress) => void, options?: { force?: boolean }) {
            let status = options?.force ? await call<MusicStatus>('/scan', 'POST') : await call<MusicStatus>('/status');
            // Espera a leitura que estiver rodando (pedida agora, pelo servidor ou por outra pessoa).
            while (status.scanning) {
                const p = status.progress;
                onProgress({ done: p?.done || 0, label: p?.phase || 'files', total: p?.total || 0 });
                await new Promise((done) => setTimeout(done, POLL_MS));
                status = await call<MusicStatus>('/status');
            }
            if (status.error && !status.scannedAt) throw new SourceError(status.error, 'server');
            return { songs: (await list()).songs };
        },

        async streamUrl(song) {
            return `./api/music/stream/${encodeURIComponent(song.id)}`;
        },

        coverUrl(coverId) {
            return `./api/music/art/${encodeURIComponent(coverId)}`;
        },

        async lyrics(song) {
            if (!song.lyricsPath && !song.hasEmbeddedLyrics) return null;
            const result = await call<{ text: null | string }>(`/lyrics/${encodeURIComponent(song.id)}`).catch(() => null);
            return result?.text?.trim() ? result.text : null;
        },
    };
}

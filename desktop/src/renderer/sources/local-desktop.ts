import type { MusicSource, SourceConfig } from './types';

/** Pasta do computador no app desktop: o processo principal lê os arquivos. */
export function createDesktopLocalSource(config: SourceConfig): MusicSource {
    const api = window.criolDesktop!;
    const roots = [config.path || '', ...(config.extraPaths || [])].filter(Boolean);

    return {
        capabilities: { scrobble: false, serverFavorites: false, serverPlaylists: false, serverRatings: false },
        config,

        async loadCached() {
            const result = await api.loadLocal(config.id, roots);
            return result ? { songs: result.songs } : null;
        },

        async sync(onProgress) {
            const off = api.onLocalProgress((sourceId, progress) => {
                if (sourceId === config.id) onProgress({ done: progress.done, label: progress.phase, total: progress.total });
            });
            try {
                const result = await api.scanLocal(config.id, roots);
                return { songs: result.songs };
            } catch (error) {
                // O Electron põe "Error invoking remote method ..." antes da mensagem.
                const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error);
                throw new Error(message);
            } finally {
                off();
            }
        },

        async streamUrl(song) {
            return `criol-media://song/${encodeURIComponent(config.id)}/${encodeURIComponent(song.id)}`;
        },

        coverUrl(coverId) {
            return `criol-media://art/${encodeURIComponent(config.id)}/${encodeURIComponent(coverId)}`;
        },

        async lyrics(song) {
            if (song.lyricsPath) {
                const text = await api.readLyricsFile(song.lyricsPath);
                if (text?.trim()) return text;
            }
            if (song.hasEmbeddedLyrics) return api.localEmbeddedLyrics(config.id, song.id);
            return null;
        },

        async dispose() {
            await api.removeLocal(config.id);
        },
    };
}

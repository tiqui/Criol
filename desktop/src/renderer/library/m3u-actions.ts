import type { Song } from '@shared/types';

import { toast } from '@/components/toast';
import i18n from '@/i18n';
import type { Playlist } from '@/sources/types';

import { buildM3u, m3uFileName, matchM3u, parseM3u } from './m3u';
import { activeSourceConfig, createPlaylist, currentLibrary } from './store';

/**
 * Caminho gravado no M3U. Pasta no desktop: caminho absoluto (outros players abrem direto).
 * Nos outros casos, o caminho dentro da biblioteca (o Navidrome casa por ele ao importar).
 */
function locate(song: Song) {
    const config = activeSourceConfig();
    const rel = song.path || `${song.artist}/${song.album}/${song.title}.${song.format || 'mp3'}`;
    if (!config || config.type !== 'local' || !config.path || !window.criolDesktop) return rel;
    const sep = config.path.includes('\\') ? '\\' : '/';
    const join = (root: string, path: string) => `${root.replace(/[\\/]+$/, '')}${sep}${path.split('/').join(sep)}`;
    // Pastas extras aparecem como "<nome da pasta>/..." no caminho da música.
    const first = rel.split('/')[0];
    const extra = (config.extraPaths || []).find((p) => p.split(/[\\/]/).filter(Boolean).pop() === first);
    return extra ? join(extra, rel.slice(first.length + 1)) : join(config.path, rel);
}

export function exportPlaylistM3u(playlist: Playlist, songs: Song[]) {
    const blob = new Blob([buildM3u(playlist.name, songs, locate)], { type: 'audio/x-mpegurl' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = m3uFileName(playlist.name);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Importa um ou mais .m3u/.m3u8 como playlists novas. Devolve a última criada. */
export async function importM3uFiles(files: Iterable<File>) {
    let last: null | Playlist = null;
    const songs = currentLibrary().songs;
    for (const file of files) {
        const { entries, name } = parseM3u(await file.text());
        const title = name || file.name.replace(/\.m3u8?$/i, '');
        const { ids, missing } = matchM3u(entries, songs);
        if (!ids.length) {
            toast.error(i18n.t('playlist.importNone', { name: title }));
            continue;
        }
        const created = await createPlaylist(title, ids);
        if (!created) continue;
        last = created;
        const detail = missing.length
            ? i18n.t('playlist.importMissing', { count: missing.length, list: missing.slice(0, 3).map((m) => m.title || m.path.split(/[\\/]/).pop()).join(', ') })
            : undefined;
        toast.success(i18n.t('playlist.imported', { count: ids.length, name: title }), detail);
    }
    return last;
}

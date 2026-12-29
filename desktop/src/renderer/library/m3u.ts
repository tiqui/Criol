import { normalizeText } from '@shared/text';
import type { Song } from '@shared/types';

/**
 * Playlists em M3U (o formato que quase todo player lê): exportar com o caminho de cada música e
 * importar casando pelo caminho ou, se não der, por artista e título.
 */

/** Gera o .m3u8. `locate` dá o caminho a gravar (absoluto quando se sabe). */
export function buildM3u(name: string, songs: Song[], locate: (song: Song) => string) {
    const lines = ['#EXTM3U', `#PLAYLIST:${name}`];
    for (const song of songs) {
        const secs = song.durationMs ? Math.round(song.durationMs / 1000) : -1;
        lines.push(`#EXTINF:${secs},${song.artist} - ${song.title}`);
        lines.push(locate(song));
    }
    return `${lines.join('\n')}\n`;
}

export interface M3uEntry {
    path: string;
    artist?: string;
    title?: string;
}

/** Lê um .m3u/.m3u8: nome (se vier) e as entradas na ordem. */
export function parseM3u(text: string): { name: null | string; entries: M3uEntry[] } {
    let name: null | string = null;
    let info: null | { artist?: string; title?: string } = null;
    const entries: M3uEntry[] = [];
    for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith('#')) {
            if (/^#PLAYLIST:/i.test(line)) name = line.slice(10).trim() || null;
            else if (/^#EXTINF:/i.test(line)) {
                const comma = line.indexOf(',');
                const label = comma >= 0 ? line.slice(comma + 1).trim() : '';
                const dash = label.indexOf(' - ');
                info = dash > 0 ? { artist: label.slice(0, dash).trim(), title: label.slice(dash + 3).trim() } : label ? { title: label } : null;
            }
            continue;
        }
        entries.push({ path: line, ...(info || {}) });
        info = null;
    }
    return { entries, name };
}

const decode = (path: string) => {
    try {
        return decodeURIComponent(path.replace(/\+/g, '%2B'));
    } catch {
        return path; // "100% Hits.mp3": não é um caminho codificado
    }
};

const segments = (path: string) =>
    decode(path.replace(/^file:\/+/i, ''))
        .replace(/\\/g, '/')
        .toLowerCase()
        .split('/')
        .filter(Boolean);

const tail = (parts: string[], n: number) => parts.slice(-n).join('/');
const stem = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);
/** Nome de arquivo sem número de faixa no começo ("01 - ", "01. "). */
const bareTitle = (name: string) => normalizeText(stem(name).replace(/^\d{1,3}\s*[-._)]?\s*/, ''));

/** Casa as entradas com as músicas da biblioteca. Devolve os ids na ordem e o que não achou. */
export function matchM3u(entries: M3uEntry[], songs: Song[]) {
    // Caminho: as últimas 3, 2 e 1 partes (pasta do artista, do álbum e o arquivo).
    const byTail = [new Map<string, Song>(), new Map<string, Song>(), new Map<string, Song>()];
    const byArtistTitle = new Map<string, Song>();
    const byTitle = new Map<string, Song[]>();
    for (const song of songs) {
        if (song.path) {
            const parts = segments(song.path);
            for (let n = 3; n >= 1; n -= 1) if (parts.length >= n && !byTail[3 - n].has(tail(parts, n))) byTail[3 - n].set(tail(parts, n), song);
        }
        byArtistTitle.set(`${normalizeText(song.artist)}|${normalizeText(song.title)}`, song);
        const key = normalizeText(song.title);
        byTitle.set(key, [...(byTitle.get(key) || []), song]);
    }

    const ids: string[] = [];
    const missing: M3uEntry[] = [];
    for (const entry of entries) {
        const parts = segments(entry.path);
        let found: Song | undefined;
        for (let n = 3; n >= 2 && !found; n -= 1) if (parts.length >= n) found = byTail[3 - n].get(tail(parts, n));
        if (!found && entry.artist && entry.title) found = byArtistTitle.get(`${normalizeText(entry.artist)}|${normalizeText(entry.title)}`);
        if (!found && parts.length) found = byTail[2].get(tail(parts, 1));
        if (!found) {
            // Só o título (da linha #EXTINF ou do nome do arquivo), quando não há dúvida.
            const candidates = byTitle.get(entry.title ? normalizeText(entry.title) : bareTitle(parts[parts.length - 1] || ''));
            if (candidates?.length === 1) found = candidates[0];
        }
        if (found) ids.push(found.id);
        else missing.push(entry);
    }
    return { ids, missing };
}

/** Nome de arquivo seguro para a playlist. */
export const m3uFileName = (name: string) => `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'playlist'}.m3u8`;

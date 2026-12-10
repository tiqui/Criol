import { normalizeText } from '@shared/text';
import type { Song } from '@shared/types';

import type { ListenEntry } from '@/insights/listening-db';
import type { Library } from '@/library/library';

/**
 * Peças de semelhança usadas pelo rádio da música e pelo Auto DJ.
 * O Android tem as mesmas em android/.../playback/Similarity.kt.
 */

const SESSION_WINDOW_MS = 45 * 60 * 1000;
const VERSION_NOISE = /\s*[([][^)\]]*[)\]]\s*|\s+-\s+.*$/g;

/** Sorteio ponderado sem reposição (Efraimidis–Spirakis). */
export const weightedOrder = <T,>(items: [T, number][], random = Math.random) =>
    items
        .map(([item, w]) => [item, Math.log(Math.max(random(), 1e-12)) / w] as const)
        .sort((a, b) => b[1] - a[1])
        .map(([item]) => item);

export const mainArtist = (s: Song) => normalizeText(s.artists[0] || s.artist);

/** Nomes que não são de um artista: não ligam uma música a outra. */
const PLACEHOLDERS = new Set(['', 'artista desconhecido', 'desconhecido', 'unknown', 'unknown artist', 'v/a', 'va', 'various', 'various artists', 'varios', 'varios artistas']);
export const isPlaceholder = (artistKey: string) => PLACEHOLDERS.has(artistKey);

export const namesOf = (s: Song) => [...s.artists, s.albumArtist].map(normalizeText).filter((n) => !isPlaceholder(n));
export const yearGap = (a: Song, b: Song) => (a.year > 0 && b.year > 0 ? Math.abs(a.year - b.year) : 99);

/** "Música (Ao Vivo)" e "Música - Remaster 2011" contam como a mesma música. */
export const titleKey = (s: Song) => {
    const base = normalizeText(s.title.replace(VERSION_NOISE, ' ')) || normalizeText(s.title);
    return `${mainArtist(s)}|${base}`;
};

/**
 * Ligações com as músicas `seedIds` e os artistas `seedArtists`, em pontos (sem normalizar):
 * - `artists`: quem divide faixas com eles e quem você ouve na mesma sessão;
 * - `songs`: músicas tocadas perto (±45 min) deles.
 * `history` precisa estar em ordem de horário.
 */
export function relations(library: Library, history: ListenEntry[], seedIds: Set<string>, seedArtists: Set<string>) {
    const artists = new Map<string, number>();
    for (const s of library.songs) {
        const names = new Set(namesOf(s));
        if (![...names].some((n) => seedArtists.has(n))) continue;
        for (const n of names) if (!seedArtists.has(n)) artists.set(n, (artists.get(n) || 0) + 1);
    }
    const songs = new Map<string, number>();
    const windowOf = (from: number, to: number) => {
        let lo = 0;
        let hi = history.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (history[mid].playedAt < from) lo = mid + 1;
            else hi = mid;
        }
        const out: ListenEntry[] = [];
        for (let i = lo; i < history.length && history[i].playedAt <= to; i += 1) out.push(history[i]);
        return out;
    };
    for (const anchor of history) {
        const strong = seedIds.has(anchor.songId);
        if (!strong && !anchor.artists.some((a) => seedArtists.has(normalizeText(a.name)))) continue;
        const w = strong ? 1 : 0.4;
        for (const e of windowOf(anchor.playedAt - SESSION_WINDOW_MS, anchor.playedAt + SESSION_WINDOW_MS)) {
            if (e.songId === anchor.songId) continue;
            songs.set(e.songId, (songs.get(e.songId) || 0) + w);
            for (const a of e.artists) {
                const k = normalizeText(a.name);
                if (!seedArtists.has(k) && !isPlaceholder(k)) artists.set(k, (artists.get(k) || 0) + 0.5 * w);
            }
        }
    }
    return { artists, songs };
}

/** Gêneros aparentados: "Rap", "Trap" e "Hip-Hop" são da mesma família. Palavras inteiras. */
const GENRE_FAMILIES = [
    ['hip hop', 'hiphop', 'rap', 'trap', 'drill', 'phonk', 'grime', 'boom bap', 'plugg', 'rage'],
    ['rock', 'grunge', 'punk', 'emo', 'shoegaze'],
    ['metal', 'thrash', 'metalcore', 'deathcore', 'grindcore', 'hardcore'],
    ['samba', 'pagode', 'choro', 'partido alto'],
    ['mpb', 'bossa', 'bossa nova', 'tropicalia'],
    ['soul', 'r b', 'rnb', 'motown', 'neo soul'],
    ['jazz', 'bebop', 'swing', 'big band'],
    ['electronic', 'electronica', 'eletronica', 'eletronic', 'house', 'techno', 'trance', 'edm', 'dubstep', 'drum and bass', 'dnb', 'dance', 'electro'],
    ['pop', 'k pop', 'kpop', 'synthpop', 'electropop'],
    ['sertanejo', 'sertaneja', 'modao'],
    ['forro', 'piseiro', 'baiao', 'xote'],
    ['funk carioca', 'baile funk', 'brazilian funk', 'funk brasileiro', 'funk ostentacao', 'mandelao'],
    ['reggae', 'ska', 'dub', 'dancehall'],
    ['reggaeton', 'salsa', 'bachata', 'latin', 'cumbia'],
    ['gospel', 'worship', 'louvor', 'christian'],
    ['folk', 'singer songwriter', 'americana', 'country'],
    ['classical', 'classica', 'erudita', 'opera', 'baroque', 'orchestral'],
    ['ambient', 'lofi', 'lo fi', 'chillout', 'chillhop', 'downtempo'],
];
const KIN = 0.6;

const familyCache = new Map<string, number[]>();
const familiesOf = (genreKey: string) => {
    let families = familyCache.get(genreKey);
    if (!families) {
        const text = ` ${genreKey.split(/[^a-z0-9]+/).filter(Boolean).join(' ')} `;
        families = GENRE_FAMILIES.flatMap((words, i) => (words.some((w) => text.includes(` ${w} `)) ? [i] : []));
        familyCache.set(genreKey, families);
    }
    return families;
};

/** 1 para o mesmo gênero, 0,6 para gêneros da mesma família, 0 para o resto. */
export function genreKinship(a: string, b: string) {
    const ka = normalizeText(a);
    const kb = normalizeText(b);
    if (ka === kb) return 1;
    const fb = familiesOf(kb);
    return familiesOf(ka).some((f) => fb.includes(f)) ? KIN : 0;
}

/**
 * Gêneros de cada música. Sem gênero no arquivo, usa os mais comuns do artista na biblioteca e,
 * se nenhuma música dele tiver, no histórico.
 */
export function genreLookup(library: Library, history: ListenEntry[]) {
    const tally = (add: (count: (artist: string, genres: string[]) => void) => void) => {
        const counts = new Map<string, Map<string, number>>();
        add((artist, genres) => {
            if (isPlaceholder(artist) || !genres.length) return;
            const map = counts.get(artist) || new Map<string, number>();
            for (const g of genres) map.set(g, (map.get(g) || 0) + 1);
            counts.set(artist, map);
        });
        return new Map([...counts].map(([artist, map]) => [artist, [...map].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g)]));
    };
    const fromLibrary = tally((count) => library.songs.forEach((s) => count(mainArtist(s), s.genres)));
    const fromHistory = tally((count) => history.forEach((e) => count(normalizeText(e.artists[0]?.name || e.artist), e.genres)));
    return (s: Song) => (s.genres.length ? s.genres : fromLibrary.get(mainArtist(s)) || fromHistory.get(mainArtist(s)) || []);
}

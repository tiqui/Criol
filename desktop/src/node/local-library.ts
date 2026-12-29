import { promises as fs } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { parseFile } from 'music-metadata';

import { tagsFromPath } from '@shared/path-tags';
import { replayGainFromTags } from '@shared/replay-gain';
import { normalizeText, parseYear, splitArtists, splitGenres, stableId } from '@shared/text';
import type { LocalScanResult, ScanProgress, Song } from '@shared/types';

/**
 * Biblioteca de uma pasta de músicas: lê as tags dos arquivos, guarda um índice em disco (para os
 * próximos escaneamentos só lerem o que mudou) e as capas dos álbuns.
 *
 * Usada pelo app desktop (Electron) e pelo servidor da versão web (Docker). Cada um diz onde
 * guardar os dados e como gravar as capas (o desktop reduz a imagem; o servidor guarda como veio).
 */

export const AUDIO_EXTENSIONS = new Set([
    'aac', 'aif', 'aiff', 'flac', 'm4a', 'mp3', 'mp4', 'oga', 'ogg', 'opus', 'wav', 'weba', 'webm',
]);
const COVER_NAMES = ['cover', 'folder', 'front', 'album', 'albumart', 'artwork', 'capa'];
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
const INDEX_VERSION = 3;

interface IndexedFile {
    mtimeMs: number;
    size: number;
    song: Song;
}

interface LibraryIndex {
    version: number;
    /** Índices antigos: uma pasta só. */
    root?: string;
    /** Pastas da fonte; a primeira é a principal. */
    roots: string[];
    files: Record<string, IndexedFile>;
    art: string[];
    scannedAt: number;
}

interface FoundFile {
    abs: string;
    /** Caminho dentro da pasta em que o arquivo está. */
    rel: string;
    /** Chave no índice (e base do id): `rel` na pasta principal, com o prefixo da pasta nas outras. */
    key: string;
    /** Caminho mostrado em "Pastas": nas pastas extras começa pelo nome da pasta. */
    display: string;
    mtimeMs: number;
    size: number;
    birthtimeMs: number;
}

export interface LocalLibraryHost {
    /** Pasta onde ficam o índice e as capas de cada fonte. */
    dataDir: string;
    /** Grava a capa em `target`; false se a imagem não presta. */
    saveArt: (target: string, data: Uint8Array) => Promise<boolean>;
}

export const extOf = (name: string) => {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};
const stem = (name: string) => {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
};

/**
 * Prefixo das músicas de uma pasta extra no índice. A pasta principal não tem prefixo, então os
 * ids continuam os mesmos de quando a fonte tinha uma pasta só (e quando a pasta muda de lugar).
 */
export const rootPrefix = (position: number, root: string) => (position === 0 ? '' : `@${stableId(`root:${resolve(root)}`).slice(0, 8)}/`);

/** Lista de pastas sem vazias e sem pasta dentro de outra (as músicas apareceriam duas vezes). */
export function normalizeRoots(roots: string | string[]): string[] {
    const out: string[] = [];
    for (const root of Array.isArray(roots) ? roots : [roots]) {
        if (!root || out.some((kept) => isInside(kept, root) || isInside(root, kept))) continue;
        out.push(root);
    }
    return out;
}

/** A pasta (ou o disco de rede) não respondeu: o escaneamento para e o índice anterior fica. */
export class FolderUnavailableError extends Error {
    constructor(
        readonly root: string,
        cause: unknown,
    ) {
        super(`Pasta indisponível: ${root}`, { cause });
    }
}

const skippable = (error: unknown) => ['EACCES', 'ENOENT', 'ENOTDIR', 'EPERM'].includes((error as NodeJS.ErrnoException)?.code || '');

/** Caminho absoluto de uma chave do índice. */
function resolver(roots: string[]) {
    const extra = roots.slice(1).map((root, i) => [rootPrefix(i + 1, root), root] as const);
    return (key: string) => {
        for (const [prefix, root] of extra) if (key.startsWith(prefix)) return join(root, key.slice(prefix.length));
        return join(roots[0] || '', key);
    };
}

/** `path` está dentro de `root` (ou é ele)? */
export const isInside = (root: string, path: string) => {
    const r = resolve(root);
    const p = resolve(path);
    return p === r || p.startsWith(r.endsWith(sep) ? r : r + sep);
};

async function walk(roots: string[], onDir: (count: number) => void) {
    const files: FoundFile[] = [];
    const lyricFiles = new Set<string>();
    const images = new Map<string, string[]>();
    for (const [position, root] of roots.entries()) {
        const prefix = rootPrefix(position, root);
        const label = position === 0 ? '' : `${basename(resolve(root)) || `Pasta ${position + 1}`}/`;
        await walkRoot(root, prefix, label, files, lyricFiles, images, onDir);
    }
    return { files, images, lyricFiles };
}

async function walkRoot(
    root: string,
    prefix: string,
    label: string,
    files: FoundFile[],
    lyricFiles: Set<string>,
    images: Map<string, string[]>,
    onDir: (count: number) => void,
) {
    // Pasta fora do ar (disco de rede desligado, pendrive tirado): para tudo em vez de gravar uma
    // biblioteca vazia, que apagaria o índice e as capas.
    try {
        await fs.readdir(root);
    } catch (error) {
        throw new FolderUnavailableError(root, error);
    }
    const stack = [root];
    while (stack.length) {
        const dir = stack.pop()!;
        let entries: import('node:fs').Dirent[];
        try {
            entries = await fs.readdir(dir, { withFileTypes: true });
        } catch (error) {
            // Subpasta apagada no meio do escaneamento ou sem permissão: segue sem ela.
            // Qualquer outro erro (rede caiu no meio) para tudo, pelo mesmo motivo de acima.
            if (skippable(error)) continue;
            throw new FolderUnavailableError(root, error);
        }
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const abs = join(dir, entry.name);
            if (entry.isDirectory()) {
                stack.push(abs);
                continue;
            }
            if (!entry.isFile()) continue;
            const e = extOf(entry.name);
            if (AUDIO_EXTENSIONS.has(e)) {
                try {
                    const st = await fs.stat(abs);
                    const rel = relative(root, abs).split(sep).join('/');
                    files.push({
                        abs,
                        birthtimeMs: st.birthtimeMs || st.mtimeMs,
                        display: label + rel,
                        key: prefix + rel,
                        mtimeMs: st.mtimeMs,
                        rel,
                        size: st.size,
                    });
                } catch (error) {
                    // Arquivo sumiu no meio do escaneamento: segue. Rede caiu: para.
                    if (!skippable(error)) throw new FolderUnavailableError(root, error);
                }
            } else if (e === 'lrc' || e === 'txt') {
                lyricFiles.add(abs.toLowerCase());
            } else if (IMAGE_EXTENSIONS.includes(e) && COVER_NAMES.includes(stem(entry.name).toLowerCase())) {
                const list = images.get(dir) || [];
                list.push(abs);
                images.set(dir, list);
            }
        }
        onDir(files.length);
    }
}

function firstString(value: unknown): string {
    if (Array.isArray(value)) return value.filter(Boolean).join('; ');
    return typeof value === 'string' ? value : '';
}

/** Arquivo .lrc/.txt com o mesmo nome da música, se existir. */
function sidecarLyrics(file: FoundFile, lyricFiles: Set<string>) {
    const base = file.abs.slice(0, file.abs.length - extOf(file.abs).length - 1);
    return ['.lrc', '.txt'].map((e) => base + e).find((candidate) => lyricFiles.has(candidate.toLowerCase())) || null;
}

async function readSong(file: FoundFile, previous: IndexedFile | undefined, lyricFiles: Set<string>): Promise<Song> {
    const name = file.rel.split('/').pop() || file.rel;
    const folder = file.rel.includes('/') ? file.rel.slice(0, file.rel.lastIndexOf('/')) : '';
    const folderName = folder.split('/').pop() || '';
    const lyricsPath = sidecarLyrics(file, lyricFiles);

    let common: Awaited<ReturnType<typeof parseFile>>['common'] | null = null;
    let format: Awaited<ReturnType<typeof parseFile>>['format'] | null = null;
    try {
        const meta = await parseFile(file.abs, { duration: false, skipCovers: true });
        common = meta.common;
        format = meta.format;
    } catch {
        /* arquivo sem tags legíveis: usa o nome */
    }

    const guess = tagsFromPath(file.rel);
    const hasTags = Boolean(common?.title || common?.artist || common?.album);
    const albumArtist = firstString(common?.albumartist) || (hasTags ? '' : guess.artist);
    const artist = firstString(common?.artists?.length ? common.artists : common?.artist) || albumArtist || 'Artista desconhecido';
    const album = common?.album || folderName || 'Sem álbum';
    const albumKey = `${normalizeText(album)}|${normalizeText(albumArtist) || folder.toLowerCase()}`;
    const albumId = stableId(`album:${albumKey}`);
    const lyricsTags = (common?.lyrics || []) as unknown[];

    return {
        album,
        albumArtist,
        albumId,
        artist,
        artists: splitArtists(artist),
        bitrate: format?.bitrate ? Math.round(format.bitrate / 1000) : 0,
        composer: firstString(common?.composer) || undefined,
        coverId: null,
        dateAdded: previous?.song.dateAdded || Math.min(file.birthtimeMs, file.mtimeMs) || Date.now(),
        disc: common?.disk?.no || (hasTags ? 0 : guess.disc),
        durationMs: Math.round((format?.duration || 0) * 1000),
        format: extOf(name),
        genres: splitGenres(common?.genre || []),
        hasEmbeddedLyrics: lyricsTags.length > 0,
        id: stableId(`song:${file.key}`),
        lyricsPath: lyricsPath || null,
        path: file.display,
        replayGain: replayGainFromTags(common as unknown as Record<string, unknown>),
        sampleRate: format?.sampleRate || 0,
        size: file.size,
        title: common?.title || (hasTags ? stem(name) : guess.title),
        track: common?.track?.no || (hasTags ? 0 : guess.track),
        year: parseYear(common?.year || common?.date || common?.originaldate),
    };
}

/**
 * Faixas da mesma pasta com o mesmo álbum ficam juntas mesmo quando só algumas têm "artista do
 * álbum" na tag: as que não têm herdam o mais comum entre as outras.
 */
function mergeAlbums(files: Record<string, IndexedFile>, changedAlbums: Set<string>) {
    const groups = new Map<string, IndexedFile[]>();
    for (const [rel, file] of Object.entries(files)) {
        const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        const key = `${folder.toLowerCase()}|${normalizeText(file.song.album)}`;
        const group = groups.get(key) || [];
        group.push(file);
        groups.set(key, group);
    }
    for (const group of groups.values()) {
        const counts = new Map<string, number>();
        for (const file of group) if (file.song.albumArtist) counts.set(file.song.albumArtist, (counts.get(file.song.albumArtist) || 0) + 1);
        const missing = group.filter((file) => !file.song.albumArtist);
        if (!counts.size || !missing.length) continue;
        const albumArtist = [...counts].sort((a, b) => b[1] - a[1])[0][0];
        for (const file of missing) {
            const albumId = stableId(`album:${normalizeText(file.song.album)}|${normalizeText(albumArtist)}`);
            changedAlbums.add(albumId);
            file.song = { ...file.song, albumArtist, albumId };
        }
    }
}

/** Texto de uma letra embutida nas tags (LRC quando vier sincronizada). */
function lyricsTagText(tags: unknown[]): null | string {
    for (const tag of tags) {
        if (typeof tag === 'string' && tag.trim()) return tag;
        const t = tag as { syncText?: { text: string; timestamp?: number }[]; text?: string };
        if (t.syncText?.length) {
            return t.syncText
                .map((line) => {
                    const ms = line.timestamp || 0;
                    const mm = String(Math.floor(ms / 60000)).padStart(2, '0');
                    const ss = ((ms % 60000) / 1000).toFixed(2).padStart(5, '0');
                    return `[${mm}:${ss}]${line.text}`;
                })
                .join('\n');
        }
        if (t.text?.trim()) return t.text;
    }
    return null;
}

/** Lê um arquivo de letra como texto (UTF-8 com ou sem BOM; arquivos antigos em Latin-1). */
export async function readTextFile(path: string): Promise<null | string> {
    try {
        const raw = await fs.readFile(path);
        const text = raw.toString('utf8').replace(/^\uFEFF/, '');
        return text.includes('�') ? raw.toString('latin1') : text;
    } catch {
        return null;
    }
}

export function createLocalLibrary(host: LocalLibraryHost) {
    const baseDir = (sourceId: string) => join(host.dataDir, sourceId.replace(/[^\w-]/g, '_'));
    const indexFile = (sourceId: string) => join(baseDir(sourceId), 'index.json');
    const artDir = (sourceId: string) => join(baseDir(sourceId), 'art');
    /** Caminho absoluto de cada música carregada, por fonte. */
    const songPaths = new Map<string, Map<string, string>>();
    const songsById = new Map<string, Map<string, Song>>();

    async function readIndex(sourceId: string): Promise<LibraryIndex | null> {
        try {
            const parsed = JSON.parse(await fs.readFile(indexFile(sourceId), 'utf8')) as LibraryIndex;
            if (parsed.version !== INDEX_VERSION) return null;
            if (!parsed.roots) parsed.roots = parsed.root ? [parsed.root] : [];
            return parsed;
        } catch {
            return null;
        }
    }

    async function writeIndex(sourceId: string, index: LibraryIndex) {
        await fs.mkdir(baseDir(sourceId), { recursive: true });
        const target = indexFile(sourceId);
        await fs.writeFile(`${target}.tmp`, JSON.stringify(index));
        await fs.rename(`${target}.tmp`, target);
    }

    function remember(sourceId: string, index: LibraryIndex) {
        const paths = new Map<string, string>();
        const songs = new Map<string, Song>();
        const absOf = resolver(index.roots);
        for (const [key, file] of Object.entries(index.files)) {
            paths.set(file.song.id, absOf(key));
            songs.set(file.song.id, file.song);
        }
        songPaths.set(sourceId, paths);
        songsById.set(sourceId, songs);
    }

    const toResult = (index: LibraryIndex): LocalScanResult => ({
        art: index.art,
        scannedAt: index.scannedAt,
        songs: Object.values(index.files).map((f) => f.song),
    });

    async function extractArt(
        sourceId: string,
        absOf: (key: string) => string,
        files: Record<string, IndexedFile>,
        images: Map<string, string[]>,
        previousArt: Set<string>,
        onProgress: (p: ScanProgress) => void,
    ) {
        const dir = artDir(sourceId);
        await fs.mkdir(dir, { recursive: true });
        const byAlbum = new Map<string, string[]>();
        for (const [rel, file] of Object.entries(files)) {
            const list = byAlbum.get(file.song.albumId) || [];
            list.push(rel);
            byAlbum.set(file.song.albumId, list);
        }

        const art = new Set<string>();
        const missing = [...byAlbum.keys()].filter((id) => !previousArt.has(id));
        for (const id of byAlbum.keys()) if (previousArt.has(id)) art.add(id);

        let done = 0;
        for (const albumId of missing) {
            const rels = byAlbum.get(albumId)!;
            const target = join(dir, `${albumId}.jpg`);
            let ok = false;
            // 1) imagem "cover.jpg"/"folder.jpg" na pasta do álbum
            for (const rel of rels) {
                const folderAbs = dirname(absOf(rel));
                const candidates = images.get(folderAbs);
                if (candidates?.length) {
                    try {
                        ok = await host.saveArt(target, await fs.readFile(candidates[0]));
                    } catch {
                        ok = false;
                    }
                    if (ok) break;
                }
            }
            // 2) capa embutida nas tags
            for (const rel of ok ? [] : rels.slice(0, 3)) {
                try {
                    const meta = await parseFile(absOf(rel), { duration: false, skipCovers: false });
                    const picture = meta.common.picture?.find((p) => /front|cover/i.test(p.type || '')) || meta.common.picture?.[0];
                    if (picture) ok = await host.saveArt(target, picture.data);
                } catch {
                    ok = false;
                }
                if (ok) break;
            }
            if (ok) art.add(albumId);
            done += 1;
            if (done % 10 === 0) onProgress({ done, phase: 'art', total: missing.length });
        }

        // Capas de álbuns que saíram da biblioteca.
        try {
            for (const name of await fs.readdir(dir)) {
                const id = stem(name);
                if (!byAlbum.has(id)) await fs.rm(join(dir, name), { force: true });
            }
        } catch {
            /* ignore */
        }
        return art;
    }

    /** Índice salvo (sem escanear). */
    async function load(sourceId: string, folders: string | string[]): Promise<LocalScanResult | null> {
        const roots = normalizeRoots(folders);
        const index = await readIndex(sourceId);
        if (!index || index.roots.join('\n') !== roots.join('\n')) return null;
        remember(sourceId, index);
        return toResult(index);
    }

    /** Escaneia a pasta (só lê de novo os arquivos que mudaram desde o último escaneamento). */
    async function scan(sourceId: string, folders: string | string[], onProgress: (p: ScanProgress) => void): Promise<LocalScanResult> {
        const roots = normalizeRoots(folders);
        const previous = await readIndex(sourceId);
        // O índice anterior vale mesmo se a pasta mudou de lugar (outra letra de disco, por exemplo):
        // os arquivos com o mesmo caminho, data e tamanho não são lidos de novo.
        const prevFiles = previous?.files || {};
        const prevArt = new Set(previous?.art || []);

        onProgress({ done: 0, phase: 'files', total: 0 });
        const { files, images, lyricFiles } = await walk(roots, (count) => onProgress({ done: count, phase: 'files', total: 0 }));

        const next: Record<string, IndexedFile> = {};
        let done = 0;
        const queue = [...files];
        const changedAlbums = new Set<string>();
        const worker = async () => {
            while (queue.length) {
                const file = queue.pop()!;
                const prev = prevFiles[file.key];
                // Índices de antes do volume igual não têm replayGain: lê a música de novo uma vez.
                if (prev && prev.mtimeMs === file.mtimeMs && prev.size === file.size && prev.song.replayGain) {
                    // A pasta pode ter mudado de lugar: caminho e letra ao lado vêm do escaneamento atual.
                    const lyricsPath = sidecarLyrics(file, lyricFiles);
                    next[file.key] =
                        prev.song.path === file.display && prev.song.lyricsPath === lyricsPath ? prev : { ...prev, song: { ...prev.song, lyricsPath, path: file.display } };
                } else {
                    const song = await readSong(file, prev, lyricFiles);
                    next[file.key] = { mtimeMs: file.mtimeMs, size: file.size, song };
                    changedAlbums.add(song.albumId);
                }
                done += 1;
                if (done % 25 === 0 || done === files.length) onProgress({ done, phase: 'tags', total: files.length });
            }
        };
        await Promise.all(Array.from({ length: 6 }, worker));
        mergeAlbums(next, changedAlbums);

        // Um arquivo novo pode ter trazido a capa que faltava: procura de novo para esses álbuns.
        for (const id of changedAlbums) prevArt.delete(id);
        const art = await extractArt(sourceId, resolver(roots), next, images, prevArt, onProgress);
        for (const file of Object.values(next)) file.song.coverId = art.has(file.song.albumId) ? file.song.albumId : null;

        const index: LibraryIndex = { art: [...art], files: next, roots, scannedAt: Date.now(), version: INDEX_VERSION };
        await writeIndex(sourceId, index);
        remember(sourceId, index);
        return toResult(index);
    }

    async function remove(sourceId: string) {
        songPaths.delete(sourceId);
        songsById.delete(sourceId);
        await fs.rm(baseDir(sourceId), { force: true, recursive: true });
    }

    const songPath = (sourceId: string, songId: string) => songPaths.get(sourceId)?.get(songId) || null;

    /** Capa salva de um álbum (o id vem de fora: só letras, números, _ e -). */
    const artFile = (sourceId: string, albumId: string) => join(artDir(sourceId), `${albumId.replace(/[^\w-]/g, '')}.jpg`);

    /** Letra embutida nas tags do arquivo. */
    async function embeddedLyrics(sourceId: string, songId: string): Promise<null | string> {
        const path = songPath(sourceId, songId);
        if (!path) return null;
        try {
            const meta = await parseFile(path, { duration: false, skipCovers: true });
            return lyricsTagText((meta.common.lyrics || []) as unknown[]);
        } catch {
            return null;
        }
    }

    /** Letra da música: o .lrc/.txt ao lado do arquivo, senão a embutida. */
    async function lyrics(sourceId: string, songId: string, folders: string | string[]): Promise<null | string> {
        const song = songsById.get(sourceId)?.get(songId);
        if (!song) return null;
        const roots = normalizeRoots(folders);
        if (song.lyricsPath && roots.some((root) => isInside(root, song.lyricsPath!))) {
            const text = await readTextFile(song.lyricsPath);
            if (text?.trim()) return text;
        }
        return song.hasEmbeddedLyrics ? embeddedLyrics(sourceId, songId) : null;
    }

    return { artDir, artFile, embeddedLyrics, load, lyrics, remove, scan, songPath };
}

export const MEDIA_TYPES: Record<string, string> = {
    aac: 'audio/aac', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac', jpg: 'image/jpeg',
    m4a: 'audio/mp4', mp3: 'audio/mpeg', mp4: 'audio/mp4', oga: 'audio/ogg', ogg: 'audio/ogg',
    opus: 'audio/ogg', wav: 'audio/wav', weba: 'audio/webm', webm: 'audio/webm',
};

/** Tipo de uma imagem pelos primeiros bytes (as capas ficam como vieram no servidor). */
export function imageType(head: Uint8Array): null | string {
    if (head[0] === 0xff && head[1] === 0xd8) return 'image/jpeg';
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png';
    if (head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 && head[8] === 0x57 && head[9] === 0x45) return 'image/webp';
    if (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) return 'image/gif';
    return null;
}

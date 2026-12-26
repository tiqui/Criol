/**
 * Backup do perfil: nome, bio, foto, cor, conquista fixada, resumos mensais e histórico de escuta,
 * num arquivo JSON que o desktop/web e o Android leem e escrevem igual
 * (android/.../insights/ProfileBackup.kt).
 *
 * Importar nunca apaga nada: compara o arquivo com o que já existe e só acrescenta.
 */
import { normalizeText } from '@shared/text';

import { useLibrary } from '@/library/store';
import { useSources } from '@/sources/store';

import { applyListeningMerge, type ListenEntry, loadListeningHistory, monthKey, useListening } from './listening-db';
import { buildMonthlyRecap } from './monthly-recap';
import { type MonthlyRecap, PROFILE_ACCENTS, useProfile } from './profile-store';

export const BACKUP_FORMAT = 'criol-profile';
const BACKUP_VERSION = 1;

/** Duas escutas da mesma música com até 90 s de diferença são a mesma escuta. */
export const SAME_LISTEN_MS = 90_000;

export interface BackupProfile {
    displayName: string;
    bio: string;
    accent: null | string;
    /** Data URL (JPEG ou GIF). */
    avatar: null | string;
    /** Data URL (JPEG ou GIF). */
    banner: null | string;
    createdAt: null | number;
    pinnedBadge: null | string;
}

export interface ParsedBackup {
    profile: BackupProfile | null;
    recaps: MonthlyRecap[];
    seenRecaps: string[];
    history: ListenEntry[];
}

/** Perfil daqui, no formato do arquivo. */
export interface LocalProfile {
    accent: string;
    avatar: null | string;
    banner: null | string;
    bio: string;
    createdAt: number;
    displayName: string;
    pinnedBadge: null | string;
    recaps: Record<string, MonthlyRecap>;
    seenRecaps: string[];
}

// ---------------------------------------------------------------------------
// Arquivo
// ---------------------------------------------------------------------------

export function encodeBackup(profile: LocalProfile, history: ListenEntry[], now = Date.now()) {
    return JSON.stringify({
        app: 'desktop',
        exportedAt: now,
        format: BACKUP_FORMAT,
        history,
        profile: {
            accent: profile.accent,
            avatar: profile.avatar,
            banner: profile.banner,
            bio: profile.bio,
            createdAt: profile.createdAt,
            displayName: profile.displayName,
            pinnedBadge: profile.pinnedBadge,
        },
        recaps: Object.values(profile.recaps).sort((a, b) => a.month.localeCompare(b.month)),
        seenRecaps: [...profile.seenRecaps].sort(),
        version: BACKUP_VERSION,
    });
}

type Json = Record<string, unknown>;
const str = (o: Json, key: string) => (typeof o[key] === 'string' ? (o[key] as string) : null);
const num = (o: Json, key: string) => (typeof o[key] === 'number' ? (o[key] as number) : null);

/** Escuta de qualquer versão: no Android "artists" é uma lista de nomes. */
export function parseEntry(item: unknown, fallbackSourceId: string): ListenEntry | null {
    if (!item || typeof item !== 'object') return null;
    const o = item as Json;
    const id = str(o, 'id');
    const songId = str(o, 'songId');
    const playedAt = num(o, 'playedAt');
    if (!id || !songId || !playedAt) return null;
    const artists = Array.isArray(o.artists)
        ? (o.artists as unknown[])
              .map((a) => (typeof a === 'string' ? { id: normalizeText(a), name: a } : (a as { id: string; name: string })))
              .filter((a) => a && typeof a.name === 'string')
        : [];
    return {
        album: str(o, 'album') || '',
        albumId: str(o, 'albumId') || '',
        artist: str(o, 'artist') || artists[0]?.name || '',
        artistId: str(o, 'artistId'),
        artists,
        counted: o.counted === true,
        durationMs: num(o, 'durationMs') || 0,
        genres: Array.isArray(o.genres) ? (o.genres as unknown[]).filter((g): g is string => typeof g === 'string') : [],
        id,
        imageId: str(o, 'imageId'),
        listenedMs: num(o, 'listenedMs') || 0,
        playedAt,
        serverId: str(o, 'serverId') || fallbackSourceId,
        songId,
        title: str(o, 'title') || '',
    };
}

/** O Android guarda o período do dia como "MORNING"; aqui é "morning". */
function parseRecap(item: unknown): MonthlyRecap | null {
    if (!item || typeof item !== 'object') return null;
    const o = item as Json;
    if (!str(o, 'month') || num(o, 'totalMs') === null) return null;
    const daypart = str(o, 'favoriteDaypart');
    return {
        activeDays: 0,
        busiestDay: null,
        byDay: {},
        byHour: [],
        generatedAt: 0,
        newArtists: 0,
        plays: 0,
        previousTotalMs: null,
        serverId: null,
        topAlbums: [],
        topArtists: [],
        topGenres: [],
        topSongs: [],
        uniqueArtists: 0,
        uniqueGenres: 0,
        uniqueSongs: 0,
        ...(o as Partial<MonthlyRecap>),
        favoriteDaypart: daypart ? daypart.toLowerCase() : null,
    } as MonthlyRecap;
}

/** Lê um backup do Criol (desktop/web ou Android) ou um histórico antigo (só a lista de escutas, inclusive do Crify). */
export function parseBackup(raw: string, fallbackSourceId: string): ParsedBackup {
    const root = JSON.parse(raw) as unknown;
    const entries = (list: unknown) =>
        (Array.isArray(list) ? list : []).map((e) => parseEntry(e, fallbackSourceId)).filter((e): e is ListenEntry => Boolean(e));
    if (Array.isArray(root)) return { history: entries(root), profile: null, recaps: [], seenRecaps: [] };
    if (!root || typeof root !== 'object' || (root as Json).format !== BACKUP_FORMAT) throw new Error('Não é um backup do Criol');
    const o = root as Json;
    const p = o.profile && typeof o.profile === 'object' ? (o.profile as Json) : null;
    const accent = p && str(p, 'accent');
    return {
        history: entries(o.history),
        profile: p
            ? {
                  accent: accent && /^#[0-9a-f]{6}$/i.test(accent) ? accent.toLowerCase() : null,
                  avatar: str(p, 'avatar')?.startsWith('data:image/') ? str(p, 'avatar') : null,
                  banner: str(p, 'banner')?.startsWith('data:image/') ? str(p, 'banner') : null,
                  bio: str(p, 'bio') || '',
                  createdAt: num(p, 'createdAt'),
                  displayName: str(p, 'displayName') || '',
                  pinnedBadge: str(p, 'pinnedBadge'),
              }
            : null,
        recaps: (Array.isArray(o.recaps) ? o.recaps : []).map(parseRecap).filter((r): r is MonthlyRecap => Boolean(r)),
        seenRecaps: (Array.isArray(o.seenRecaps) ? o.seenRecaps : []).filter((m): m is string => typeof m === 'string'),
    };
}

// ---------------------------------------------------------------------------
// Juntar
// ---------------------------------------------------------------------------

export interface HistoryMerge {
    /** Escutas que não existiam. */
    fresh: ListenEntry[];
    /** Escutas que já existiam e ganharam informação (mais tempo ouvido, gênero, álbum...). */
    updated: ListenEntry[];
}

const listenKey = (e: ListenEntry) => `${normalizeText(e.title)}|${normalizeText(e.artist)}`;

/** A mesma escuta com o que cada lado tem a mais. */
const complete = (a: ListenEntry, b: ListenEntry): ListenEntry => ({
    ...a,
    album: a.album || b.album,
    albumId: a.albumId || b.albumId,
    artistId: a.artistId || b.artistId,
    artists: a.artists.length ? a.artists : b.artists,
    counted: a.counted || b.counted,
    durationMs: a.durationMs > 0 ? a.durationMs : b.durationMs,
    genres: a.genres.length ? a.genres : b.genres,
    imageId: a.imageId || b.imageId,
    listenedMs: Math.max(a.listenedMs, b.listenedMs),
});

const sameEntry = (a: ListenEntry, b: ListenEntry) =>
    a.listenedMs === b.listenedMs &&
    a.counted === b.counted &&
    a.durationMs === b.durationMs &&
    a.album === b.album &&
    a.albumId === b.albumId &&
    a.artistId === b.artistId &&
    a.imageId === b.imageId &&
    a.artists.length === b.artists.length &&
    a.genres.join('\u0000') === b.genres.join('\u0000');

/**
 * Compara o histórico do arquivo com o atual. Uma escuta é a mesma quando tem o mesmo id ou quando
 * é a mesma música (título + artista) tocada com até 90 s de diferença: aí ela é completada com o
 * que faltava, em vez de entrar duplicada.
 */
export function mergeHistory(existing: ListenEntry[], incoming: ListenEntry[]): HistoryMerge {
    const current = new Map<string, ListenEntry>();
    const byKey = new Map<string, string[]>();
    const index = (e: ListenEntry) => {
        current.set(e.id, e);
        const key = listenKey(e);
        byKey.set(key, [...(byKey.get(key) || []), e.id]);
    };
    existing.forEach(index);
    const existingIds = new Set(existing.map((e) => e.id));
    const freshIds = new Set<string>();
    const updatedIds = new Set<string>();

    for (const inc of [...incoming].sort((a, b) => a.playedAt - b.playedAt)) {
        const matchId = current.has(inc.id)
            ? inc.id
            : byKey.get(listenKey(inc))?.find((id) => Math.abs(current.get(id)!.playedAt - inc.playedAt) <= SAME_LISTEN_MS);
        if (!matchId) {
            index(inc);
            freshIds.add(inc.id);
            continue;
        }
        const old = current.get(matchId)!;
        const merged = complete(old, inc);
        if (!sameEntry(merged, old)) {
            current.set(matchId, merged);
            if (existingIds.has(matchId)) updatedIds.add(matchId);
        }
    }
    return { fresh: [...freshIds].map((id) => current.get(id)!), updated: [...updatedIds].map((id) => current.get(id)!) };
}

export type ProfileField = 'accent' | 'avatar' | 'banner' | 'bio' | 'name' | 'pinned';

/**
 * Junta o perfil do arquivo ao daqui: o que já está preenchido fica; só entra o que estiver vazio.
 * A cor só vem do arquivo quando o perfil daqui ainda está em branco.
 */
export function mergeProfile(local: LocalProfile, incoming: BackupProfile | null, seen: string[]) {
    const patch: Partial<LocalProfile> = {};
    const filled: ProfileField[] = [];
    const seenAll = [...new Set([...local.seenRecaps, ...seen])];
    if (seenAll.length !== local.seenRecaps.length) patch.seenRecaps = seenAll;
    if (incoming) {
        const blank = !local.displayName.trim() && !local.bio.trim() && !local.avatar;
        if (!local.displayName.trim() && incoming.displayName.trim()) {
            patch.displayName = incoming.displayName.trim().slice(0, 40);
            filled.push('name');
        }
        if (!local.bio.trim() && incoming.bio.trim()) {
            patch.bio = incoming.bio.trim().slice(0, 160);
            filled.push('bio');
        }
        if (!local.avatar && incoming.avatar) {
            patch.avatar = incoming.avatar;
            filled.push('avatar');
        }
        if (!local.banner && incoming.banner) {
            patch.banner = incoming.banner;
            filled.push('banner');
        }
        if (blank && incoming.accent && incoming.accent !== local.accent) {
            patch.accent = incoming.accent;
            filled.push('accent');
        }
        if (!local.pinnedBadge && incoming.pinnedBadge) {
            patch.pinnedBadge = incoming.pinnedBadge;
            filled.push('pinned');
        }
        if (incoming.createdAt && incoming.createdAt > 0 && incoming.createdAt < local.createdAt) patch.createdAt = incoming.createdAt;
    }
    return { filled, patch };
}

/**
 * Resumos mensais depois de juntar: os meses que só existem no arquivo entram, e os meses fechados
 * que ganharam escutas são recalculados (só troca se o novo tiver mais tempo ouvido, para nunca
 * perder informação).
 */
export function mergeRecaps(
    local: Record<string, MonthlyRecap>,
    incoming: MonthlyRecap[],
    allEntries: ListenEntry[],
    touchedMonths: Set<string>,
    currentMonth = monthKey(new Date()),
) {
    const recaps = { ...local };
    for (const r of incoming) if (r.month < currentMonth && !recaps[r.month]) recaps[r.month] = r;
    for (const month of [...touchedMonths].sort()) {
        if (month >= currentMonth) continue;
        const rebuilt = buildMonthlyRecap(allEntries, month);
        const old = recaps[month];
        if (rebuilt.totalMs > 0 && (!old || rebuilt.totalMs > old.totalMs)) recaps[month] = rebuilt;
    }
    const changed = Object.keys(recaps).filter((m) => recaps[m] !== local[m]).length;
    return { changed, recaps };
}

export interface ImportSummary {
    newListens: number;
    completedListens: number;
    profileFields: ProfileField[];
    recaps: number;
    /** Escutas que vieram no arquivo (para dizer "as 341 escutas já estavam aqui"). */
    total: number;
}

const localProfile = (): LocalProfile => {
    const s = useProfile.getState();
    return {
        accent: s.accent || PROFILE_ACCENTS[0],
        avatar: s.avatar,
        banner: s.banner,
        bio: s.bio,
        createdAt: s.createdAt,
        displayName: s.displayName,
        pinnedBadge: s.pinnedBadge,
        recaps: s.recaps,
        seenRecaps: s.seenRecaps,
    };
};

/** Arquivo com tudo do perfil, para guardar ou levar para outro aparelho. */
export const exportProfileBackup = () => encodeBackup(localProfile(), useListening.getState().entries);

/** Junta um backup (ou histórico antigo) ao que já existe, sem apagar nada. */
export async function importProfileBackup(raw: string, fallbackSourceId: string): Promise<ImportSummary> {
    const parsed = parseBackup(raw, fallbackSourceId);
    // Escutas de outro navegador vêm com o id da fonte de lá (cada navegador cria o seu). As que
    // são de músicas desta biblioteca passam para a fonte atual, para valerem nas mixes e irem
    // para o servidor junto com as outras.
    const known = new Set(useSources.getState().sources.map((s) => s.id));
    const library = useLibrary.getState();
    if (library.sourceId) {
        parsed.history = parsed.history.map((e) =>
            !known.has(e.serverId) && library.library.songsById.has(e.songId) ? { ...e, serverId: library.sourceId! } : e,
        );
    }
    await loadListeningHistory();
    const history = mergeHistory(useListening.getState().entries, parsed.history);
    await applyListeningMerge(history);
    const local = localProfile();
    const { filled, patch } = mergeProfile(local, parsed.profile, parsed.seenRecaps);
    const touched = new Set([...history.fresh, ...history.updated].map((e) => monthKey(e.playedAt)));
    const { changed, recaps } = mergeRecaps(local.recaps, parsed.recaps, useListening.getState().entries, touched);
    useProfile.setState({ ...patch, recaps });
    return { completedListens: history.updated.length, newListens: history.fresh.length, profileFields: filled, recaps: changed, total: parsed.history.length };
}

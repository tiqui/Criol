/** Como juntar os dados que um navegador tinha antes das contas aos dados da conta. */
import type { MonthlyRecap, useProfile } from '@/insights/profile-store';
import type { UserData } from '@/library/store';
import type { SourceConfig } from '@/sources/types';

export const PROFILE_KEYS = ['accent', 'avatar', 'banner', 'bio', 'createdAt', 'displayName', 'pinnedBadge', 'recaps', 'seenRecaps'] as const;
export type ProfileData = Pick<ReturnType<typeof useProfile.getState>, (typeof PROFILE_KEYS)[number]>;

export interface SourcesData {
    activeId: null | string;
    sources: SourceConfig[];
}

/** O mesmo servidor (tipo + endereço + usuário) ou a mesma pasta. */
export const sourceKey = (s: SourceConfig) => `${s.type}|${(s.url || s.path || s.folderName || '').replace(/\/+$/, '').toLowerCase()}|${(s.username || '').toLowerCase()}`;

/** Perfil do servidor como base; o daqui completa o que estiver vazio e os resumos dos dois lados ficam. */
export function joinProfiles(server: ProfileData, local: ProfileData): ProfileData {
    const recaps: Record<string, MonthlyRecap> = { ...local.recaps };
    for (const [month, recap] of Object.entries(server.recaps || {})) {
        if (!recaps[month] || recap.totalMs >= recaps[month].totalMs) recaps[month] = recap;
    }
    return {
        accent: server.accent || local.accent,
        avatar: server.avatar || local.avatar,
        banner: server.banner || local.banner || null,
        bio: server.bio?.trim() ? server.bio : local.bio,
        createdAt: Math.min(server.createdAt || Date.now(), local.createdAt || Date.now()),
        displayName: server.displayName?.trim() ? server.displayName : local.displayName,
        pinnedBadge: server.pinnedBadge || local.pinnedBadge,
        recaps,
        seenRecaps: [...new Set([...(server.seenRecaps || []), ...(local.seenRecaps || [])])],
    };
}

/**
 * Favoritos, avaliações, contagens e playlists da conta mais os deste navegador: favoritos e
 * playlists dos dois lados ficam, a avaliação da conta vale, e a contagem fica a maior.
 */
export function joinUserData(server: UserData, local: UserData): UserData {
    const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
    const max = (a: Record<string, number> = {}, b: Record<string, number> = {}) => {
        const out = { ...a };
        for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] || 0, v);
        return out;
    };
    const playlists = [...(server.playlists || [])];
    for (const p of local.playlists || []) if (!playlists.some((q) => q.id === p.id)) playlists.push(p);
    return {
        ...local,
        ...server,
        favoriteAlbums: union(server.favoriteAlbums, local.favoriteAlbums),
        favoriteArtists: union(server.favoriteArtists, local.favoriteArtists),
        favoriteSongs: union(server.favoriteSongs, local.favoriteSongs),
        lastPlayed: max(server.lastPlayed, local.lastPlayed),
        playCounts: max(server.playCounts, local.playCounts),
        playlistImages: { ...(local.playlistImages || {}), ...(server.playlistImages || {}) },
        playlists,
        ratings: { ...(local.ratings || {}), ...(server.ratings || {}) },
    };
}

/** Servidores da conta mais os que só este navegador tinha (o mesmo servidor não se repete). */
export function joinSources(server: SourcesData, local: SourcesData): SourcesData {
    const keys = new Set(server.sources.map(sourceKey));
    return { activeId: server.activeId || local.activeId, sources: [...server.sources, ...local.sources.filter((s) => !keys.has(sourceKey(s)))] };
}

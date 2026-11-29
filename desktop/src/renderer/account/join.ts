/** Como juntar os dados que um navegador tinha antes das contas aos dados da conta. */
import type { MonthlyRecap, useProfile } from '@/insights/profile-store';
import type { SourceConfig } from '@/sources/types';

export const PROFILE_KEYS = ['accent', 'avatar', 'bio', 'createdAt', 'displayName', 'pinnedBadge', 'recaps', 'seenRecaps'] as const;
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
        bio: server.bio?.trim() ? server.bio : local.bio,
        createdAt: Math.min(server.createdAt || Date.now(), local.createdAt || Date.now()),
        displayName: server.displayName?.trim() ? server.displayName : local.displayName,
        pinnedBadge: server.pinnedBadge || local.pinnedBadge,
        recaps,
        seenRecaps: [...new Set([...(server.seenRecaps || []), ...(local.seenRecaps || [])])],
    };
}

/** Servidores da conta mais os que só este navegador tinha (o mesmo servidor não se repete). */
export function joinSources(server: SourcesData, local: SourcesData): SourcesData {
    const keys = new Set(server.sources.map(sourceKey));
    return { activeId: server.activeId || local.activeId, sources: [...server.sources, ...local.sources.filter((s) => !keys.has(sourceKey(s)))] };
}

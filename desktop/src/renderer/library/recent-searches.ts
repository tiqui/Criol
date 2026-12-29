import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Buscas recentes, por fonte. Guarda só o tipo e o id (ou o texto digitado);
 * nome e capa vêm da biblioteca na hora de mostrar, então nada fica velho.
 */
export type RecentKind = 'album' | 'artist' | 'genre' | 'query' | 'song';

export interface RecentSearch {
    kind: RecentKind;
    /** Id do item, ou o texto digitado quando kind é 'query'. */
    id: string;
    /** Quando foi usada pela última vez (ms). */
    at: number;
}

/** Quantas ficam guardadas por fonte. */
export const RECENT_LIMIT = 20;
/** Some depois de 30 dias sem ser usada. */
export const RECENT_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

const sameItem = (a: Pick<RecentSearch, 'id' | 'kind'>, b: Pick<RecentSearch, 'id' | 'kind'>) =>
    a.kind === b.kind && (a.kind === 'query' ? a.id.toLowerCase() === b.id.toLowerCase() : a.id === b.id);

/** Tira as vencidas e as que passam do limite. */
export function pruneRecent(list: RecentSearch[], now: number): RecentSearch[] {
    return list.filter((r) => now - r.at < RECENT_MAX_AGE && r.at <= now + 60_000).slice(0, RECENT_LIMIT);
}

/** Põe no topo (sem repetir) e aplica a validade. */
export function addRecent(list: RecentSearch[], item: Pick<RecentSearch, 'id' | 'kind'>, now: number): RecentSearch[] {
    const id = item.kind === 'query' ? item.id.trim().replace(/\s+/g, ' ') : item.id;
    if (!id) return pruneRecent(list, now);
    const entry = { at: now, id, kind: item.kind };
    return pruneRecent([entry, ...list.filter((r) => !sameItem(r, entry))], now);
}

export function removeRecent(list: RecentSearch[], item: Pick<RecentSearch, 'id' | 'kind'>): RecentSearch[] {
    return list.filter((r) => !sameItem(r, item));
}

interface RecentState {
    bySource: Record<string, RecentSearch[]>;
    add: (sourceId: string, item: Pick<RecentSearch, 'id' | 'kind'>) => void;
    remove: (sourceId: string, item: Pick<RecentSearch, 'id' | 'kind'>) => void;
    clear: (sourceId: string) => void;
    /** Esquece as buscas de uma fonte removida. */
    forgetSource: (sourceId: string) => void;
}

/** Aplica a validade em todas as fontes e descarta as vazias. */
function pruneAll(bySource: Record<string, RecentSearch[]>, now: number) {
    const out: Record<string, RecentSearch[]> = {};
    for (const [id, list] of Object.entries(bySource)) {
        const kept = pruneRecent(list, now);
        if (kept.length) out[id] = kept;
    }
    return out;
}

export const useRecentSearches = create<RecentState>()(
    persist(
        (set, get) => ({
            add: (sourceId, item) => {
                const now = Date.now();
                const all = pruneAll(get().bySource, now);
                set({ bySource: { ...all, [sourceId]: addRecent(all[sourceId] || [], item, now) } });
            },
            bySource: {},
            clear: (sourceId) => {
                const { [sourceId]: _gone, ...rest } = get().bySource;
                set({ bySource: rest });
            },
            forgetSource: (sourceId) => get().clear(sourceId),
            remove: (sourceId, item) => {
                const list = removeRecent(get().bySource[sourceId] || [], item);
                const { [sourceId]: _gone, ...rest } = get().bySource;
                set({ bySource: list.length ? { ...rest, [sourceId]: list } : rest });
            },
        }),
        {
            merge: (persisted, current) => ({ ...current, bySource: pruneAll((persisted as Partial<RecentState>)?.bySource || {}, Date.now()) }),
            name: 'criol_recent_searches',
            partialize: ({ bySource }) => ({ bySource }),
            version: 1,
        },
    ),
);

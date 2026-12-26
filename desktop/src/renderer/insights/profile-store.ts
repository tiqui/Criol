import { createStore, getMany, setMany, type UseStore } from 'idb-keyval';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { imageFileToDataUrl, MB } from '@/lib/images';

import type { RankedItem } from './listening-stats';

/** Perfil (nome, bio, foto, cor) e resumos mensais. Mesmo formato do Crify 1.x ("crify_profile", migrado para "criol_profile"). */

export interface MonthlyRecap {
    activeDays: number;
    busiestDay: null | { day: string; ms: number };
    byDay: Record<string, number>;
    byHour: number[];
    favoriteDaypart: null | string;
    generatedAt: number;
    month: string;
    newArtists: number;
    plays: number;
    previousTotalMs: null | number;
    serverId: null | string;
    topAlbums: RankedItem[];
    topArtists: RankedItem[];
    topGenres: RankedItem[];
    topSongs: RankedItem[];
    totalMs: number;
    uniqueArtists: number;
    uniqueGenres: number;
    uniqueSongs: number;
}

export const PROFILE_ACCENTS = ['#7c5cff', '#1db954', '#ff4fb1', '#ff8a3d', '#2fb8ff', '#ffd23f', '#e2453c', '#14b8a6'];

interface ProfileState {
    accent: string;
    /** Foto em data URL (JPEG 512×512 ou GIF). Fica no IndexedDB, não no localStorage. */
    avatar: null | string;
    /** Banner do topo do perfil em data URL (JPEG 1500×500 ou GIF). Também no IndexedDB. */
    banner: null | string;
    bio: string;
    createdAt: number;
    displayName: string;
    pinnedBadge: null | string;
    recaps: Record<string, MonthlyRecap>;
    seenRecaps: string[];
    update: (data: Partial<Omit<ProfileState, 'markRecapSeen' | 'recaps' | 'saveRecap' | 'seenRecaps' | 'update'>>) => void;
    saveRecap: (recap: MonthlyRecap) => void;
    markRecapSeen: (month: string) => void;
}

export const useProfile = create<ProfileState>()(
    persist(
        (set) => ({
            accent: PROFILE_ACCENTS[0],
            avatar: null,
            banner: null,
            bio: '',
            createdAt: Date.now(),
            displayName: '',
            markRecapSeen: (month) => set((s) => (s.seenRecaps.includes(month) ? s : { seenRecaps: [...s.seenRecaps, month] })),
            pinnedBadge: null,
            recaps: {},
            saveRecap: (recap) => set((s) => ({ recaps: { ...s.recaps, [recap.month]: recap } })),
            seenRecaps: [],
            update: (data) => set(data),
        }),
        {
            name: 'criol_profile',
            // Foto e banner (podem ser GIFs de alguns MB) ficam no IndexedDB: ver loadProfileImages.
            partialize: ({ accent, bio, createdAt, displayName, pinnedBadge, recaps, seenRecaps }) => ({
                accent, bio, createdAt, displayName, pinnedBadge, recaps, seenRecaps,
            }),
            version: 1,
        },
    ),
);

export const AVATAR_GIF_MAX = 2 * MB;
export const BANNER_GIF_MAX = 4 * MB;

/** Foto do perfil: 512×512 recortada no centro, ou o GIF como veio. */
export const imageToAvatar = (file: Blob) => imageFileToDataUrl(file, { height: 512, maxGifBytes: AVATAR_GIF_MAX, width: 512 });

/** Banner do perfil: 1500×500 recortado no centro, ou o GIF como veio. */
export const imageToBanner = (file: Blob) => imageFileToDataUrl(file, { height: 500, maxGifBytes: BANNER_GIF_MAX, quality: 0.85, width: 1500 });

const IMAGE_KEYS = ['avatar', 'banner'] as const;
let imageDb: UseStore | undefined;
const imageStore = () => (imageDb ??= createStore('criol-profile-images', 'images'));

/**
 * Carrega foto e banner do IndexedDB (antes de o app abrir) e passa a gravar lá cada mudança.
 * A foto de versões antigas, que ficava no localStorage, vem junto na primeira vez.
 */
export async function loadProfileImages() {
    try {
        const saved = await getMany<null | string | undefined>([...IMAGE_KEYS], imageStore());
        const state = useProfile.getState();
        const patch: Partial<Pick<ProfileState, 'avatar' | 'banner'>> = {};
        IMAGE_KEYS.forEach((key, i) => {
            if (saved[i] !== undefined) patch[key] = saved[i];
        });
        if (Object.keys(patch).length) useProfile.setState(patch);
        else await setMany(IMAGE_KEYS.map((key) => [key, state[key]]), imageStore());
    } catch {
        /* sem IndexedDB: fica só na memória */
    }
    useProfile.subscribe((s, prev) => {
        const changed = IMAGE_KEYS.filter((key) => s[key] !== prev[key]);
        if (changed.length) void setMany(changed.map((key) => [key, s[key]]), imageStore()).catch(() => undefined);
    });
}

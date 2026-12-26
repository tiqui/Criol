import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import type { CloseAction } from '@shared/desktop';

export type SongSort = 'added' | 'album' | 'artist' | 'duration' | 'plays' | 'title' | 'year';
export type AlbumSort = 'added' | 'artist' | 'name' | 'plays' | 'random' | 'year';
export type ArtistSort = 'albums' | 'name' | 'plays' | 'songs';
export type Language = 'en' | 'pt-BR' | 'system';

export interface Settings {
    themeId: string;
    /** Claro das 6h às 18h e escuro à noite (styles/daylight.ts). */
    themeFollowsDay: boolean;
    /** Cor de destaque personalizada; null = cor do tema. */
    accent: null | string;
    language: Language;
    /** Fundo do player em tela cheia com a capa desfocada. */
    playerBlur: boolean;
    /** Cabeçalhos de álbum/artista na cor da capa. */
    coverColors: boolean;
    skipBackSeconds: number;
    skipForwardSeconds: number;
    showRatings: boolean;
    resumeQueue: boolean;
    /** App desktop: o que o X da janela faz. */
    closeAction: CloseAction;
    albumsAsGrid: boolean;
    songSort: SongSort;
    songSortDesc: boolean;
    albumSort: AlbumSort;
    albumSortDesc: boolean;
    artistSort: ArtistSort;
    // Auto DJ
    autoDjEnabled: boolean;
    autoDjMode: 'albums' | 'songs';
    autoDjStrategy: 'random' | 'similar';
    autoDjCount: number;
    autoDjTiming: number;
    autoDjAllowDuplicates: boolean;
    // Letras
    lyricsFolders: string[];
    lyricsOnline: boolean;
    lyricsFontSize: number;
    // Histórico
    recordHistory: boolean;
    scrobble: boolean;
    // Layout
    sidebarCollapsed: boolean;
    sidePanel: 'lyrics' | 'none' | 'queue';
    sidePanelWidth: number;
    showExplore: boolean;
    // Atualizações
    /** Avisar de versão nova (saudação da tela inicial e bolinha em Configurações > Sobre). */
    updateNotices: boolean;
    // Som
    /** Volume igual entre as músicas: desligado, pelo ganho da faixa ou do álbum. */
    replayGainMode: 'album' | 'off' | 'track';
    /** Ajuste somado ao ganho das tags, em dB. */
    replayGainPreamp: number;
    /** Ganho das músicas sem tag de ReplayGain, em dB. */
    replayGainFallback: number;
    /** Não deixar o ganho passar do pico da música (evita distorção). */
    replayGainClip: boolean;
    /** Transição suave: a próxima música entra enquanto a atual some. */
    crossfadeEnabled: boolean;
    crossfadeSeconds: number;
    crossfadeCurve: 'equalPower' | 'linear';
    /** Faixas seguidas do mesmo álbum tocam emendadas, sem transição. */
    crossfadeSkipAlbums: boolean;
    eqEnabled: boolean;
    /** Ganho de cada faixa do equalizador, em dB (EQ_FREQUENCIES). */
    eqBands: number[];
    eqPreamp: number;
    eqPreset: string;
}

export const DEFAULT_SETTINGS: Settings = {
    accent: null,
    albumSort: 'name',
    albumSortDesc: false,
    albumsAsGrid: true,
    artistSort: 'name',
    autoDjAllowDuplicates: false,
    autoDjCount: 5,
    autoDjEnabled: false,
    autoDjMode: 'songs',
    autoDjStrategy: 'similar',
    autoDjTiming: 1,
    closeAction: 'ask',
    coverColors: true,
    crossfadeCurve: 'equalPower',
    crossfadeEnabled: false,
    crossfadeSeconds: 6,
    crossfadeSkipAlbums: true,
    eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    eqEnabled: false,
    eqPreamp: 0,
    eqPreset: 'flat',
    language: 'system',
    lyricsFolders: [],
    lyricsFontSize: 26,
    lyricsOnline: true,
    playerBlur: true,
    recordHistory: true,
    replayGainClip: true,
    replayGainFallback: 0,
    replayGainMode: 'off',
    replayGainPreamp: 0,
    resumeQueue: true,
    scrobble: true,
    showExplore: true,
    showRatings: true,
    sidebarCollapsed: false,
    sidePanel: 'none',
    sidePanelWidth: 360,
    skipBackSeconds: 10,
    skipForwardSeconds: 30,
    songSort: 'title',
    songSortDesc: false,
    themeFollowsDay: false,
    themeId: 'default-dark',
    updateNotices: true,
};

interface SettingsStore extends Settings {
    set: (patch: Partial<Settings>) => void;
    reset: () => void;
}

export const useSettings = create<SettingsStore>()(
    persist(
        (set) => ({
            ...DEFAULT_SETTINGS,
            reset: () => set({ ...DEFAULT_SETTINGS }),
            set: (patch) => set(patch),
        }),
        {
            merge: (persisted, current) => ({ ...current, ...(persisted as Partial<Settings>) }),
            name: 'criol_settings_v2',
            partialize: ({ reset: _r, set: _s, ...rest }) => rest,
            version: 1,
        },
    ),
);

export const settings = () => useSettings.getState();

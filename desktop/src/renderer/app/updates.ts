/**
 * Procura versão nova nas releases do GitHub e guarda o que achou.
 *
 * Com os avisos ligados (Configurações > Sobre), confere ao abrir e a cada poucas horas; a tela
 * inicial alterna a saudação com o aviso e o "Sobre" ganha uma bolinha. Desligados, só confere
 * quando a pessoa pede em Sobre.
 */
import { create } from 'zustand';

import { type InstallInfo, newerReleases, parseReleases, pickAsset, type Release, RELEASES_API } from '@shared/updates';

import { settings, useSettings } from '@/settings/store';

const CACHE_KEY = 'criol_updates';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 8 * 1000;

interface UpdateState {
    current: string;
    /** Versões mais novas que a atual (a primeira é a mais nova). */
    available: Release[];
    checking: boolean;
    checkedAt: number;
    error: null | string;
    install: InstallInfo | null;
    /** Baixando o instalador: bytes recebidos e total. */
    download: null | { received: number; total: number };
}

export const useUpdates = create<UpdateState>(() => ({
    available: [],
    checkedAt: 0,
    checking: false,
    current: __CRIOL_VERSION__,
    download: null,
    error: null,
    install: null,
}));

/** Tem versão nova e os avisos estão ligados. */
export const useUpdateNotice = () => {
    const enabled = useSettings((s) => s.updateNotices);
    const latest = useUpdates((s) => s.available[0]);
    return enabled && latest ? latest : null;
};

const saveCache = (releases: Release[], checkedAt: number) => {
    try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ checkedAt, releases: releases.slice(0, 10) }));
    } catch {
        /* armazenamento cheio */
    }
};

const readCache = (): null | { checkedAt: number; releases: Release[] } => {
    try {
        return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') as null | { checkedAt: number; releases: Release[] };
    } catch {
        return null;
    }
};

export async function checkForUpdates(): Promise<void> {
    if (useUpdates.getState().checking) return;
    useUpdates.setState({ checking: true, error: null });
    try {
        const response = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
        if (!response.ok) throw new Error(`O GitHub respondeu ${response.status}`);
        const releases = parseReleases(await response.json());
        const checkedAt = Date.now();
        saveCache(releases, checkedAt);
        useUpdates.setState({ available: newerReleases(releases, useUpdates.getState().current), checkedAt });
    } catch (error) {
        useUpdates.setState({ error: error instanceof Error ? error.message : String(error) });
    } finally {
        useUpdates.setState({ checking: false });
    }
}

/** Arquivo que atualiza este app sozinho (null = abrir a página da release). */
export function updateAsset(release: Release) {
    const install = useUpdates.getState().install;
    return install ? pickAsset(release, install) : null;
}

export async function installUpdate(release: Release) {
    const desktop = window.criolDesktop;
    const asset = updateAsset(release);
    if (!desktop || !asset) return;
    useUpdates.setState({ download: { received: 0, total: asset.size } });
    const stop = desktop.onUpdateProgress((received, total) => useUpdates.setState({ download: { received, total: total || asset.size } }));
    try {
        await desktop.installUpdate(asset.url);
    } finally {
        stop();
        useUpdates.setState({ download: null });
    }
}

export function startUpdateChecks() {
    const desktop = window.criolDesktop;
    void (async () => {
        if (desktop) {
            const [info, install] = await Promise.all([desktop.appInfo(), desktop.installInfo().catch(() => null)]);
            useUpdates.setState({ current: info.version, install });
        }
        // O que achou da última vez aparece na hora; a conferência nova vem depois.
        const cached = readCache();
        if (cached) useUpdates.setState({ available: newerReleases(cached.releases, useUpdates.getState().current), checkedAt: cached.checkedAt });
        const due = () => settings().updateNotices && Date.now() - useUpdates.getState().checkedAt > CHECK_EVERY_MS;
        setTimeout(() => due() && void checkForUpdates(), FIRST_CHECK_MS);
        setInterval(() => due() && void checkForUpdates(), 30 * 60 * 1000);
        // Ligou os avisos agora: confere sem esperar.
        useSettings.subscribe((s, prev) => {
            if (s.updateNotices && !prev.updateNotices && due()) void checkForUpdates();
        });
    })();
}

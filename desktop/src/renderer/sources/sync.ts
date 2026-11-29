/**
 * Sincronização da versão web (Docker): perfil, histórico, configurações e fila ficam guardados
 * no próprio servidor do Criol, ligados à conta do servidor de música (Navidrome/Subsonic ou
 * Jellyfin). Assim, entrar por outro navegador, aparelho ou endereço traz tudo de volta depois do
 * login, em vez de começar do zero. O servidor confere o login com o servidor de música a cada
 * pedido; a senha nunca é enviada nem guardada (no Subsonic vai o mesmo token+salt de sempre).
 *
 * - Configurações, perfil e fila: o mais novo ganha (cada lado guarda quando mudou por último).
 *   Na primeira vez num navegador, o perfil daqui é juntado ao do servidor, sem apagar nada.
 * - Histórico: só acrescenta. Escutas iguais (mesmo id, ou mesma música com até 90 s de
 *   diferença) não se repetem.
 *
 * Só roda na versão web servida pelo Docker com CRIOL_SERVER_URL (config.js com sync: true).
 */
import { applyListeningMerge, type ListenEntry, loadListeningHistory, useListening } from '@/insights/listening-db';
import { mergeHistory, parseEntry } from '@/insights/profile-backup';
import { type MonthlyRecap, useProfile } from '@/insights/profile-store';
import { useLibrary } from '@/library/store';
import { queueKey, restoreQueue, usePlayer } from '@/player/store';
import { DEFAULT_SETTINGS, type Settings, useSettings } from '@/settings/store';

import { getActiveConfig, useSources } from './store';
import type { SourceConfig } from './types';

type DocName = 'profile' | 'queue' | 'settings';
interface Doc<T = unknown> {
    updatedAt: number;
    data: null | T;
}

const PUSH_DELAY_MS = 1500;
const PULL_EVERY_MS = 3 * 60 * 1000;
const QUEUE_CHECK_MS = 15 * 1000;
const HISTORY_CHUNK = 2000;

const syncEnabled = () => (window as unknown as { CRIOL_CONFIG?: { sync?: boolean } }).CRIOL_CONFIG?.sync === true;

/** Cabeçalhos com o login do servidor de música (o mesmo que o app já usa). */
function authHeaders(config: SourceConfig, url: string): null | Record<string, string> {
    if (config.type === 'subsonic' && config.username && config.subsonic) {
        return { 'X-Criol-Salt': config.subsonic.salt, 'X-Criol-Server': url, 'X-Criol-Token': config.subsonic.token, 'X-Criol-User': config.username };
    }
    if (config.type === 'jellyfin' && config.jellyfin?.token) return { 'X-Criol-Jellyfin': config.jellyfin.token, 'X-Criol-Server': url };
    return null;
}

const PROFILE_KEYS = ['accent', 'avatar', 'bio', 'createdAt', 'displayName', 'pinnedBadge', 'recaps', 'seenRecaps'] as const;
type ProfileData = Pick<ReturnType<typeof useProfile.getState>, (typeof PROFILE_KEYS)[number]>;

const profileData = (): ProfileData => {
    const s = useProfile.getState();
    return Object.fromEntries(PROFILE_KEYS.map((k) => [k, s[k]])) as ProfileData;
};

const settingsData = (): Settings => {
    const s = useSettings.getState();
    return Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map((k) => [k, s[k as keyof Settings]])) as unknown as Settings;
};

/**
 * Primeira vez neste navegador: o perfil do servidor é a base e o daqui completa o que estiver
 * vazio; resumos mensais dos dois lados ficam (o mais completo de cada mês).
 */
function joinProfiles(server: ProfileData, local: ProfileData): ProfileData {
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

class SyncSession {
    private stopped = false;
    private applying = false;
    private url: string;
    private readonly metaKey: string;
    private meta: Record<DocName, number>;
    private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
    private readonly cleanups: (() => void)[] = [];
    private onServer = new Set<string>();
    private lastQueue: null | string = null;

    constructor(private readonly config: SourceConfig) {
        this.url = config.url || '';
        this.metaKey = `criol_sync_${config.id}`;
        this.meta = { profile: 0, queue: 0, settings: 0 };
        try {
            this.meta = { ...this.meta, ...(JSON.parse(localStorage.getItem(this.metaKey) || '{}') as Partial<Record<DocName, number>>) };
        } catch {
            /* sem marcas: primeira vez */
        }
    }

    private saveMeta() {
        try {
            localStorage.setItem(this.metaKey, JSON.stringify(this.meta));
        } catch {
            /* armazenamento cheio */
        }
    }

    /** Pedido ao servidor do Criol; tenta o endereço alternativo se o principal não for aceito. */
    private async request<T>(path: string, init: RequestInit = {}): Promise<null | T> {
        const urls = [this.url, ...[this.config.url, this.config.fallbackUrl].filter((u): u is string => Boolean(u) && u !== this.url)];
        for (const url of urls) {
            const headers = authHeaders(this.config, url);
            if (!headers) return null;
            const response = await fetch(`./api/sync/${path}`, {
                ...init,
                headers: { ...headers, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
            }).catch(() => null);
            if (!response) return null;
            if (response.status === 401) continue;
            if (!response.ok) return null;
            this.url = url;
            return (await response.json()) as T;
        }
        // Login não confere com o servidor configurado no Docker: desliga sem atrapalhar.
        this.stop();
        return null;
    }

    async start() {
        await loadListeningHistory();
        if (this.stopped) return;
        await this.pull();
        if (this.stopped) return;

        // Mudanças daqui vão para o servidor (o mais novo ganha).
        const watch = (name: DocName) => () => {
            if (this.applying) return;
            this.meta[name] = Date.now();
            this.saveMeta();
            this.schedule(name, () => this.push(name));
        };
        this.cleanups.push(useSettings.subscribe(watch('settings')));
        this.cleanups.push(useProfile.subscribe(watch('profile')));
        this.cleanups.push(useListening.subscribe(() => this.schedule('history', () => this.pushHistory())));

        // A fila é salva no localStorage pelo player; confere de tempos em tempos se mudou.
        this.lastQueue = localStorage.getItem(queueKey(this.config.id));
        const queueTimer = setInterval(() => {
            const current = localStorage.getItem(queueKey(this.config.id));
            if (current === this.lastQueue || this.applying) return;
            this.lastQueue = current;
            this.meta.queue = Date.now();
            this.saveMeta();
            void this.push('queue');
        }, QUEUE_CHECK_MS);
        const pullTimer = setInterval(() => void this.pull(), PULL_EVERY_MS);
        const onVisible = () => document.visibilityState === 'visible' && void this.pull();
        document.addEventListener('visibilitychange', onVisible);
        this.cleanups.push(() => {
            clearInterval(queueTimer);
            clearInterval(pullTimer);
            document.removeEventListener('visibilitychange', onVisible);
        });
    }

    stop() {
        this.stopped = true;
        this.cleanups.splice(0).forEach((fn) => fn());
        this.timers.forEach((t) => clearTimeout(t));
        this.timers.clear();
    }

    private schedule(key: string, task: () => Promise<void>) {
        clearTimeout(this.timers.get(key));
        this.timers.set(key, setTimeout(() => void task(), PUSH_DELAY_MS));
    }

    /** Traz o que mudou em outro navegador/aparelho e manda o que só existe aqui. */
    async pull() {
        if (this.stopped) return;
        for (const name of ['settings', 'profile', 'queue'] as DocName[]) await this.pullDoc(name);
        await this.syncHistory();
    }

    private localData(name: DocName): unknown {
        if (name === 'settings') return settingsData();
        if (name === 'profile') return profileData();
        try {
            return JSON.parse(localStorage.getItem(queueKey(this.config.id)) || 'null') as unknown;
        } catch {
            return null;
        }
    }

    private async push(name: DocName) {
        const data = this.localData(name);
        if (name === 'queue' && !data) return;
        const doc = await this.request<Doc>(name, { body: JSON.stringify({ data, updatedAt: this.meta[name] || Date.now() }), method: 'PUT' });
        // O servidor tinha algo mais novo (outro aparelho mudou ao mesmo tempo): fica o dele.
        if (doc && doc.updatedAt > this.meta[name] && doc.data) this.apply(name, doc);
    }

    private async pullDoc(name: DocName) {
        const doc = await this.request<Doc>(name);
        if (!doc || this.stopped) return;
        const local = this.meta[name];
        if (doc.data && doc.updatedAt > local) {
            if (name === 'profile' && local === 0) {
                // Primeira vez aqui: junta os dois perfis e manda o resultado.
                this.applying = true;
                useProfile.setState(joinProfiles(doc.data as ProfileData, profileData()));
                this.applying = false;
                this.meta.profile = Date.now();
                this.saveMeta();
                await this.push('profile');
                return;
            }
            this.apply(name, doc);
        } else if (local > doc.updatedAt || (!doc.data && local === 0)) {
            if (!local) {
                this.meta[name] = Date.now();
                this.saveMeta();
            }
            await this.push(name);
        }
    }

    private apply(name: DocName, doc: Doc) {
        this.applying = true;
        try {
            if (name === 'settings') useSettings.setState(doc.data as Partial<Settings>);
            else if (name === 'profile') useProfile.setState(doc.data as ProfileData);
            else {
                const text = JSON.stringify({ ...(doc.data as object), sourceId: this.config.id });
                localStorage.setItem(queueKey(this.config.id), text);
                this.lastQueue = text;
                // Continua de onde parou no outro aparelho, se nada estiver tocando aqui.
                const status = usePlayer.getState().status;
                const { loaded, sourceId } = useLibrary.getState();
                if (loaded && sourceId === this.config.id && status !== 'playing' && status !== 'loading') restoreQueue(this.config.id);
            }
            this.meta[name] = doc.updatedAt;
            this.saveMeta();
        } finally {
            this.applying = false;
        }
    }

    /** Junta o histórico do servidor ao daqui e manda as escutas que o servidor ainda não tem. */
    private async syncHistory() {
        const body = await this.request<{ entries: unknown[] }>('history');
        if (!body || this.stopped) return;
        // Tudo ali é desta conta: liga as escutas a esta fonte (o id da fonte muda de navegador).
        const remote = body.entries
            .map((e) => parseEntry(e, this.config.id))
            .filter((e): e is ListenEntry => Boolean(e))
            .map((e) => ({ ...e, serverId: this.config.id }));
        this.onServer = new Set(remote.map((e) => e.id));
        const merge = mergeHistory(useListening.getState().entries, remote);
        await applyListeningMerge(merge);
        merge.fresh.forEach((e) => this.onServer.add(e.id));
        await this.pushHistory();
    }

    private async pushHistory() {
        const pending = useListening.getState().entries.filter((e) => e.serverId === this.config.id && !this.onServer.has(e.id));
        for (let i = 0; i < pending.length && !this.stopped; i += HISTORY_CHUNK) {
            const chunk = pending.slice(i, i + HISTORY_CHUNK);
            const done = await this.request<{ added: number }>('history', { body: JSON.stringify({ entries: chunk }), method: 'POST' });
            if (!done) return;
            chunk.forEach((e) => this.onServer.add(e.id));
        }
    }
}

let session: null | SyncSession = null;

/** Liga a sincronização para a fonte ativa (servidor de música) e troca junto com ela. */
export function startServerSync() {
    if (!syncEnabled()) return;
    let currentKey = '';
    const update = () => {
        const config = getActiveConfig();
        const key = config && authHeaders(config, config.url || '') ? `${config.id}|${config.username}|${config.subsonic?.token}|${config.jellyfin?.token}` : '';
        if (key === currentKey) return;
        currentKey = key;
        session?.stop();
        session = null;
        if (config && key) {
            session = new SyncSession(config);
            void session.start();
        }
    };
    update();
    useSources.subscribe(update);
}

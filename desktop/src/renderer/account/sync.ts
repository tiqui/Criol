/**
 * Sincronização da conta (versão web com contas): perfil, configurações, fila, servidores de
 * música e histórico ficam no servidor do Criol e vêm para qualquer navegador em que a conta entrar.
 *
 * - Perfil, configurações, fila e servidores: o mais novo ganha (cada lado guarda quando mudou).
 *   Quando a pessoa escolheu juntar os dados que o navegador tinha antes das contas, o perfil é
 *   juntado (o que estiver vazio é completado) e os servidores dos dois lados ficam.
 * - Histórico: só acrescenta; escutas iguais não se repetem.
 * - Pastas locais escolhidas no navegador ficam só nele (em outro navegador não abririam). A pasta
 *   do servidor do Criol vai para a conta, com favoritos, avaliações, contagens e playlists dela.
 */
import { applyListeningMerge, type ListenEntry, loadListeningHistory, useListening } from '@/insights/listening-db';
import { mergeHistory, parseEntry } from '@/insights/profile-backup';
import { useProfile } from '@/insights/profile-store';
import { onUserEdited, replaceUserData, useLibrary, type UserData, userDataFor } from '@/library/store';
import { queueKey, restoreQueue, usePlayer } from '@/player/store';
import { DEFAULT_SETTINGS, type Settings, useSettings } from '@/settings/store';
import { useSources } from '@/sources/store';
import type { SourceConfig } from '@/sources/types';

import { api, ApiError, currentAccount } from './api';
import { joinProfiles, joinSources, joinUserData, PROFILE_KEYS, type ProfileData, type SourcesData } from './join';
import { ADOPT_KEY } from './local-data';

/** `userdata-<fonte>`: favoritos, avaliações, contagens e playlists da pasta do servidor. */
type DocName = 'profile' | 'queue' | 'settings' | 'sources' | `userdata-${string}`;
const DOC_NAMES: DocName[] = ['sources', 'settings', 'profile', 'queue'];
const USERDATA = 'userdata-';

interface Doc<T = unknown> {
    updatedAt: number;
    data: null | T;
}

interface QueueData {
    sourceId: string;
    [key: string]: unknown;
}

const PUSH_DELAY_MS = 1500;
const PULL_EVERY_MS = 3 * 60 * 1000;
const QUEUE_CHECK_MS = 15 * 1000;
const HISTORY_CHUNK = 2000;

const profileData = (): ProfileData => {
    const s = useProfile.getState();
    return Object.fromEntries(PROFILE_KEYS.map((k) => [k, s[k]])) as ProfileData;
};

const settingsData = (): Settings => {
    const s = useSettings.getState();
    return Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map((k) => [k, s[k as keyof Settings]])) as unknown as Settings;
};

/** Pasta escolhida neste navegador: não vai para a conta (a pasta do servidor do Criol vai). */
const browserOnly = (s: SourceConfig) => s.type === 'local' && !s.serverFolder && !window.criolDesktop;

/** Documento com os dados da pessoa na fonte aberta, quando ela é a pasta do servidor. */
const userDocName = (): DocName | null => {
    const { activeId, sources } = useSources.getState();
    return sources.find((s) => s.id === activeId)?.serverFolder ? `${USERDATA}${activeId}` : null;
};

const sourcesData = (): SourcesData => {
    const { activeId, sources } = useSources.getState();
    const shared = sources.filter((s) => !browserOnly(s));
    return { activeId: shared.some((s) => s.id === activeId) ? activeId : null, sources: shared };
};

class AccountSync {
    private stopped = false;
    private applying = false;
    private readonly metaKey: string;
    private meta: Record<string, number> = { profile: 0, queue: 0, settings: 0, sources: 0 };
    private adopt: boolean;
    private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
    private readonly cleanups: (() => void)[] = [];
    private onServer = new Set<string>();
    private lastQueue: null | string = null;

    constructor(userId: string) {
        this.metaKey = `criol_sync_account_${userId}`;
        try {
            this.meta = { ...this.meta, ...(JSON.parse(localStorage.getItem(this.metaKey) || '{}') as Record<string, number>) };
            this.adopt = localStorage.getItem(ADOPT_KEY) === '1';
        } catch {
            this.adopt = false;
        }
    }

    private saveMeta() {
        try {
            localStorage.setItem(this.metaKey, JSON.stringify(this.meta));
        } catch {
            /* armazenamento cheio */
        }
    }

    private async request<T>(path: string, method = 'GET', body?: unknown): Promise<null | T> {
        try {
            return await api<T>(`sync/${path}`, method, body);
        } catch (error) {
            // A sessão acabou (saiu em outro lugar ou a senha mudou): volta para a tela de entrada.
            if (error instanceof ApiError && error.status === 401) {
                this.stop();
                window.location.reload();
            }
            return null;
        }
    }

    /** Antes de o app abrir: servidores, configurações, perfil, fila e os dados da pasta do servidor. */
    async pullDocs() {
        for (const name of DOC_NAMES) {
            if (this.stopped) return;
            await this.pullDoc(name);
        }
        // Depois de "sources": só agora se sabe qual é a fonte aberta.
        const userDoc = userDocName();
        if (userDoc && !this.stopped) await this.pullDoc(userDoc);
    }

    /** Com o app aberto: histórico e, daí em diante, cada mudança vai para o servidor. */
    async start() {
        await loadListeningHistory();
        if (this.stopped) return;
        await this.syncHistory();
        if (this.stopped) return;
        if (this.adopt) {
            this.adopt = false;
            try {
                localStorage.removeItem(ADOPT_KEY);
            } catch {
                /* ignora */
            }
        }

        const watch = (name: DocName) => () => {
            if (this.applying) return;
            this.meta[name] = Date.now();
            this.saveMeta();
            this.schedule(name, () => this.push(name));
        };
        this.cleanups.push(useSettings.subscribe(watch('settings')));
        this.cleanups.push(useProfile.subscribe(watch('profile')));
        this.cleanups.push(useSources.subscribe(watch('sources')));
        this.cleanups.push(useListening.subscribe(() => this.schedule('history', () => this.pushHistory())));
        // Favoritos, avaliações, contagens e playlists da pasta do servidor (só o que a pessoa muda).
        this.cleanups.push(
            onUserEdited((sourceId) => {
                const name: DocName = `${USERDATA}${sourceId}`;
                if (name !== userDocName()) return;
                this.meta[name] = Date.now();
                this.saveMeta();
                this.schedule(name, () => this.push(name));
            }),
        );
        // Abriu a pasta do servidor agora: traz os dados dela.
        this.cleanups.push(
            useSources.subscribe((s, prev) => {
                const userDoc = userDocName();
                if (s.activeId !== prev.activeId && userDoc) void this.pullDoc(userDoc);
            }),
        );
        // Perfil ainda sem nome: começa com o nome da conta.
        const account = currentAccount();
        if (account && !useProfile.getState().displayName.trim()) useProfile.setState({ displayName: account.name });

        // A fila é salva no localStorage pelo player; confere de tempos em tempos se mudou.
        this.lastQueue = this.queueText();
        const queueTimer = setInterval(() => {
            const current = this.queueText();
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

    private queueText() {
        const { activeId } = useSources.getState();
        try {
            return activeId ? localStorage.getItem(queueKey(activeId)) : null;
        } catch {
            return null;
        }
    }

    async pull() {
        if (this.stopped) return;
        await this.pullDocs();
        await this.syncHistory();
    }

    private async localData(name: DocName): Promise<unknown> {
        if (name.startsWith(USERDATA)) return userDataFor(name.slice(USERDATA.length));
        if (name === 'settings') return settingsData();
        if (name === 'profile') return profileData();
        if (name === 'sources') return sourcesData();
        try {
            return JSON.parse(this.queueText() || 'null') as unknown;
        } catch {
            return null;
        }
    }

    private async push(name: DocName) {
        const data = await this.localData(name);
        if (name === 'queue' && !data) return;
        const doc = await this.request<Doc>(name, 'PUT', { data, updatedAt: this.meta[name] || Date.now() });
        // O servidor tinha algo mais novo (outro aparelho mudou ao mesmo tempo): fica o dele.
        if (doc && doc.updatedAt > this.meta[name] && doc.data) this.apply(name, doc.data, doc.updatedAt);
    }

    private async pullDoc(name: DocName) {
        const doc = await this.request<Doc>(name);
        if (!doc || this.stopped) return;
        const local = this.meta[name];
        if (doc.data && doc.updatedAt > local) {
            if (this.adopt && local === 0 && (name === 'profile' || name === 'sources' || name.startsWith(USERDATA))) {
                // Dados deste navegador de antes das contas: junta com os da conta e manda o resultado.
                const joined =
                    name === 'profile'
                        ? joinProfiles(doc.data as ProfileData, profileData())
                        : name === 'sources'
                          ? joinSources(doc.data as SourcesData, sourcesData())
                          : joinUserData(doc.data as UserData, (await this.localData(name)) as UserData);
                this.apply(name, joined, Date.now());
                await this.push(name);
                return;
            }
            this.apply(name, doc.data, doc.updatedAt);
        } else if (local > doc.updatedAt || (!doc.data && local === 0)) {
            if (!local) {
                this.meta[name] = Date.now();
                this.saveMeta();
            }
            await this.push(name);
        }
    }

    private apply(name: DocName, data: unknown, updatedAt: number) {
        this.applying = true;
        try {
            if (name.startsWith(USERDATA)) void replaceUserData(name.slice(USERDATA.length), data as UserData);
            else if (name === 'settings') useSettings.setState(data as Partial<Settings>);
            else if (name === 'profile') useProfile.setState(data as ProfileData);
            else if (name === 'sources') {
                const incoming = data as SourcesData;
                const { activeId, sources } = useSources.getState();
                const mine = sources.filter(browserOnly);
                const all = [...incoming.sources, ...mine];
                // A fonte em uso fica a deste navegador, se ela ainda existir.
                const active = all.some((s) => s.id === activeId) ? activeId : incoming.activeId || all[0]?.id || null;
                useSources.setState({ activeId: active, sources: all });
            } else {
                const queue = data as QueueData;
                if (queue?.sourceId) {
                    const text = JSON.stringify(queue);
                    localStorage.setItem(queueKey(queue.sourceId), text);
                    if (queue.sourceId === useSources.getState().activeId) this.lastQueue = text;
                    // Continua de onde parou no outro aparelho, se nada estiver tocando aqui.
                    const status = usePlayer.getState().status;
                    const { loaded, sourceId } = useLibrary.getState();
                    if (loaded && sourceId === queue.sourceId && status !== 'playing' && status !== 'loading') restoreQueue(queue.sourceId);
                }
            }
            this.meta[name] = updatedAt;
            this.saveMeta();
        } finally {
            this.applying = false;
        }
    }

    /** Escuta de uma fonte que não existe aqui com uma música da biblioteca atual: passa para a fonte atual. */
    private remap(e: ListenEntry): ListenEntry {
        const known = useSources.getState().sources;
        if (known.some((s) => s.id === e.serverId)) return e;
        const { library, sourceId } = useLibrary.getState();
        return sourceId && library.songsById.has(e.songId) ? { ...e, serverId: sourceId } : e;
    }

    private async syncHistory() {
        const body = await this.request<{ entries: unknown[] }>('history');
        if (!body || this.stopped) return;
        const remote = body.entries
            .map((e) => parseEntry(e, ''))
            .filter((e): e is ListenEntry => Boolean(e))
            .map((e) => this.remap(e));
        this.onServer = new Set(remote.map((e) => e.id));
        const merge = mergeHistory(useListening.getState().entries, remote);
        await applyListeningMerge(merge);
        merge.fresh.forEach((e) => this.onServer.add(e.id));
        await this.pushHistory();
    }

    private async pushHistory() {
        const pending = useListening.getState().entries.filter((e) => !this.onServer.has(e.id));
        for (let i = 0; i < pending.length && !this.stopped; i += HISTORY_CHUNK) {
            const chunk = pending.slice(i, i + HISTORY_CHUNK);
            const done = await this.request<{ added: number }>('history', 'POST', { entries: chunk });
            if (!done) return;
            chunk.forEach((e) => this.onServer.add(e.id));
        }
    }
}

let session: AccountSync | null = null;

/** Antes de o app abrir: traz servidores, configurações, perfil e fila da conta. */
export async function prepareAccountSync() {
    const user = currentAccount();
    if (!user || session) return;
    session = new AccountSync(user.id);
    await session.pullDocs();
}

/** Com o app aberto: histórico e acompanhamento das mudanças (versão web com contas). */
export function startAccountSync() {
    void session?.start();
}

export function stopAccountSync() {
    session?.stop();
    session = null;
}

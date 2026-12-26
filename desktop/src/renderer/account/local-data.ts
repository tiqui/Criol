/**
 * Dados do Criol guardados neste navegador e de que conta eles são. Quando outra conta entra no
 * mesmo navegador, eles são limpos (a conta traz os seus do servidor); quando o navegador tinha
 * dados de antes das contas existirem, a pessoa escolhe se junta à conta dela ou começa limpo.
 */
import { createStore, entries } from 'idb-keyval';

const OWNER_KEY = 'criol_account_owner';
/** Marca para a sincronização juntar os dados deste navegador aos da conta (em vez de trocar). */
export const ADOPT_KEY = 'criol_account_adopt';
/** Chaves que não são de ninguém (migrações já feitas). */
const KEEP = new Set([OWNER_KEY, ADOPT_KEY, 'criol_legacy_migrated', 'criol_sources_migrated']);
/** Bancos com dados da pessoa (as pastas locais escolhidas ficam: são do navegador). */
const DATABASES = ['criol-listening', 'criol-mixes', 'criol-library', 'criol-userdata', 'criol-lyrics', 'criol-profile-images'];

const read = (key: string) => {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
};

export const localOwner = () => read(OWNER_KEY);

export const setLocalOwner = (id: string, adopt = false) => {
    try {
        localStorage.setItem(OWNER_KEY, id);
        if (adopt) localStorage.setItem(ADOPT_KEY, '1');
        else localStorage.removeItem(ADOPT_KEY);
    } catch {
        /* sem armazenamento */
    }
};

/** Saiu da conta: o próximo a entrar neste navegador começa limpo. */
export const clearLocalOwner = () => {
    try {
        localStorage.removeItem(OWNER_KEY);
        localStorage.removeItem(ADOPT_KEY);
    } catch {
        /* sem armazenamento */
    }
};

export interface LocalDataSummary {
    name: string;
    listens: number;
    sources: number;
}

/** O que este navegador tem guardado (null se não tem nada que valha juntar). */
export async function describeLocalData(): Promise<LocalDataSummary | null> {
    let name = '';
    let sources = 0;
    try {
        name = (JSON.parse(read('criol_profile') || '{}') as { state?: { displayName?: string } }).state?.displayName || '';
        sources = ((JSON.parse(read('criol_sources') || '{}') as { state?: { sources?: unknown[] } }).state?.sources || []).length;
    } catch {
        /* dados ilegíveis contam como nada */
    }
    let listens = 0;
    try {
        const buckets = await entries<string, unknown[]>(createStore('criol-listening', 'listens'));
        listens = buckets.reduce((n, [, items]) => n + (items?.length || 0), 0);
    } catch {
        listens = 0;
    }
    return name || sources || listens ? { listens, name, sources } : null;
}

const deleteDatabase = (name: string) =>
    new Promise<void>((done) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = request.onerror = request.onblocked = () => done();
    });

/** Apaga os dados da pessoa guardados neste navegador (a conta dela continua no servidor). */
export async function wipeLocalData() {
    try {
        const keys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith('criol_') && !KEEP.has(key)) keys.push(key);
        }
        keys.forEach((k) => localStorage.removeItem(k));
    } catch {
        /* sem armazenamento */
    }
    if (typeof indexedDB !== 'undefined') await Promise.all(DATABASES.map(deleteDatabase));
}

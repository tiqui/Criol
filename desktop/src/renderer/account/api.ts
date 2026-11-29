/**
 * Contas do Criol na versão web (Docker): cada pessoa entra com nome e senha, como no Jellyfin,
 * e o servidor do Criol guarda perfil, histórico, configurações, fila e servidores de música da
 * conta. A sessão fica num cookie que o JavaScript não lê.
 */

export interface AccountUser {
    id: string;
    name: string;
    admin: boolean;
    /** Foto do perfil (data URL), na tela de entrada e na lista de usuários. */
    avatar?: null | string;
    createdAt?: number;
}

/** Dados guardados pela versão 2.1.4 (por conta do Navidrome/Jellyfin), que podem vir para uma conta. */
export interface LegacyFolder {
    id: string;
    label: string;
}

export interface AuthState {
    /** Ainda não há contas: a primeira a ser criada é a de administrador. */
    setup: boolean;
    showUsers: boolean;
    user: AccountUser | null;
    /** Contas mostradas na tela de entrada (quando o administrador deixa). */
    users: AccountUser[];
    legacy: LegacyFolder[];
}

export const accountsEnabled = () => (window as unknown as { CRIOL_CONFIG?: { accounts?: boolean } }).CRIOL_CONFIG?.accounts === true;

export class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
    ) {
        super(code);
    }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await fetch(`./api/${path}`, {
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'same-origin',
        // Pedidos que mudam algo levam este cabeçalho (o servidor recusa sem ele).
        headers: { 'X-Criol': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        method,
    });
    const json = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new ApiError(response.status, json.error || 'server');
    return json as T;
}

let current: AccountUser | null = null;

/** Conta com que o app está aberto (null fora da versão web com contas). */
export const currentAccount = () => current;
export const setCurrentAccount = (user: AccountUser | null) => {
    current = user;
};

export const authState = () => api<AuthState>('auth/state');
export const login = (name: string, password: string) => api<{ user: AccountUser }>('auth/login', 'POST', { name, password });
export const setupAdmin = (name: string, password: string, legacy?: string) => api<{ user: AccountUser }>('auth/setup', 'POST', { legacy, name, password });
export const logout = () => api('auth/logout', 'POST', {});
export const changePassword = (current: string, next: string) => api('auth/password', 'POST', { current, next });

export const listUsers = () => api<{ users: AccountUser[]; legacy: LegacyFolder[]; showUsers: boolean }>('users');
export const createUser = (input: { name: string; password: string; admin: boolean; legacy?: string }) => api<AccountUser>('users', 'POST', input);
export const updateUser = (id: string, patch: { admin?: boolean; password?: string; legacy?: string }) => api<AccountUser>(`users/${id}`, 'PATCH', patch);
export const deleteUser = (id: string) => api(`users/${id}`, 'DELETE');
export const setShowUsers = (showUsers: boolean) => api('users/options', 'PATCH', { showUsers });

// Primeiro import: renomeia os dados salvos com o nome antigo antes das stores lerem o localStorage.
import { migrateLegacyDatabases } from './app/legacy-storage';

import './styles/global.css';
import './i18n';

import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

import { accountsEnabled, type AuthState, authState, setCurrentAccount } from './account/api';
import { AdoptScreen, AuthScreen } from './account/auth-screen';
import { describeLocalData, localOwner, setLocalOwner, wipeLocalData } from './account/local-data';
import { prepareAccountSync } from './account/sync';
import { App } from './app/app';
import { loadProfileImages } from './insights/profile-store';
import { bootstrap } from './app/bootstrap';
import { settings } from './settings/store';
import { resolvePalette } from './styles/daylight';
import { applyTheme } from './styles/themes';

const render = (node: ReactNode) => createRoot(document.getElementById('root')!).render(<StrictMode>{node}</StrictMode>);

/**
 * Versão web com contas: decide se o app abre, se pede para entrar, ou se pergunta o que fazer
 * com os dados que o navegador tinha de antes. Retorna true quando o app pode abrir.
 */
async function accountGate(): Promise<boolean> {
    if (!accountsEnabled()) return true;
    // A tela de entrada usa o tema guardado neste navegador.
    applyTheme(resolvePalette(settings().themeId, settings().themeFollowsDay), settings().accent);
    let state: AuthState | null = null;
    try {
        state = await authState();
    } catch {
        state = null;
    }
    if (!state?.user) {
        render(<AuthScreen state={state} />);
        return false;
    }
    setCurrentAccount(state.user);
    const owner = localOwner();
    if (owner && owner !== state.user.id) {
        // Dados de outra conta neste navegador: limpa e abre de novo com os desta.
        await wipeLocalData();
        setLocalOwner(state.user.id);
        window.location.reload();
        return false;
    }
    if (!owner) {
        const summary = await describeLocalData();
        if (summary) {
            render(<AdoptScreen summary={summary} user={state.user} />);
            return false;
        }
        setLocalOwner(state.user.id);
    }
    // Servidores, configurações e perfil da conta antes de abrir (num navegador novo, o app
    // já abre com o servidor de música da conta em vez de pedir um).
    await prepareAccountSync();
    return true;
}

void migrateLegacyDatabases()
    .then(loadProfileImages)
    .then(accountGate)
    .then((open) => {
        if (!open) return;
        bootstrap();
        render(<App />);
    });

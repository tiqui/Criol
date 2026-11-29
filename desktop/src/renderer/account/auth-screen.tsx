import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Select, TextInput } from '@/components/ui';

import { type AccountUser, ApiError, type AuthState, login, setupAdmin } from './api';
import styles from './auth-screen.module.css';
import { type LocalDataSummary, setLocalOwner, wipeLocalData } from './local-data';

function Card({ children, text, title }: { title: string; text?: string; children: ReactNode }) {
    return (
        <div className={styles.screen}>
            <div className={styles.card}>
                <img alt="" className={styles.logo} src="./favicon.svg" />
                <h1>{title}</h1>
                {text && <p className={styles.text}>{text}</p>}
                {children}
            </div>
        </div>
    );
}

function Avatar({ user }: { user: AccountUser }) {
    return user.avatar ? <img alt="" className={styles.avatar} src={user.avatar} /> : <span className={styles.avatar}>{user.name.slice(0, 1).toUpperCase()}</span>;
}

const errorText = (error: unknown, t: (key: string) => string) => {
    const code = error instanceof ApiError ? error.code : 'server';
    return t(`account.errors.${['exists', 'name', 'password', 'tooMany', 'wrong'].includes(code) ? code : 'server'}`);
};

/** Primeira vez: cria a conta de administrador (e traz os dados guardados pela versão 2.1.4). */
function SetupForm({ state }: { state: AuthState }) {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    const [password, setPassword] = useState('');
    const [repeat, setRepeat] = useState('');
    const [legacy, setLegacy] = useState(state.legacy.length === 1 ? state.legacy[0].id : '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (password !== repeat) return setError(t('account.errors.repeat'));
        setBusy(true);
        setError('');
        try {
            await setupAdmin(name, password, legacy || undefined);
            window.location.reload();
        } catch (err) {
            setError(errorText(err, t));
            setBusy(false);
        }
    };

    return (
        <Card text={t('account.setupText')} title={t('account.setupTitle')}>
            <form className={styles.form} onSubmit={submit}>
                <TextInput autoComplete="username" autoFocus icon="user" label={t('account.name')} onChange={(e) => setName(e.target.value)} required value={name} />
                <TextInput autoComplete="new-password" label={t('account.password')} minLength={4} onChange={(e) => setPassword(e.target.value)} required type="password" value={password} />
                <TextInput autoComplete="new-password" label={t('account.repeatPassword')} onChange={(e) => setRepeat(e.target.value)} required type="password" value={repeat} />
                {state.legacy.length > 0 && (
                    <label className={styles.field}>
                        <span>{t('account.legacy')}</span>
                        <Select
                            onChange={setLegacy}
                            options={[{ label: t('account.legacyNone'), value: '' }, ...state.legacy.map((l) => ({ label: l.label, value: l.id }))]}
                            value={legacy}
                        />
                        <small>{t('account.legacyHint')}</small>
                    </label>
                )}
                {error && <p className={styles.error}>{error}</p>}
                <Button disabled={busy} type="submit" variant="primary">
                    {t('account.createAdmin')}
                </Button>
            </form>
        </Card>
    );
}

/** Entrar: os usuários aparecem com a foto (se o administrador deixar), como no Jellyfin. */
function LoginForm({ state }: { state: AuthState }) {
    const { t } = useTranslation();
    const [picked, setPicked] = useState<AccountUser | null>(null);
    const [typed, setTyped] = useState(!state.users.length);
    const [name, setName] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const passwordRef = useRef<HTMLInputElement>(null);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
            await login(picked?.name || name, password);
            window.location.reload();
        } catch (err) {
            setError(errorText(err, t));
            setBusy(false);
        }
    };

    if (!picked && !typed) {
        return (
            <Card title={t('account.whoIsListening')}>
                <div className={styles.users}>
                    {state.users.map((u) => (
                        <button
                            className={styles.user}
                            key={u.id}
                            onClick={() => {
                                setPicked(u);
                                setTimeout(() => passwordRef.current?.focus(), 0);
                            }}
                            type="button"
                        >
                            <Avatar user={u} />
                            <span className="truncate">{u.name}</span>
                        </button>
                    ))}
                </div>
                <Button onClick={() => setTyped(true)} variant="ghost">
                    {t('account.otherUser')}
                </Button>
            </Card>
        );
    }

    return (
        <Card title={picked ? t('account.hello', { name: picked.name }) : t('account.loginTitle')}>
            {picked && (
                <div className={styles.picked}>
                    <Avatar user={picked} />
                </div>
            )}
            <form className={styles.form} onSubmit={submit}>
                {!picked && <TextInput autoComplete="username" autoFocus icon="user" label={t('account.name')} onChange={(e) => setName(e.target.value)} required value={name} />}
                <TextInput autoComplete="current-password" autoFocus={Boolean(picked)} label={t('account.password')} onChange={(e) => setPassword(e.target.value)} ref={passwordRef} required type="password" value={password} />
                {error && <p className={styles.error}>{error}</p>}
                <Button disabled={busy} type="submit" variant="primary">
                    {t('account.login')}
                </Button>
                {state.users.length > 0 && (
                    <Button
                        onClick={() => {
                            setPicked(null);
                            setTyped(false);
                            setError('');
                        }}
                        variant="ghost"
                    >
                        {t('account.back')}
                    </Button>
                )}
            </form>
        </Card>
    );
}

export function AuthScreen({ state }: { state: AuthState | null }) {
    const { t } = useTranslation();
    if (!state) {
        return (
            <Card text={t('account.offlineText')} title={t('account.offlineTitle')}>
                <Button onClick={() => window.location.reload()} variant="primary">
                    {t('common.reload')}
                </Button>
            </Card>
        );
    }
    return state.setup ? <SetupForm state={state} /> : <LoginForm state={state} />;
}

/**
 * O navegador tinha dados de antes das contas: a pessoa escolhe se eles entram na conta dela ou
 * se começa só com o que a conta já tem (evita alguém herdar o perfil de outra pessoa).
 */
export function AdoptScreen({ summary, user }: { user: AccountUser; summary: LocalDataSummary }) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const parts = [
        summary.name && t('account.adoptProfile', { name: summary.name }),
        summary.listens > 0 && t('account.adoptListens', { count: summary.listens, formatted: summary.listens.toLocaleString() }),
        summary.sources > 0 && t('account.adoptSources', { count: summary.sources }),
    ].filter(Boolean);

    return (
        <Card text={t('account.adoptText', { items: new Intl.ListFormat(document.documentElement.lang || undefined, { type: 'conjunction' }).format(parts as string[]) })} title={t('account.adoptTitle', { name: user.name })}>
            <div className={styles.form}>
                <Button
                    disabled={busy}
                    onClick={() => {
                        setLocalOwner(user.id, true);
                        window.location.reload();
                    }}
                    variant="primary"
                >
                    {t('account.adoptYes')}
                </Button>
                <Button
                    disabled={busy}
                    onClick={async () => {
                        setBusy(true);
                        await wipeLocalData();
                        setLocalOwner(user.id);
                        window.location.reload();
                    }}
                    variant="ghost"
                >
                    {t('account.adoptNo')}
                </Button>
            </div>
        </Card>
    );
}

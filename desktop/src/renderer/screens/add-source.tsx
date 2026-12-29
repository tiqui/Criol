import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Icon, type IconName } from '@/components/icon';
import { toast } from '@/components/toast';
import { Button, IconButton, TextInput } from '@/components/ui';
import { isDesktopApp } from '@/lib/hooks';
import { randomId } from '@/lib/md5';
import { forgetBase, probeServer } from '@/sources/endpoint';
import { loginJellyfin } from '@/sources/jellyfin';
import { forgetFolderHandle, moveFolderHandle, pickWebFolder, supportsFolderAccess } from '@/sources/local-web';
import { useSources, webConfig } from '@/sources/store';
import { normalizeServerUrl, pingSubsonic, subsonicAuth } from '@/sources/subsonic';
import { type SourceConfig, SourceError } from '@/sources/types';
import type { SourceType } from '@shared/types';

import styles from './add-source.module.css';

/** "serverFolder": a pasta de músicas montada no servidor do Criol (versão web no Docker). */
type Choice = 'serverFolder' | SourceType;

const TYPES: { type: Choice; icon: IconName }[] = [
    { icon: 'disk', type: 'serverFolder' },
    { icon: 'server', type: 'subsonic' },
    { icon: 'server', type: 'jellyfin' },
    { icon: 'folder', type: 'local' },
];

/** Formulário para adicionar um servidor (Navidrome/Subsonic, Jellyfin) ou uma pasta. */
export function AddSourceForm({ onDone }: { onDone?: () => void }) {
    const { t } = useTranslation();
    const preset = webConfig();
    const locked = Boolean(preset.serverLock && preset.serverUrl);
    const canLocal = isDesktopApp() || supportsFolderAccess();
    const [type, setType] = useState<Choice>(preset.musicFolder && !locked ? 'serverFolder' : preset.serverType === 'jellyfin' ? 'jellyfin' : 'subsonic');
    const [name, setName] = useState(preset.serverName || '');
    const [url, setUrl] = useState(preset.serverUrl || '');
    const [fallback, setFallback] = useState(preset.serverFallbackUrl || '');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [folder, setFolder] = useState<null | { id: string; label: string; path?: string }>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<null | string>(null);
    const add = useSources((s) => s.add);
    const existingServerFolder = useSources((s) => s.sources.find((source) => source.serverFolder));
    const setActive = useSources((s) => s.setActive);

    const pickFolder = async () => {
        setError(null);
        try {
            if (window.criolDesktop) {
                const path = await window.criolDesktop.pickFolder(t('sources.pickFolder'));
                if (path) {
                    const label = path.split(/[\\/]/).filter(Boolean).pop() || path;
                    setFolder({ id: randomId(12), label, path });
                    if (!name) setName(label);
                }
            } else {
                const id = randomId(12);
                const label = await pickWebFolder(id);
                setFolder({ id, label });
                if (!name) setName(label);
            }
        } catch (e) {
            if ((e as DOMException)?.name !== 'AbortError') setError(String(e));
        }
    };

    const submit = async () => {
        setError(null);
        setBusy(true);
        try {
            if (type === 'serverFolder') {
                // Só existe uma pasta do servidor: se já foi adicionada, só passa a usá-la.
                if (existingServerFolder) setActive(existingServerFolder.id);
                else add({ name: name.trim() || t('sources.serverFolderName'), serverFolder: true, type: 'local' });
            } else if (type === 'local') {
                if (!folder) throw new SourceError(t('sources.folderRequired'));
                add({ folderName: folder.path ? undefined : folder.label, id: folder.id, name: name.trim() || folder.label, path: folder.path, type: 'local' });
            } else {
                const base = normalizeServerUrl(url);
                if (!url.trim()) throw new SourceError(t('sources.urlRequired'));
                const fallbackUrl = fallback.trim() ? normalizeServerUrl(fallback) : undefined;
                if (type === 'subsonic') {
                    const config = { createdAt: Date.now(), fallbackUrl, id: '', name, subsonic: subsonicAuth(password), type, url: base, username: username.trim() } as const;
                    // Com endereço alternativo, o teste passa para ele se o principal não responder.
                    const info = await pingSubsonic(config).finally(() => forgetBase(''));
                    add({ fallbackUrl, name: name.trim() || (info.type === 'navidrome' ? 'Navidrome' : 'Subsonic'), subsonic: config.subsonic, type, url: base, username: username.trim() });
                } else {
                    let auth;
                    try {
                        auth = await loginJellyfin(base, username.trim(), password);
                    } catch (e) {
                        if (!(fallbackUrl && e instanceof SourceError && e.code === 'network')) throw e;
                        auth = await loginJellyfin(fallbackUrl, username.trim(), password);
                    }
                    add({ fallbackUrl, jellyfin: auth, name: name.trim() || 'Jellyfin', type, url: base, username: username.trim() });
                }
            }
            toast.success(t('sources.added'));
            onDone?.();
        } catch (e) {
            const message = e instanceof SourceError ? (e.code === 'auth' ? t('sources.authFailed') : e.code === 'network' ? t('sources.networkFailed') : e.message) : String(e);
            setError(message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <form
            className={styles.form}
            onSubmit={(e) => {
                e.preventDefault();
                void submit();
            }}
        >
            {!locked && (
                <div className={styles.types} role="radiogroup">
                    {TYPES.filter((o) => (o.type === 'serverFolder' ? preset.musicFolder : o.type !== 'local' || canLocal)).map((o) => (
                        <button aria-checked={type === o.type} className={styles.type} key={o.type} onClick={() => setType(o.type)} role="radio" type="button">
                            <Icon name={o.icon} size={22} />
                            <strong>{t(`sources.types.${o.type}`)}</strong>
                            <span>{t(`sources.typeHints.${o.type}`)}</span>
                        </button>
                    ))}
                </div>
            )}

            {type === 'serverFolder' ? (
                <p className={styles.hint}>{t('sources.serverFolderHint')}</p>
            ) : type === 'local' ? (
                <div className={styles.folder}>
                    <Button icon="folderOpen" onClick={() => void pickFolder()}>
                        {folder ? t('sources.changeFolder') : t('sources.pickFolder')}
                    </Button>
                    {folder && <span className="truncate">{folder.path || folder.label}</span>}
                </div>
            ) : (
                <>
                    {!locked && (
                        <>
                            <TextInput autoComplete="url" label={t('sources.url')} onChange={(e) => setUrl(e.target.value)} placeholder={type === 'jellyfin' ? 'https://jellyfin.exemplo.com' : 'https://navidrome.exemplo.com'} value={url} />
                            <TextInput autoComplete="off" label={t('sources.fallbackUrl')} onChange={(e) => setFallback(e.target.value)} placeholder="http://100.64.0.1:4533" value={fallback} />
                            <p className={styles.hint}>{t('sources.fallbackHint')}</p>
                        </>
                    )}
                    <TextInput autoComplete="username" label={t('sources.username')} onChange={(e) => setUsername(e.target.value)} value={username} />
                    <TextInput autoComplete="current-password" label={t('sources.password')} onChange={(e) => setPassword(e.target.value)} type="password" value={password} />
                </>
            )}
            {!locked && <TextInput label={t('sources.name')} onChange={(e) => setName(e.target.value)} placeholder={t('sources.namePlaceholder')} value={name} />}

            {error && (
                <div className={styles.error} role="alert">
                    <Icon name="alert" size={18} />
                    <span>{error}</span>
                </div>
            )}

            <Button loading={busy} size="lg" type="submit" variant="primary">
                {type === 'serverFolder' ? t('sources.useServerFolder') : type === 'local' ? t('sources.addFolder') : t('sources.connect')}
            </Button>
            {type !== 'local' && type !== 'serverFolder' && <p className={styles.note}>{t('sources.passwordNote')}</p>}
        </form>
    );
}

type Reach = 'fail' | 'ok' | 'testing';

/** Edita os endereços de um servidor já adicionado (principal e alternativo). */
export function ServerAddressForm({ config, onDone }: { config: SourceConfig; onDone?: () => void }) {
    const { t } = useTranslation();
    const update = useSources((s) => s.update);
    const [url, setUrl] = useState(config.url || '');
    const [fallback, setFallback] = useState(config.fallbackUrl || '');
    const [reach, setReach] = useState<{ fallback?: Reach; primary?: Reach }>({});
    const [error, setError] = useState<null | string>(null);

    const test = async () => {
        const primary = url.trim() ? normalizeServerUrl(url) : '';
        const alt = fallback.trim() ? normalizeServerUrl(fallback) : '';
        setReach({ fallback: alt ? 'testing' : undefined, primary: primary ? 'testing' : undefined });
        const [a, b] = await Promise.all([primary ? probeServer(config.type, primary) : null, alt ? probeServer(config.type, alt) : null]);
        setReach({ fallback: b === null ? undefined : b ? 'ok' : 'fail', primary: a === null ? undefined : a ? 'ok' : 'fail' });
    };

    const save = () => {
        if (!url.trim()) {
            setError(t('sources.urlRequired'));
            return;
        }
        const primary = normalizeServerUrl(url);
        const alt = fallback.trim() ? normalizeServerUrl(fallback) : undefined;
        // Os endereços mudaram: o app testa de novo qual usar.
        forgetBase(config.id);
        update(config.id, { fallbackUrl: alt && alt !== primary ? alt : undefined, url: primary });
        toast.success(t('sources.addressesSaved'));
        onDone?.();
    };

    const status = (value?: Reach) =>
        value && <span className={value === 'ok' ? styles.reachOk : value === 'fail' ? styles.reachFail : styles.reachTesting}>{t(`sources.reach.${value}`)}</span>;

    return (
        <form
            className={styles.form}
            onSubmit={(e) => {
                e.preventDefault();
                save();
            }}
        >
            <div className={styles.address}>
                <TextInput autoComplete="url" label={t('sources.url')} onChange={(e) => setUrl(e.target.value)} value={url} />
                {status(reach.primary)}
            </div>
            <div className={styles.address}>
                <TextInput autoComplete="off" label={t('sources.fallbackUrl')} onChange={(e) => setFallback(e.target.value)} placeholder="http://100.64.0.1:4533" value={fallback} />
                {status(reach.fallback)}
            </div>
            <p className={styles.hint}>{t('sources.fallbackHint')}</p>
            {error && (
                <div className={styles.error} role="alert">
                    <Icon name="alert" size={18} />
                    <span>{error}</span>
                </div>
            )}
            <div className={styles.buttons}>
                <Button onClick={() => void test()}>{t('sources.test')}</Button>
                <Button type="submit" variant="primary">
                    {t('common.save')}
                </Button>
            </div>
        </form>
    );
}

interface FolderEntry {
    /** Desktop: caminho absoluto. Web: chave do acesso no IndexedDB. */
    id: string;
    label: string;
    path?: string;
}

const folderLabel = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;

/**
 * Edita uma fonte de pasta: nome, pasta principal (trocar mantém o histórico quando só mudou o
 * lugar, como outra letra de disco) e pastas extras lidas junto.
 */
export function LocalFolderForm({ config, onDone }: { config: SourceConfig; onDone?: (changedFolders: boolean) => void }) {
    const { t } = useTranslation();
    const update = useSources((s) => s.update);
    const desktop = Boolean(window.criolDesktop);
    const [name, setName] = useState(config.name);
    const [main, setMain] = useState<FolderEntry>(
        desktop ? { id: config.path || '', label: folderLabel(config.path || ''), path: config.path } : { id: config.id, label: config.folderName || config.name },
    );
    const [extras, setExtras] = useState<FolderEntry[]>(
        desktop
            ? (config.extraPaths || []).map((path) => ({ id: path, label: folderLabel(path), path }))
            : (config.extraFolders || []).map((f) => ({ id: f.key, label: f.name })),
    );
    /** Web: acessos escolhidos nesta edição (apagados se a edição for cancelada). */
    const [picked, setPicked] = useState<string[]>([]);
    const [error, setError] = useState<null | string>(null);

    const pick = async (): Promise<FolderEntry | null> => {
        setError(null);
        try {
            if (desktop) {
                const path = await window.criolDesktop!.pickFolder(t('sources.pickFolder'));
                return path ? { id: path, label: folderLabel(path), path } : null;
            }
            const key = `${config.id}:x:${randomId(8)}`;
            const label = await pickWebFolder(key);
            setPicked((list) => [...list, key]);
            return { id: key, label };
        } catch (e) {
            if ((e as DOMException)?.name !== 'AbortError') setError(String(e));
            return null;
        }
    };

    /** No desktop, a mesma pasta (ou uma dentro da outra) não pode entrar duas vezes. */
    const overlaps = (entry: FolderEntry, others: FolderEntry[]) => {
        if (!entry.path) return false;
        const norm = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase() + '\\';
        const a = norm(entry.path).replace(/\//g, '\\');
        return others.some((o) => {
            if (!o.path) return false;
            const b = norm(o.path).replace(/\//g, '\\');
            return a.startsWith(b) || b.startsWith(a);
        });
    };

    const changeMain = async () => {
        const entry = await pick();
        if (!entry) return;
        if (overlaps(entry, extras)) return setError(t('sources.folderOverlap'));
        setMain(entry);
    };

    const addExtra = async () => {
        const entry = await pick();
        if (!entry) return;
        if (overlaps(entry, [main, ...extras])) return setError(t('sources.folderOverlap'));
        setExtras((list) => [...list, entry]);
    };

    const cancel = async () => {
        if (!desktop) for (const key of picked) await forgetFolderHandle(key);
        onDone?.(false);
    };

    const save = async () => {
        const label = name.trim() || main.label;
        if (desktop) {
            const extraPaths = extras.map((e) => e.path!).filter(Boolean);
            const changed = main.path !== config.path || extraPaths.join('\n') !== (config.extraPaths || []).join('\n');
            update(config.id, { extraPaths: extraPaths.length ? extraPaths : undefined, name: label, path: main.path });
            toast.success(t('sources.folderSaved'));
            onDone?.(changed);
            return;
        }
        // Web: a pasta principal fica sempre na chave da fonte; as extras têm a sua.
        const keep = new Set([main.id, ...extras.map((e) => e.id)]);
        if (main.id !== config.id) await moveFolderHandle(main.id, config.id);
        for (const key of [...picked, ...(config.extraFolders || []).map((f) => f.key)]) if (!keep.has(key) && key !== config.id) await forgetFolderHandle(key);
        const extraFolders = extras.map((e) => ({ key: e.id, name: e.label }));
        const changed = main.id !== config.id || extraFolders.map((f) => f.key).join('\n') !== (config.extraFolders || []).map((f) => f.key).join('\n');
        update(config.id, { extraFolders: extraFolders.length ? extraFolders : undefined, folderName: main.label, name: label });
        toast.success(t('sources.folderSaved'));
        onDone?.(changed);
    };

    return (
        <form
            className={styles.form}
            onSubmit={(e) => {
                e.preventDefault();
                void save();
            }}
        >
            <TextInput label={t('sources.name')} onChange={(e) => setName(e.target.value)} value={name} />
            <div className={styles.folderList}>
                <span className={styles.folderListTitle}>{t('sources.mainFolder')}</span>
                <div className={styles.folder}>
                    <Icon name="folder" size={18} />
                    <span className="truncate" title={main.path || main.label}>
                        {main.path || main.label}
                    </span>
                    <Button icon="folderOpen" onClick={() => void changeMain()} size="sm">
                        {t('sources.changeFolder')}
                    </Button>
                </div>
                <p className={styles.hint}>{t('sources.mainFolderHint')}</p>
                <span className={styles.folderListTitle}>{t('sources.extraFolders')}</span>
                {extras.map((entry) => (
                    <div className={styles.folder} key={entry.id}>
                        <Icon name="folder" size={18} />
                        <span className="truncate" title={entry.path || entry.label}>
                            {entry.path || entry.label}
                        </span>
                        <IconButton icon="trash" label={t('common.remove')} onClick={() => setExtras((list) => list.filter((e) => e !== entry))} size={30} />
                    </div>
                ))}
                <div>
                    <Button icon="add" onClick={() => void addExtra()} size="sm">
                        {t('sources.addExtraFolder')}
                    </Button>
                </div>
            </div>
            {error && (
                <div className={styles.error} role="alert">
                    <Icon name="alert" size={18} />
                    <span>{error}</span>
                </div>
            )}
            <div className={styles.buttons}>
                <Button onClick={() => void cancel()}>{t('common.cancel')}</Button>
                <Button type="submit" variant="primary">
                    {t('common.save')}
                </Button>
            </div>
        </form>
    );
}

/** Pasta do servidor (Docker): só o nome muda aqui; as pastas vêm do que está montado no contêiner. */
export function ServerFolderForm({ config, onDone }: { config: SourceConfig; onDone?: () => void }) {
    const { t } = useTranslation();
    const update = useSources((s) => s.update);
    const [name, setName] = useState(config.name);
    return (
        <form
            className={styles.form}
            onSubmit={(e) => {
                e.preventDefault();
                update(config.id, { name: name.trim() || config.name });
                toast.success(t('sources.folderSaved'));
                onDone?.();
            }}
        >
            <TextInput label={t('sources.name')} onChange={(e) => setName(e.target.value)} value={name} />
            <p className={styles.hint}>{t('sources.serverFolderEditHint')}</p>
            <div className={styles.buttons}>
                <Button onClick={() => onDone?.()}>{t('common.cancel')}</Button>
                <Button type="submit" variant="primary">
                    {t('common.save')}
                </Button>
            </div>
        </form>
    );
}

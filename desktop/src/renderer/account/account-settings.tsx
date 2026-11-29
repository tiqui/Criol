import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openMenu } from '@/components/menu';
import { confirm, openModal } from '@/components/modal';
import { toast } from '@/components/toast';
import { Button, IconButton, Select, Switch, TextInput } from '@/components/ui';
import { Group, Row } from '@/screens/settings-layout';

import {
    type AccountUser,
    ApiError,
    changePassword,
    createUser,
    currentAccount,
    deleteUser,
    type LegacyFolder,
    listUsers,
    logout,
    setShowUsers,
    updateUser,
} from './api';
import styles from './auth-screen.module.css';
import { clearLocalOwner, wipeLocalData } from './local-data';
import { stopAccountSync } from './sync';

const errorKey = (error: unknown) => {
    const code = error instanceof ApiError ? error.code : 'server';
    return `account.errors.${['exists', 'lastAdmin', 'name', 'password', 'self', 'wrong'].includes(code) ? code : 'server'}`;
};

function Actions({ children }: { children: ReactNode }) {
    return <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>{children}</div>;
}

/** Trocar a própria senha (as outras sessões da conta saem). */
function OwnPasswordForm({ close }: { close: () => void }) {
    const { t } = useTranslation();
    const [current, setCurrent] = useState('');
    const [next, setNext] = useState('');
    const [repeat, setRepeat] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (next !== repeat) return setError(t('account.errors.repeat'));
        setBusy(true);
        try {
            await changePassword(current, next);
            toast.success(t('account.passwordChanged'));
            close();
        } catch (err) {
            setError(t(errorKey(err)));
            setBusy(false);
        }
    };
    return (
        <form className={styles.form} onSubmit={submit}>
            <TextInput autoComplete="current-password" autoFocus label={t('account.currentPassword')} onChange={(e) => setCurrent(e.target.value)} required type="password" value={current} />
            <TextInput autoComplete="new-password" label={t('account.newPassword')} minLength={4} onChange={(e) => setNext(e.target.value)} required type="password" value={next} />
            <TextInput autoComplete="new-password" label={t('account.repeatPassword')} onChange={(e) => setRepeat(e.target.value)} required type="password" value={repeat} />
            {error && <p className={styles.error}>{error}</p>}
            <Actions>
                <Button onClick={close} variant="ghost">
                    {t('common.cancel')}
                </Button>
                <Button disabled={busy} type="submit" variant="primary">
                    {t('common.save')}
                </Button>
            </Actions>
        </form>
    );
}

/** Nova conta (administrador) ou nova senha de outra conta. */
function UserForm({ close, legacy, onDone, user }: { close: () => void; legacy: LegacyFolder[]; onDone: () => void; user?: AccountUser }) {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    const [password, setPassword] = useState('');
    const [admin, setAdmin] = useState(false);
    const [from, setFrom] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            if (user) await updateUser(user.id, { password });
            else await createUser({ admin, legacy: from || undefined, name, password });
            toast.success(user ? t('account.passwordChanged') : t('account.userCreated', { name }));
            onDone();
            close();
        } catch (err) {
            setError(t(errorKey(err)));
            setBusy(false);
        }
    };
    return (
        <form className={styles.form} onSubmit={submit}>
            {!user && <TextInput autoComplete="off" autoFocus icon="user" label={t('account.name')} onChange={(e) => setName(e.target.value)} required value={name} />}
            <TextInput autoComplete="new-password" autoFocus={Boolean(user)} label={user ? t('account.newPassword') : t('account.password')} minLength={4} onChange={(e) => setPassword(e.target.value)} required type="password" value={password} />
            {!user && (
                <>
                    <Row description={t('account.adminHint')} title={t('account.admin')}>
                        <Switch checked={admin} onChange={setAdmin} />
                    </Row>
                    {legacy.length > 0 && (
                        <label className={styles.field}>
                            <span>{t('account.legacy')}</span>
                            <Select onChange={setFrom} options={[{ label: t('account.legacyNone'), value: '' }, ...legacy.map((l) => ({ label: l.label, value: l.id }))]} value={from} />
                        </label>
                    )}
                </>
            )}
            {error && <p className={styles.error}>{error}</p>}
            <Actions>
                <Button onClick={close} variant="ghost">
                    {t('common.cancel')}
                </Button>
                <Button disabled={busy} type="submit" variant="primary">
                    {user ? t('common.save') : t('account.addUser')}
                </Button>
            </Actions>
        </form>
    );
}

/** Administrador: contas do servidor, como no painel do Jellyfin. */
function UsersAdmin() {
    const { t } = useTranslation();
    const me = currentAccount();
    const [users, setUsers] = useState<AccountUser[]>([]);
    const [legacy, setLegacy] = useState<LegacyFolder[]>([]);
    const [showUsers, setShow] = useState(true);

    const load = useCallback(() => {
        listUsers()
            .then((r) => {
                setUsers(r.users);
                setLegacy(r.legacy);
                setShow(r.showUsers);
            })
            .catch(() => toast.error(t('account.errors.server')));
    }, [t]);
    useEffect(load, [load]);

    const run = async (task: Promise<unknown>, done?: string) => {
        try {
            await task;
            if (done) toast.success(done);
        } catch (err) {
            toast.error(t(errorKey(err)));
        }
        load();
    };

    const menu = (el: HTMLElement, user: AccountUser) =>
        openMenu(el, [
            {
                icon: 'lock',
                label: t('account.setPassword'),
                onSelect: () => openModal({ render: (close) => <UserForm close={close} legacy={legacy} onDone={load} user={user} />, size: 'sm', title: t('account.setPasswordFor', { name: user.name }) }),
            },
            {
                icon: 'shield',
                label: user.admin ? t('account.removeAdmin') : t('account.makeAdmin'),
                onSelect: () => void run(updateUser(user.id, { admin: !user.admin })),
            },
            ...(legacy.length
                ? [
                      {
                          children: legacy.map((l) => ({ label: l.label, onSelect: () => void run(updateUser(user.id, { legacy: l.id }), t('account.legacyClaimed', { name: user.name })) })),
                          icon: 'download' as const,
                          label: t('account.claimLegacy'),
                      },
                  ]
                : []),
            ...(user.id !== me?.id
                ? [
                      { divider: true },
                      {
                          danger: true,
                          icon: 'trash' as const,
                          label: t('account.removeUser'),
                          onSelect: async () => {
                              if (await confirm(t('account.removeUser'), t('account.removeConfirm', { name: user.name }), t('common.delete'), true)) {
                                  void run(deleteUser(user.id), t('account.userRemoved', { name: user.name }));
                              }
                          },
                      },
                  ]
                : []),
        ]);

    return (
        <Group title={t('account.users')}>
            <Row description={t('account.showUsersHint')} title={t('account.showUsers')}>
                <Switch
                    checked={showUsers}
                    onChange={(v) => {
                        setShow(v);
                        void run(setShowUsers(v));
                    }}
                />
            </Row>
            {users.map((u) => (
                <Row
                    description={[u.admin ? t('account.admin') : t('account.user'), u.id === me?.id ? t('account.you') : ''].filter(Boolean).join(' · ')}
                    key={u.id}
                    title={
                        <span style={{ alignItems: 'center', display: 'inline-flex', gap: 10 }}>
                            {u.avatar ? (
                                <img alt="" src={u.avatar} style={{ borderRadius: '50%', height: 28, objectFit: 'cover', width: 28 }} />
                            ) : (
                                <span className={styles.avatar} style={{ fontSize: 13, height: 28, width: 28 }}>
                                    {u.name.slice(0, 1).toUpperCase()}
                                </span>
                            )}
                            {u.name}
                        </span>
                    }
                >
                    <IconButton icon="more" label={t('common.more')} onClick={(e) => menu(e.currentTarget, u)} />
                </Row>
            ))}
            <Row description={legacy.length ? t('account.legacyPending', { count: legacy.length }) : undefined} title={t('account.addUserHint')}>
                <Button icon="add" onClick={() => openModal({ render: (close) => <UserForm close={close} legacy={legacy} onDone={load} />, size: 'sm', title: t('account.addUser') })} size="sm" variant="primary">
                    {t('account.addUser')}
                </Button>
            </Row>
        </Group>
    );
}

/** Configurações > Conta (versão web com contas). */
export function AccountSection() {
    const { t } = useTranslation();
    const me = currentAccount();
    if (!me) return null;
    return (
        <>
            <Group>
                <Row description={me.admin ? t('account.admin') : t('account.user')} title={t('account.signedInAs', { name: me.name })}>
                    <Button icon="lock" onClick={() => openModal({ render: (close) => <OwnPasswordForm close={close} />, size: 'sm', title: t('account.changePassword') })} size="sm">
                        {t('account.changePassword')}
                    </Button>
                    <Button
                        icon="logout"
                        onClick={async () => {
                            stopAccountSync();
                            await logout().catch(() => undefined);
                            // Num computador compartilhado, nada da conta fica para trás no navegador.
                            await wipeLocalData();
                            clearLocalOwner();
                            window.location.reload();
                        }}
                        size="sm"
                    >
                        {t('account.logout')}
                    </Button>
                </Row>
            </Group>
            {me.admin && <UsersAdmin />}
        </>
    );
}

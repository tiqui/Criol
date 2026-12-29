import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import { useUpdateNotice } from '@/app/updates';
import { Icon } from '@/components/icon';
import { confirm, openModal } from '@/components/modal';
import { Page, PageTitle } from '@/components/page';
import { toast } from '@/components/toast';
import { Button, Chips, IconButton, Select, Switch } from '@/components/ui';
import { LANGUAGES } from '@/i18n';
import { clearListeningHistory, useListening } from '@/insights/listening-db';
import { exportProfileBackup, type ImportSummary, importProfileBackup } from '@/insights/profile-backup';
import { forgetSourceData, syncLibrary, useLibrary } from '@/library/store';
import { isDesktopApp } from '@/lib/hooks';
import { randomId } from '@/lib/md5';
import { routes } from '@/lib/nav';
import { isWebLyricsFolder, lyricsFolderLabel, refreshLyricsFolders } from '@/lyrics/service';
import { type Language, useSettings } from '@/settings/store';
import { forgetBase, useEndpoints } from '@/sources/endpoint';
import { getSource, useSources } from '@/sources/store';
import { pickWebFolder, supportsFolderAccess } from '@/sources/local-web';
import { ACCENT_PRESETS, PALETTES } from '@/styles/themes';

import type { PerformancePrefs, PerformanceState } from '@shared/desktop';

import { AccountSection } from '@/account/account-settings';
import { accountsEnabled } from '@/account/api';

import { AddSourceForm, LocalFolderForm, ServerAddressForm, ServerFolderForm } from './add-source';
import { AboutSection } from './settings-about';
import { SoundSection } from './settings-sound';
import { Group, Row } from './settings-layout';
import styles from './settings.module.css';

type SectionId = 'about' | 'account' | 'appearance' | 'history' | 'lyrics' | 'playback' | 'sound' | 'sources';
/** "Conta" só existe na versão web com contas. */
const SECTIONS: SectionId[] = [...(accountsEnabled() ? (['account'] as SectionId[]) : []), 'sources', 'appearance', 'playback', 'sound', 'lyrics', 'history', 'about'];

// ---------------------------------------------------------------------------

function SourcesSection() {
    const { t } = useTranslation();
    const sources = useSources((s) => s.sources);
    const activeId = useSources((s) => s.activeId);
    const setActive = useSources((s) => s.setActive);
    const remove = useSources((s) => s.remove);
    const syncing = useLibrary((s) => s.syncing);
    const syncedAt = useLibrary((s) => s.syncedAt);
    const songs = useLibrary((s) => s.library.songs.length);
    const bases = useEndpoints((s) => s.bases);

    return (
        <>
            <Group title={t('settings.sources.title')}>
                {sources.map((s) => (
                    <div className={clsx(styles.source, s.id === activeId && styles.sourceActive)} key={s.id}>
                        <div className={styles.sourceIcon}>
                            <Icon name={s.serverFolder ? 'disk' : s.type === 'local' ? 'folder' : 'server'} size={20} />
                        </div>
                        <div className={styles.rowText}>
                            <strong className="truncate">{s.name}</strong>
                            <span className="truncate">
                                {s.serverFolder ? t('sources.types.serverFolder') : <>{t(`sources.types.${s.type}`)} · {[s.path || s.folderName, ...(s.extraPaths || []), ...(s.extraFolders || []).map((f) => f.name)].filter(Boolean).join(' + ') || (s.fallbackUrl && bases[s.id] === s.fallbackUrl ? s.fallbackUrl : s.url)}</>}
                                {s.username ? ` · ${s.username}` : ''}
                            </span>
                            {s.fallbackUrl && (
                                <span className="truncate">
                                    {bases[s.id] === s.fallbackUrl ? t('settings.sources.usingFallback') : t('settings.sources.hasFallback', { url: s.fallbackUrl })}
                                </span>
                            )}
                            {s.id === activeId && (
                                <span>
                                    {t('settings.sources.songs', { count: songs, formatted: songs.toLocaleString() })}
                                    {syncedAt ? ` · ${t('settings.sources.syncedAt', { date: new Date(syncedAt).toLocaleString() })}` : ''}
                                </span>
                            )}
                        </div>
                        <div className={styles.sourceActions}>
                            {s.id === activeId ? (
                                <Button icon="refresh" loading={syncing} onClick={() => void syncLibrary(true)} size="sm">
                                    {s.type === 'local' ? t('settings.sources.rescan') : t('library.sync')}
                                </Button>
                            ) : (
                                <Button onClick={() => setActive(s.id)} size="sm">
                                    {t('settings.sources.use')}
                                </Button>
                            )}
                            {s.type === 'local' && (
                                <IconButton
                                    icon="edit"
                                    label={t('sources.edit')}
                                    onClick={() =>
                                        openModal({
                                            render: (close) =>
                                                s.serverFolder ? (
                                                    <ServerFolderForm config={s} onDone={close} />
                                                ) : (
                                                    <LocalFolderForm
                                                        config={s}
                                                        onDone={(changed) => {
                                                            close();
                                                            // Pastas mudaram: lê de novo (só os arquivos novos são lidos por inteiro).
                                                            if (changed && s.id === useSources.getState().activeId) void syncLibrary(true);
                                                        }}
                                                    />
                                                ),
                                            title: t('sources.edit'),
                                        })
                                    }
                                    size={34}
                                />
                            )}
                            {s.type !== 'local' && (
                                <IconButton
                                    icon="server"
                                    label={t('settings.sources.addresses')}
                                    onClick={() => openModal({ render: (close) => <ServerAddressForm config={s} onDone={close} />, title: t('settings.sources.addresses') })}
                                    size={34}
                                />
                            )}
                            <IconButton
                                icon="trash"
                                label={t('settings.sources.remove')}
                                onClick={async () => {
                                    if (!(await confirm(t('settings.sources.remove'), t('settings.sources.removeConfirm', { name: s.name }), t('common.remove'), true))) return;
                                    await getSource(s).dispose?.();
                                    await forgetSourceData(s.id);
                                    forgetBase(s.id);
                                    remove(s.id);
                                }}
                                size={34}
                            />
                        </div>
                    </div>
                ))}
                <div className={styles.addRow}>
                    <Button icon="add" onClick={() => openModal({ render: (close) => <AddSourceForm onDone={close} />, title: t('sources.add') })} variant="primary">
                        {t('sources.add')}
                    </Button>
                </div>
            </Group>
        </>
    );
}

function AppearanceSection() {
    const { t } = useTranslation();
    const s = useSettings();
    return (
        <>
            <Group title={t('settings.appearance.theme')}>
                <div className={styles.themes}>
                    {PALETTES.map((p) => (
                        <button aria-pressed={s.themeId === p.id} className={styles.theme} key={p.id} onClick={() => s.set({ themeId: p.id })} style={{ background: p.background, color: p.foreground }} type="button">
                            <span className={styles.themePreview}>
                                <i style={{ background: p.surface }} />
                                <i style={{ background: s.accent || p.primary }} />
                            </span>
                            <span className={styles.themeName}>{p.name}</span>
                        </button>
                    ))}
                </div>
                <Row description={t('settings.appearance.followDayHint')} title={t('settings.appearance.followDay')}>
                    <Switch checked={s.themeFollowsDay} onChange={(v) => s.set({ themeFollowsDay: v })} />
                </Row>
            </Group>
            <Group title={t('settings.appearance.accent')}>
                <div className={styles.swatches}>
                    <button aria-pressed={!s.accent} className={clsx(styles.swatch, styles.swatchAuto)} onClick={() => s.set({ accent: null })} title={t('settings.appearance.themeColor')} type="button">
                        A
                    </button>
                    {ACCENT_PRESETS.map((c) => (
                        <button aria-label={c} aria-pressed={s.accent === c} className={styles.swatch} key={c} onClick={() => s.set({ accent: c })} style={{ background: c }} type="button" />
                    ))}
                    <label className={styles.swatch} style={{ background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)' }} title={t('settings.appearance.custom')}>
                        <input onChange={(e) => s.set({ accent: e.target.value })} type="color" value={s.accent || '#3574fc'} />
                    </label>
                </div>
            </Group>
            <Group>
                <Row title={t('settings.appearance.language')}>
                    <Select onChange={(v) => s.set({ language: v as Language })} options={[{ label: t('settings.appearance.system'), value: 'system' }, ...LANGUAGES.map((l) => ({ label: l.label, value: l.value }))]} value={s.language} />
                </Row>
                <Row description={t('settings.appearance.coverColorsHint')} title={t('settings.appearance.coverColors')}>
                    <Switch checked={s.coverColors} onChange={(v) => s.set({ coverColors: v })} />
                </Row>
                <Row description={t('settings.appearance.playerBlurHint')} title={t('settings.appearance.playerBlur')}>
                    <Switch checked={s.playerBlur} onChange={(v) => s.set({ playerBlur: v })} />
                </Row>
                <Row title={t('settings.appearance.showExplore')}>
                    <Switch checked={s.showExplore} onChange={(v) => s.set({ showExplore: v })} />
                </Row>
            </Group>
        </>
    );
}

/** Opções de memória do app desktop (só Windows por enquanto). */
function MemoryGroup() {
    const { t } = useTranslation();
    const resumeQueue = useSettings((st) => st.resumeQueue);
    const [state, setState] = useState<null | PerformanceState>(null);
    useEffect(() => {
        void window.criolDesktop?.getPerformance().then(setState);
    }, []);
    if (!state?.supported) return null;
    const change = async (patch: Partial<PerformancePrefs>) => {
        const next = await window.criolDesktop!.setPerformance(patch);
        setState({ ...state, ...next });
    };
    const pendingRestart = state.saveMemory !== state.activeSaveMemory;
    return (
        <Group title={t('settings.memory.title')}>
            <Row description={t('settings.memory.saveMemoryHint')} title={t('settings.memory.saveMemory')}>
                <Switch checked={state.saveMemory} onChange={(v) => void change({ saveMemory: v })} />
            </Row>
            {pendingRestart && (
                <Row description={t('settings.memory.restartHint')} title={t('settings.memory.restartTitle')}>
                    <Button icon="refresh" onClick={() => void window.criolDesktop!.relaunch()} size="sm" variant="primary">
                        {t('settings.memory.restart')}
                    </Button>
                </Row>
            )}
            <Row description={resumeQueue ? t('settings.memory.unloadInTrayHint') : t('settings.memory.unloadNeedsQueue')} title={t('settings.memory.unloadInTray')}>
                <Switch checked={state.unloadInTray && resumeQueue} disabled={!resumeQueue} onChange={(v) => void change({ unloadInTray: v })} />
            </Row>
        </Group>
    );
}

function PlaybackSection() {
    const { t } = useTranslation();
    const s = useSettings();
    const seconds = [5, 10, 15, 30, 45, 60].map((n) => ({ label: `${n} s`, value: String(n) }));
    return (
        <>
            <Group>
                <Row description={t('settings.playback.resumeQueueHint')} title={t('settings.playback.resumeQueue')}>
                    <Switch checked={s.resumeQueue} onChange={(v) => s.set({ resumeQueue: v })} />
                </Row>
                {isDesktopApp() && (
                    <Row description={t('settings.playback.closeActionHint')} title={t('settings.playback.closeAction')}>
                        <Select
                            onChange={(v) => s.set({ closeAction: v })}
                            options={(['ask', 'background', 'quit'] as const).map((value) => ({ label: t(`settings.playback.closeActions.${value}`), value }))}
                            value={s.closeAction}
                        />
                    </Row>
                )}
                <Row title={t('settings.playback.skipBack')}>
                    <Select onChange={(v) => s.set({ skipBackSeconds: Number(v) })} options={seconds} value={String(s.skipBackSeconds)} />
                </Row>
                <Row title={t('settings.playback.skipForward')}>
                    <Select onChange={(v) => s.set({ skipForwardSeconds: Number(v) })} options={seconds} value={String(s.skipForwardSeconds)} />
                </Row>
                <Row title={t('settings.playback.showRatings')}>
                    <Switch checked={s.showRatings} onChange={(v) => s.set({ showRatings: v })} />
                </Row>
                <Row description={t('settings.playback.scrobbleHint')} title={t('settings.playback.scrobble')}>
                    <Switch checked={s.scrobble} onChange={(v) => s.set({ scrobble: v })} />
                </Row>
            </Group>
            {window.criolDesktop?.platform === 'win32' && <MemoryGroup />}
            <Group title="Auto DJ">
                <Row description={t('settings.autoDj.hint')} title={t('settings.autoDj.enabled')}>
                    <Switch checked={s.autoDjEnabled} onChange={(v) => s.set({ autoDjEnabled: v })} />
                </Row>
                <Row title={t('settings.autoDj.mode')}>
                    <Select disabled={!s.autoDjEnabled} onChange={(v) => s.set({ autoDjMode: v })} options={[{ label: t('settings.autoDj.songs'), value: 'songs' }, { label: t('settings.autoDj.albums'), value: 'albums' }]} value={s.autoDjMode} />
                </Row>
                <Row title={t('settings.autoDj.strategy')}>
                    <Select disabled={!s.autoDjEnabled} onChange={(v) => s.set({ autoDjStrategy: v })} options={[{ label: t('settings.autoDj.similar'), value: 'similar' }, { label: t('settings.autoDj.random'), value: 'random' }]} value={s.autoDjStrategy} />
                </Row>
                <Row title={t('settings.autoDj.count')}>
                    <Select disabled={!s.autoDjEnabled} onChange={(v) => s.set({ autoDjCount: Number(v) })} options={[1, 3, 5, 10, 20, 50].map((n) => ({ label: String(n), value: String(n) }))} value={String(s.autoDjCount)} />
                </Row>
                <Row description={t('settings.autoDj.timingHint')} title={t('settings.autoDj.timing')}>
                    <Select disabled={!s.autoDjEnabled} onChange={(v) => s.set({ autoDjTiming: Number(v) })} options={[1, 2, 3, 5, 10].map((n) => ({ label: String(n), value: String(n) }))} value={String(s.autoDjTiming)} />
                </Row>
                <Row title={t('settings.autoDj.allowDuplicates')}>
                    <Switch checked={s.autoDjAllowDuplicates} disabled={!s.autoDjEnabled} onChange={(v) => s.set({ autoDjAllowDuplicates: v })} />
                </Row>
            </Group>
        </>
    );
}

export function LyricsSettings() {
    const { t } = useTranslation();
    const s = useSettings();
    const [count, setCount] = useState<null | number>(null);
    const canPick = isDesktopApp() || supportsFolderAccess();

    useEffect(() => {
        let alive = true;
        if (!s.lyricsFolders.length) {
            setCount(null);
            return;
        }
        void refreshLyricsFolders().then((index) => alive && setCount(index.files.size));
        return () => {
            alive = false;
        };
    }, [s.lyricsFolders]);

    const addFolder = async () => {
        try {
            if (window.criolDesktop) {
                const path = await window.criolDesktop.pickFolder(t('settings.lyrics.pick'));
                if (path && !s.lyricsFolders.includes(path)) s.set({ lyricsFolders: [...s.lyricsFolders, path] });
            } else {
                const key = `lyrics-${randomId(8)}`;
                const name = await pickWebFolder(key);
                s.set({ lyricsFolders: [...s.lyricsFolders, `web:${key}:${name}`] });
            }
        } catch (e) {
            if ((e as DOMException)?.name !== 'AbortError') toast.error(String(e));
        }
    };

    return (
        <>
            <Group title={t('settings.lyrics.folders')}>
                <p className={styles.help}>{t('settings.lyrics.foldersHint')}</p>
                {s.lyricsFolders.map((folder) => (
                    <div className={styles.source} key={folder}>
                        <div className={styles.sourceIcon}>
                            <Icon name="folder" size={20} />
                        </div>
                        <div className={styles.rowText}>
                            <strong className="truncate">{lyricsFolderLabel(folder)}</strong>
                            {isWebLyricsFolder(folder) && <span>{t('settings.lyrics.webFolder')}</span>}
                        </div>
                        <IconButton icon="trash" label={t('common.remove')} onClick={() => s.set({ lyricsFolders: s.lyricsFolders.filter((f) => f !== folder) })} size={34} />
                    </div>
                ))}
                <div className={styles.addRow}>
                    <Button disabled={!canPick} icon="add" onClick={() => void addFolder()}>
                        {t('settings.lyrics.add')}
                    </Button>
                    {count !== null && <span className={styles.help}>{t('settings.lyrics.found', { count })}</span>}
                    {!canPick && <span className={styles.help}>{t('settings.lyrics.unsupported')}</span>}
                </div>
            </Group>
            <Group>
                <Row description={t('settings.lyrics.onlineHint')} title={t('settings.lyrics.online')}>
                    <Switch checked={s.lyricsOnline} onChange={(v) => s.set({ lyricsOnline: v })} />
                </Row>
                <Row title={t('settings.lyrics.fontSize')}>
                    <Select onChange={(v) => s.set({ lyricsFontSize: Number(v) })} options={[20, 24, 26, 30, 34, 40].map((n) => ({ label: `${n} px`, value: String(n) }))} value={String(s.lyricsFontSize)} />
                </Row>
            </Group>
        </>
    );
}

/** "312 escutas novas; 4 completadas; nome e foto adicionados ao perfil; 2 resumos mensais atualizados" */
function describeImport(s: ImportSummary, t: ReturnType<typeof useTranslation>['t']) {
    const parts: string[] = [];
    if (s.newListens) parts.push(t('settings.history.importedListens', { count: s.newListens, formatted: s.newListens.toLocaleString() }));
    if (s.completedListens) parts.push(t('settings.history.importedCompleted', { count: s.completedListens }));
    if (s.profileFields.length) {
        const fields = new Intl.ListFormat(document.documentElement.lang || undefined, { type: 'conjunction' }).format(
            s.profileFields.map((f) => t(`settings.history.fields.${f}`)),
        );
        parts.push(t('settings.history.importedProfile', { count: s.profileFields.length, fields }));
    }
    if (s.recaps) parts.push(t('settings.history.importedRecaps', { count: s.recaps }));
    if (!parts.length) return t('settings.history.importedNothing', { count: s.total, formatted: s.total.toLocaleString() });
    const text = parts.join('; ');
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function HistorySection() {
    const { t } = useTranslation();
    const s = useSettings();
    const count = useListening((st) => st.entries.length);
    const sourceId = useLibrary((st) => st.sourceId);
    const fileRef = useRef<HTMLInputElement>(null);

    const exportHistory = () => {
        const blob = new Blob([exportProfileBackup()], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `criol-perfil-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };

    return (
        <Group>
            <Row description={t('settings.history.recordHint')} title={t('settings.history.record')}>
                <Switch checked={s.recordHistory} onChange={(v) => s.set({ recordHistory: v })} />
            </Row>
            <Row description={t('settings.history.count', { count, formatted: count.toLocaleString() })} title={t('settings.history.export')}>
                <Button icon="download" onClick={exportHistory} size="sm">
                    {t('settings.history.exportButton')}
                </Button>
            </Row>
            <Row description={t('settings.history.importHint')} title={t('settings.history.import')}>
                <Button icon="upload" onClick={() => fileRef.current?.click()} size="sm">
                    {t('settings.history.importButton')}
                </Button>
                <input
                    accept="application/json,.json"
                    hidden
                    onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                            const summary = await importProfileBackup(await file.text(), sourceId || '');
                            toast.success(t('settings.history.importedTitle'), describeImport(summary, t));
                        } catch (error) {
                            toast.error(t('settings.history.importFailed'), String(error));
                        }
                    }}
                    ref={fileRef}
                    type="file"
                />
            </Row>
            <Row description={t('settings.history.clearHint')} title={t('settings.history.clear')}>
                <Button
                    disabled={!count}
                    icon="trash"
                    onClick={async () => {
                        if (await confirm(t('settings.history.clear'), t('settings.history.clearConfirm'), t('common.delete'), true)) await clearListeningHistory();
                    }}
                    size="sm"
                    variant="danger"
                >
                    {t('common.delete')}
                </Button>
            </Row>
        </Group>
    );
}

export function SettingsScreen() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { section: param } = useParams();
    const section: SectionId = SECTIONS.includes(param as SectionId) ? (param as SectionId) : 'sources';
    const update = useUpdateNotice();
    return (
        <Page className={styles.settings}>
            <PageTitle>{t('nav.settings')}</PageTitle>
            <Chips onChange={(v) => navigate(routes.settings(v), { replace: true })} options={SECTIONS.map((v) => ({ dot: v === 'about' && Boolean(update), label: t(`settings.sections.${v}`), value: v }))} value={section} />
            <div className={styles.body}>
                {section === 'account' && <AccountSection />}
                {section === 'sources' && <SourcesSection />}
                {section === 'appearance' && <AppearanceSection />}
                {section === 'playback' && <PlaybackSection />}
                {section === 'sound' && <SoundSection />}
                {section === 'lyrics' && <LyricsSettings />}
                {section === 'history' && <HistorySection />}
                {section === 'about' && <AboutSection />}
            </div>
        </Page>
    );
}

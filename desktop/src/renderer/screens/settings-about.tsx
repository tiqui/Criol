import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DOCKER_IMAGE, parseNotes, type Release } from '@shared/updates';

import { checkForUpdates, installUpdate, updateAsset, useUpdates } from '@/app/updates';
import { toast } from '@/components/toast';
import { Button, Switch } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { isDesktopApp } from '@/lib/hooks';
import { useSettings } from '@/settings/store';

import { Group, Row } from './settings-layout';
import styles from './settings.module.css';

const openLink = (url: string) => (window.criolDesktop ? void window.criolDesktop.openExternal(url) : window.open(url, '_blank', 'noopener'));

/** O texto da release (seção do CHANGELOG), com títulos e itens. */
function Notes({ release }: { release: Release }) {
    const blocks = parseNotes(release.notes);
    return (
        <div className={styles.notes}>
            {blocks.map((b, i) =>
                b.type === 'heading' ? (
                    <h4 key={i}>{b.text}</h4>
                ) : b.type === 'item' ? (
                    <p className={styles.noteItem} key={i}>
                        {b.text}
                    </p>
                ) : (
                    <p key={i}>{b.text}</p>
                ),
            )}
        </div>
    );
}

function UpdateCard({ releases }: { releases: Release[] }) {
    const { t } = useTranslation();
    const latest = releases[0];
    const download = useUpdates((s) => s.download);
    const asset = isDesktopApp() ? updateAsset(latest) : null;
    const [copied, setCopied] = useState(false);
    const pct = download && download.total ? Math.round((download.received / download.total) * 100) : 0;

    const update = async () => {
        if (!asset) return openLink(latest.url);
        try {
            await installUpdate(latest);
            // No macOS o instalador abre por cima; no Windows o app fecha sozinho.
            toast.success(t('settings.about.installerOpened'));
        } catch (error) {
            toast.error(t('settings.about.updateFailed'), error instanceof Error ? error.message : undefined);
        }
    };

    return (
        <div className={styles.update}>
            <div className={styles.updateHead}>
                <span className={styles.updateDot} />
                <div>
                    <strong>{t('settings.about.updateTitle', { version: latest.version })}</strong>
                    <span>{latest.publishedAt ? t('settings.about.publishedAt', { date: formatDate(latest.publishedAt, { day: 'numeric', month: 'long', year: 'numeric' }) }) : null}</span>
                </div>
            </div>

            {isDesktopApp() ? (
                <div className={styles.updateActions}>
                    <Button disabled={Boolean(download)} icon="download" onClick={() => void update()} variant="primary">
                        {download ? t('settings.about.downloading', { pct }) : t('settings.about.update')}
                    </Button>
                    <span className={styles.updateHint}>{asset ? t(window.criolDesktop?.platform === 'win32' ? 'settings.about.updateHintWindows' : 'settings.about.updateHintMac') : t('settings.about.updateHintPage')}</span>
                </div>
            ) : (
                <div className={styles.updateActions}>
                    <span className={styles.updateHint}>{t('settings.about.updateHintWeb')}</span>
                    <code className={styles.updateCode}>docker pull {DOCKER_IMAGE}</code>
                    <Button
                        icon={copied ? 'check' : 'copy'}
                        onClick={() => {
                            void navigator.clipboard?.writeText(`docker pull ${DOCKER_IMAGE}`).then(() => setCopied(true));
                        }}
                        size="sm"
                    >
                        {copied ? t('settings.about.copied') : t('settings.about.copy')}
                    </Button>
                </div>
            )}

            <h3 className={styles.notesTitle}>{t('settings.about.whatsNew')}</h3>
            {releases.map((r) => (
                <div key={r.version}>
                    {releases.length > 1 && <h4 className={styles.notesVersion}>{r.version}</h4>}
                    <Notes release={r} />
                </div>
            ))}
        </div>
    );
}

export function AboutSection() {
    const { t } = useTranslation();
    const current = useUpdates((s) => s.current);
    const available = useUpdates((s) => s.available);
    const checking = useUpdates((s) => s.checking);
    const checkedAt = useUpdates((s) => s.checkedAt);
    const error = useUpdates((s) => s.error);
    const notices = useSettings((s) => s.updateNotices);
    const set = useSettings((s) => s.set);
    const [asked, setAsked] = useState(false);

    return (
        <>
            <Group>
                <div className={styles.about}>
                    <img alt="" src="./favicon.svg" />
                    <div>
                        <strong>Criol {current}</strong>
                        <span>{isDesktopApp() ? t('settings.about.desktop') : t('settings.about.web')}</span>
                    </div>
                </div>
                <p className={styles.help}>{t('settings.about.text')}</p>
                {available.length > 0 && <UpdateCard releases={available} />}
                <div className={styles.addRow}>
                    <Button
                        icon="refresh"
                        loading={checking}
                        onClick={async () => {
                            setAsked(true);
                            await checkForUpdates();
                        }}
                        size="sm"
                    >
                        {t('settings.about.check')}
                    </Button>
                    <Button icon="web" onClick={() => openLink('https://github.com/tiqui/Criol')} size="sm">
                        GitHub
                    </Button>
                    <span className={styles.updateHint}>
                        {error && asked
                            ? t('settings.about.checkFailed')
                            : available.length === 0 && checkedAt
                              ? t('settings.about.upToDate')
                              : null}
                    </span>
                </div>
            </Group>
            <Group title={t('settings.about.updates')}>
                <Row description={t('settings.about.noticesHint')} title={t('settings.about.notices')}>
                    <Switch checked={notices} onChange={(v) => set({ updateNotices: v })} />
                </Row>
            </Group>
        </>
    );
}

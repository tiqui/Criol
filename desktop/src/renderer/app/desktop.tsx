import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { TrayState } from '@shared/desktop';

import { openModal } from '@/components/modal';
import { Button } from '@/components/ui';
import i18n from '@/i18n';
import { next, previous, saveQueue, togglePlay, usePlayer } from '@/player/store';
import { settings, useSettings } from '@/settings/store';

import styles from './desktop.module.css';

function CloseQuestion({ onAnswer }: { onAnswer: (action: 'background' | 'quit') => void }) {
    const { t } = useTranslation();
    const [remember, setRemember] = useState(false);
    const answer = (action: 'background' | 'quit') => {
        if (remember) settings().set({ closeAction: action });
        onAnswer(action);
    };
    return (
        <div className={styles.question}>
            <p>{t('desktop.close.text')}</p>
            <label>
                <input checked={remember} onChange={(e) => setRemember(e.target.checked)} type="checkbox" />
                <span>
                    {t('desktop.close.remember')}
                    <small>{t('desktop.close.rememberHint')}</small>
                </span>
            </label>
            <div className={styles.actions}>
                <Button onClick={() => answer('quit')}>{t('desktop.close.quit')}</Button>
                <Button autoFocus onClick={() => answer('background')} variant="primary">
                    {t('desktop.close.background')}
                </Button>
            </div>
        </div>
    );
}

/** App desktop: pergunta ao fechar a janela e mantém o ícone da bandeja em dia com o player. */
export function startDesktop() {
    const api = window.criolDesktop;
    if (!api) return;

    let asking = false;
    api.onCloseRequest(() => {
        if (asking) return;
        asking = true;
        openModal({
            onClose: () => {
                asking = false;
            },
            render: (close) => (
                <CloseQuestion
                    onAnswer={(action) => {
                        close();
                        api.answerClose(action);
                    }}
                />
            ),
            size: 'sm',
            title: i18n.t('desktop.close.title'),
        });
    });
    api.setCloseAction(settings().closeAction);
    useSettings.subscribe((s, prev) => {
        if (s.closeAction !== prev.closeAction) api.setCloseAction(s.closeAction);
    });

    // Escondido e pausado na bandeja: o app pode fechar a janela para liberar memória. Só deixa se
    // a fila volta ao abrir de novo (senão a pessoa perderia o que estava ouvindo).
    api.onWillUnload(() => {
        const { status } = usePlayer.getState();
        if (!settings().resumeQueue || status === 'playing' || status === 'loading') return false;
        saveQueue();
        return true;
    });

    api.onPlayerCommand((command) => {
        if (command === 'toggle') togglePlay();
        else if (command === 'next') void next(true);
        else previous();
    });
    let sent = '';
    const update = () => {
        const { index, queue, status } = usePlayer.getState();
        const song = queue[index]?.song;
        const look = getComputedStyle(document.documentElement);
        const state: TrayState = {
            colors: {
                border: look.getPropertyValue('--border'),
                fg: look.getPropertyValue('--fg'),
                hover: look.getPropertyValue('--hover'),
                muted: look.getPropertyValue('--fg-muted'),
                surface: look.getPropertyValue('--surface'),
            },
            labels: {
                next: i18n.t('desktop.tray.next'),
                nothing: i18n.t('player.nothingPlaying'),
                open: i18n.t('desktop.tray.open'),
                pause: i18n.t('player.pause'),
                play: i18n.t('player.play'),
                previous: i18n.t('desktop.tray.previous'),
                quit: i18n.t('desktop.tray.quit'),
            },
            playing: status === 'playing' || status === 'loading',
            song: song ? [song.title, song.artist].filter(Boolean).join(' · ') : '',
        };
        const key = JSON.stringify(state);
        if (key === sent) return;
        sent = key;
        api.updateTray(state);
    };
    update();
    usePlayer.subscribe(update);
    i18n.on('languageChanged', update);
    // Tema: as cores moram no style do <html> (styles/themes.ts).
    new MutationObserver(update).observe(document.documentElement, { attributeFilter: ['style'] });
}

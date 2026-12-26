import { useTranslation } from 'react-i18next';

import i18n from '@/i18n';
import { setPlaylistImage } from '@/library/store';
import { imageFileToDataUrl, ImageTooBigError, MB } from '@/lib/images';
import type { Playlist } from '@/sources/types';

import { Cover } from './cover';
import { Icon } from './icon';
import styles from './playlist-cover.module.css';
import { toast } from './toast';

export const PLAYLIST_GIF_MAX = 2 * MB;

/** Abre o seletor de arquivo e usa a imagem escolhida como capa da playlist (600×600 ou GIF). */
export function pickPlaylistImage(playlistId: string) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
            setPlaylistImage(playlistId, await imageFileToDataUrl(file, { height: 600, maxGifBytes: PLAYLIST_GIF_MAX, width: 600 }));
        } catch (error) {
            if (error instanceof ImageTooBigError) toast.error(i18n.t('profile.gifTooBig', { size: error.maxBytes / MB }));
            else toast.error(i18n.t('profile.photoFailed'));
        }
    };
    input.click();
}

/** Capa no topo da página da playlist: clicar troca a imagem. */
export function PlaylistCover({ cover, image, playlist }: { cover: null | string; image: null | string; playlist: Playlist }) {
    const { t } = useTranslation();
    return (
        <button aria-label={t('playlist.chooseImage')} className={styles.button} onClick={() => pickPlaylistImage(playlist.id)} title={t('playlist.chooseImage')} type="button">
            <Cover coverId={cover} icon="playlist" seed={playlist.id} size="lg" src={image} />
            <span className={styles.overlay}>
                <Icon name="image" size={34} />
                <span>{t('playlist.chooseImage')}</span>
            </span>
        </button>
    );
}

import clsx from 'clsx';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { Cover } from '@/components/cover';
import { Icon } from '@/components/icon';
import { useLibrary } from '@/library/store';
import { type RecentKind, type RecentSearch, useRecentSearches } from '@/library/recent-searches';
import { routes } from '@/lib/nav';
import { playSongs } from '@/player/store';
import { useSources } from '@/sources/store';

import styles from './recent-searches.module.css';

const EMPTY: RecentSearch[] = [];

/** Guarda na lista de recentes da fonte ativa. */
export function useRememberSearch() {
    const sourceId = useSources((s) => s.activeId);
    return useCallback(
        (kind: RecentKind, id: string) => {
            if (sourceId) useRecentSearches.getState().add(sourceId, { id, kind });
        },
        [sourceId],
    );
}

interface Resolved {
    entry: RecentSearch;
    title: string;
    subtitle: string;
    cover?: { coverId: null | string; fallbackIds?: string[]; round?: boolean; seed: string };
    open: () => void;
}

/** Buscas recentes da fonte ativa, com nome e capa vindos da biblioteca. */
export function useRecentItems() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const sourceId = useSources((s) => s.activeId);
    const entries = useRecentSearches((s) => (sourceId && s.bySource[sourceId]) || EMPTY);
    const library = useLibrary((s) => s.library);

    return useMemo(() => {
        const out: Resolved[] = [];
        for (const entry of entries) {
            if (entry.kind === 'query') {
                out.push({ entry, open: () => navigate(routes.search(entry.id)), subtitle: t('search.recentQuery'), title: entry.id });
            } else if (entry.kind === 'song') {
                const song = library.songsById.get(entry.id);
                if (song)
                    out.push({
                        cover: { coverId: song.coverId, seed: song.albumId },
                        entry,
                        open: () => playSongs([song], 0),
                        subtitle: `${t('library.song')} · ${song.artist}`,
                        title: song.title,
                    });
            } else if (entry.kind === 'album') {
                const album = library.albumsById.get(entry.id);
                if (album)
                    out.push({
                        cover: { coverId: album.coverId, seed: album.id },
                        entry,
                        open: () => navigate(routes.album(album.id)),
                        subtitle: `${t('library.album')} · ${album.artist}`,
                        title: album.name,
                    });
            } else if (entry.kind === 'artist') {
                const artist = library.artistsById.get(entry.id);
                if (artist)
                    out.push({
                        cover: { coverId: artist.coverId, round: true, seed: artist.id },
                        entry,
                        open: () => navigate(routes.artist(artist.id)),
                        subtitle: t('library.artist'),
                        title: artist.name,
                    });
            } else if (entry.kind === 'genre') {
                const genre = library.genresById.get(entry.id);
                if (genre)
                    out.push({
                        cover: { coverId: genre.coverId, fallbackIds: genre.coverIds, seed: genre.id },
                        entry,
                        open: () => navigate(routes.genre(genre.id)),
                        subtitle: t('library.genre'),
                        title: genre.name,
                    });
            }
        }
        return out;
    }, [entries, library, navigate, t]);
}

interface Props {
    className?: string;
    /** Chamado depois de abrir um item (fecha a caixa). */
    onPick?: () => void;
    /** 'page' mostra como seção da tela de busca (celular). */
    variant?: 'dropdown' | 'page';
}

export function RecentSearches({ className, onPick, variant = 'dropdown' }: Props) {
    const { t } = useTranslation();
    const items = useRecentItems();
    const sourceId = useSources((s) => s.activeId);
    const remember = useRememberSearch();
    if (!items.length || !sourceId) return null;

    return (
        <div className={clsx(styles.box, variant === 'page' && styles.page, className)}>
            <div className={styles.head}>
                <strong>{t('search.recent')}</strong>
                <button className={styles.clear} onClick={() => useRecentSearches.getState().clear(sourceId)} type="button">
                    {t('search.clearRecent')}
                </button>
            </div>
            <ul className={styles.list}>
                {items.map((item) => (
                    <li key={`${item.entry.kind}:${item.entry.id}`}>
                        <button
                            className={styles.item}
                            onClick={() => {
                                remember(item.entry.kind, item.entry.id);
                                item.open();
                                onPick?.();
                            }}
                            type="button"
                        >
                            <span className={clsx(styles.cover, !item.cover && styles.coverIcon)}>
                                {item.cover ? (
                                    <Cover coverId={item.cover.coverId} fallbackIds={item.cover.fallbackIds} icon={item.cover.round ? 'user' : undefined} round={item.cover.round} seed={item.cover.seed} size="sm" />
                                ) : (
                                    <Icon name="history" size={18} />
                                )}
                            </span>
                            <span className={styles.text}>
                                <span className="truncate">{item.title}</span>
                                <small className="truncate">{item.subtitle}</small>
                            </span>
                        </button>
                        <button
                            aria-label={t('search.removeRecent')}
                            className={styles.remove}
                            onClick={() => useRecentSearches.getState().remove(sourceId, item.entry)}
                            title={t('search.removeRecent')}
                            type="button"
                        >
                            <Icon name="close" size={16} />
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

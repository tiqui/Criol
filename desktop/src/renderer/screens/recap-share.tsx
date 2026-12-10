import type { TFunction } from 'i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openModal } from '@/components/modal';
import { toast } from '@/components/toast';
import { Button, Chips, Segmented, Spinner, Switch } from '@/components/ui';
import i18n from '@/i18n';
import { formatListenMinutes } from '@/insights/format-minutes';
import { monthKey } from '@/insights/listening-db';
import { msToMinutes, type RankedItem } from '@/insights/listening-stats';
import { formatMonth } from '@/insights/monthly-recap';
import { type MonthlyRecap, useProfile } from '@/insights/profile-store';
import {
    CARD_ARTS,
    CARD_CONTENTS,
    CARD_LISTS,
    CARD_SECTIONS,
    type CardArt,
    type CardContent,
    type CardData,
    type CardFormat,
    type CardItem,
    type CardList,
    type CardOptions,
    cardPalettes,
    type CardSection,
    drawShareCard,
} from '@/insights/share-card';
import { useProfileName } from '@/layout/profile-avatar';
import { formatDate, formatNumber } from '@/lib/format';
import { libraryState } from '@/library/store';
import { resolveIdbArt } from '@/sources/local-web';
import { getActiveConfig, getSource } from '@/sources/store';

import styles from './recap-share.module.css';

const COVER_SIZE = 800;

/** Capa pronta para o canvas (via fetch, para a imagem poder ser salva). Null se não der. */
async function loadCover(coverId: string): Promise<ImageBitmap | null> {
    try {
        const config = getActiveConfig();
        let url = config && getSource(config).coverUrl(coverId, COVER_SIZE);
        if (url?.startsWith('idb-art:')) url = await resolveIdbArt(url);
        if (!url) return null;
        const response = await fetch(url);
        return response.ok ? await createImageBitmap(await response.blob()) : null;
    } catch {
        return null;
    }
}

function coverOf(list: CardList, item: RankedItem) {
    const { library } = libraryState();
    if (list === 'genres') return null;
    if (list === 'artists') return library.artistByName(item.name)?.coverId || item.imageId;
    if (list === 'songs') return library.songsById.get(item.id)?.coverId || item.imageId;
    return library.albumsById.get(item.id)?.coverId || item.imageId;
}

/** Junta os textos e as capas do resumo. */
async function buildCardData(recap: MonthlyRecap, t: TFunction): Promise<CardData> {
    const { language } = i18n;
    const minutes = (ms: number) => formatListenMinutes(t, ms, language);
    const source: Record<CardList, RankedItem[]> = { albums: recap.topAlbums, artists: recap.topArtists, genres: recap.topGenres, songs: recap.topSongs };
    const covers = new Map<string, Promise<ImageBitmap | null>>();
    const toItems = (list: CardList) =>
        Promise.all(
            source[list].slice(0, 5).map(async (item): Promise<CardItem> => {
                const id = coverOf(list, item);
                if (id && !covers.has(id)) covers.set(id, loadCover(id));
                return {
                    detail: minutes(item.listenedMs),
                    image: id ? await covers.get(id)! : null,
                    name: item.name,
                    share: item.listenedMs / Math.max(1, source[list][0].listenedMs),
                    subtitle: item.subtitle || '',
                };
            }),
        );
    const [artists, songs, albums, genres] = await Promise.all(CARD_LISTS.map(toItems));

    const [year, month] = recap.month.split('-').map(Number);
    const dayCount = new Date(year, month, 0).getDate();
    const name = formatMonth(recap.month);
    const change = recap.previousTotalMs ? Math.round(((recap.totalMs - recap.previousTotalMs) / recap.previousTotalMs) * 100) : null;
    const facts: string[] = [];
    if (recap.busiestDay) {
        const day = formatDate(new Date(`${recap.busiestDay.day}T12:00:00`).getTime(), { day: 'numeric', month: 'long' });
        facts.push(t('recap.share.busiestFact', { day, minutes: minutes(recap.busiestDay.ms) }));
    }
    if (change !== null) facts.push(change >= 0 ? t('recap.more', { percent: change }) : t('recap.less', { percent: -change }));
    return {
        days: Array.from({ length: dayCount }, (_, i) => msToMinutes(recap.byDay[`${recap.month}-${String(i + 1).padStart(2, '0')}`] || 0)),
        facts,
        labels: {
            albums: t('recap.share.labels.albums'),
            artistOfMonth: t('recap.share.labels.artistOfMonth'),
            artists: t('recap.share.labels.artists'),
            genres: t('recap.share.labels.genres'),
            minutes: t('recap.share.labels.minutes'),
            songOfMonth: t('recap.share.labels.songOfMonth'),
            songs: t('recap.share.labels.songs'),
        },
        lists: { albums, artists, genres, songs },
        minutes: formatNumber(msToMinutes(recap.totalMs)),
        month: recap.month,
        monthName: name.charAt(0).toUpperCase() + name.slice(1),
        name: '',
        note: recap.month === monthKey(new Date()) ? t('recap.soFar').toLowerCase() : '',
        numbers: [
            { label: t('profile.playsLabel'), value: formatNumber(recap.plays) },
            { label: t('recap.activeDays'), value: String(recap.activeDays) },
            recap.newArtists > 0
                ? { label: t('recap.newArtists'), value: formatNumber(recap.newArtists) }
                : { label: t('recap.artists'), value: formatNumber(recap.uniqueArtists) },
        ],
        year: recap.month.slice(0, 4),
    };
}

/** Cartão num canvas; `width` é a resolução do desenho, o tamanho na tela vem do CSS. */
function CardCanvas({ className, data, label, options, width }: { className?: string; data: CardData; label: string; options: CardOptions; width: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        if (ref.current) drawShareCard(ref.current, data, options, width);
    }, [data, options, width]);
    return <canvas aria-label={label} className={className} ref={ref} role="img" />;
}

const toBlob = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.94));

function ShareRecap({ recap }: { recap: MonthlyRecap }) {
    const { t } = useTranslation();
    const accent = useProfile((s) => s.accent);
    const profileName = useProfileName();
    const palettes = useMemo(() => cardPalettes(accent), [accent]);
    const [base, setBase] = useState<CardData | null>(null);
    const [content, setContent] = useState<CardContent>('full');
    const [art, setArt] = useState<CardArt>('vinyl');
    const [paletteId, setPaletteId] = useState('night');
    const [format, setFormat] = useState<CardFormat>('story');
    const [sections, setSections] = useState<ReadonlySet<CardSection>>(() => new Set<CardSection>(['cover', 'artists', 'songs', 'minutes']));
    const [showName, setShowName] = useState(true);

    useEffect(() => {
        let alive = true;
        void buildCardData(recap, t).then((data) => alive && setBase(data));
        return () => {
            alive = false;
        };
    }, [recap, t]);

    const data = useMemo(() => base && { ...base, name: showName ? profileName : '' }, [base, profileName, showName]);
    const palette = palettes.find((p) => p.id === paletteId) || palettes[0];
    const options = useMemo<CardOptions>(() => ({ art, content, format, palette, sections }), [art, content, format, palette, sections]);

    if (!data) {
        return (
            <div className={styles.loading}>
                <Spinner size={28} />
            </div>
        );
    }

    // Só oferece o que o mês tem (bibliotecas sem gênero, por exemplo).
    const needs: Partial<Record<CardContent, CardList>> = { albums: 'albums', artist: 'artists', artists: 'artists', genres: 'genres', song: 'songs', songs: 'songs' };
    const contents = CARD_CONTENTS.filter((c) => !needs[c] || data.lists[needs[c]].length > 0);
    const available = CARD_SECTIONS.filter((s) => !(s in data.lists) || data.lists[s as CardList].length > 0);

    const render = async (type: 'jpeg' | 'png') => {
        const canvas = document.createElement('canvas');
        drawShareCard(canvas, data, options);
        const blob = await toBlob(canvas, `image/${type}`);
        if (!blob) toast.error(t('recap.share.failed'));
        return blob;
    };
    const fileName = (ext: string) => `criol-${recap.month}-${content}-${format}.${ext}`;
    const save = async (type: 'jpeg' | 'png') => {
        const blob = await render(type);
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName(type === 'png' ? 'png' : 'jpg');
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    // Copiar e compartilhar só existem em endereço seguro (https ou localhost) e no app.
    const canCopy = typeof ClipboardItem !== 'undefined' && Boolean(navigator.clipboard?.write);
    const canShare = Boolean(navigator.canShare?.({ files: [new File([''], 'criol.png', { type: 'image/png' })] }));
    const copy = async () => {
        const blob = await render('png');
        if (!blob) return;
        try {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            toast.success(t('recap.share.copied'));
        } catch {
            toast.error(t('recap.share.failed'));
        }
    };
    const share = async () => {
        const blob = await render('png');
        if (!blob) return;
        // Fechar a janela de compartilhar também cai aqui: não é erro.
        await navigator.share({ files: [new File([blob], fileName('png'), { type: 'image/png' })] }).catch(() => undefined);
    };

    return (
        <div className={styles.share}>
            <div className={styles.preview}>
                <CardCanvas className={styles.card} data={data} label={t('recap.share.preview')} options={options} width={1080} />
            </div>
            <div className={styles.controls}>
                <section>
                    <h3>{t('recap.share.content')}</h3>
                    <div className={styles.wrapChips}>
                        <Chips onChange={setContent} options={contents.map((c) => ({ label: t(`recap.share.contents.${c}`), value: c }))} value={content} />
                    </div>
                    {content === 'custom' && (
                        <div className={styles.sections}>
                            {available.map((section) => (
                                <label key={section}>
                                    <input
                                        checked={sections.has(section)}
                                        onChange={(e) => {
                                            const next = new Set(sections);
                                            if (e.target.checked) next.add(section);
                                            else next.delete(section);
                                            setSections(next);
                                        }}
                                        type="checkbox"
                                    />
                                    {t(`recap.share.sections.${section}`)}
                                </label>
                            ))}
                        </div>
                    )}
                </section>
                <section>
                    <h3>{t('recap.share.style')}</h3>
                    <div className={styles.arts}>
                        {CARD_ARTS.map((a) => (
                            <button aria-pressed={a === art} key={a} onClick={() => setArt(a)} type="button">
                                <CardCanvas data={data} label="" options={{ ...options, art: a }} width={216} />
                                <span>{t(`recap.share.arts.${a}`)}</span>
                            </button>
                        ))}
                    </div>
                </section>
                {art !== 'cover' && (
                    <section>
                        <h3>{t('recap.share.colors')}</h3>
                        <div className={styles.palettes}>
                            {palettes.map((p) => (
                                <button
                                    aria-label={t(`recap.share.palettes.${p.id}`)}
                                    aria-pressed={p.id === palette.id}
                                    key={p.id}
                                    onClick={() => setPaletteId(p.id)}
                                    style={{ background: `conic-gradient(from 200deg, ${p.bg} 0 50%, ${p.colors[0]} 50% 75%, ${p.colors[1]} 75%)` }}
                                    title={t(`recap.share.palettes.${p.id}`)}
                                    type="button"
                                />
                            ))}
                        </div>
                    </section>
                )}
                <section className={styles.row}>
                    <h3>{t('recap.share.format')}</h3>
                    <Segmented
                        onChange={setFormat}
                        options={[
                            { label: t('recap.share.story'), value: 'story' },
                            { label: t('recap.share.post'), value: 'post' },
                        ]}
                        value={format}
                    />
                </section>
                {profileName && (
                    <section className={styles.row}>
                        <h3>{t('recap.share.showName')}</h3>
                        <Switch checked={showName} label={t('recap.share.showName')} onChange={setShowName} />
                    </section>
                )}
                <div className={styles.actions}>
                    {canShare && (
                        <Button icon="upload" onClick={() => void share()} variant="primary">
                            {t('recap.share.share')}
                        </Button>
                    )}
                    <Button icon="download" onClick={() => void save('png')} variant={canShare ? 'secondary' : 'primary'}>
                        PNG
                    </Button>
                    <Button icon="download" onClick={() => void save('jpeg')}>
                        JPG
                    </Button>
                    {canCopy && (
                        <Button icon="image" onClick={() => void copy()}>
                            {t('recap.share.copy')}
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
}

/** Abre o criador de imagem do resumo mensal. */
export const openShareRecap = (recap: MonthlyRecap) =>
    openModal({ render: () => <ShareRecap recap={recap} />, size: 'lg', title: i18n.t('recap.share.title') });

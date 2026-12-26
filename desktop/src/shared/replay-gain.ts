/**
 * Volume igual entre as músicas (ReplayGain): o ganho vem das tags dos arquivos, do Navidrome
 * (OpenSubsonic "replayGain") ou do Jellyfin ("NormalizationGain").
 */
import type { ReplayGainInfo, Song } from './types';

export interface ReplayGainOptions {
    mode: 'album' | 'off' | 'track';
    /** dB somados ao ganho. */
    preamp: number;
    /** dB das músicas sem tag. */
    fallback: number;
    /** Não passa do pico da música. */
    preventClipping: boolean;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Tira o que serve das tags lidas pelo music-metadata (sempre devolve um objeto: "já li"). */
export function replayGainFromTags(common: null | Record<string, unknown> | undefined): ReplayGainInfo {
    const db = (key: string) => num((common?.[key] as { dB?: unknown } | undefined)?.dB);
    const ratio = (key: string) => num((common?.[key] as { ratio?: unknown } | undefined)?.ratio);
    const info: ReplayGainInfo = {};
    const trackGain = db('replaygain_track_gain');
    const albumGain = db('replaygain_album_gain');
    const trackPeak = ratio('replaygain_track_peak') ?? num(common?.replaygain_track_peak_ratio);
    const albumPeak = ratio('replaygain_album_peak');
    if (trackGain !== undefined) info.trackGain = trackGain;
    if (albumGain !== undefined) info.albumGain = albumGain;
    if (trackPeak !== undefined && trackPeak > 0) info.trackPeak = trackPeak;
    if (albumPeak !== undefined && albumPeak > 0) info.albumPeak = albumPeak;
    return info;
}

/** O objeto "replayGain" do OpenSubsonic. */
export function replayGainFromSubsonic(raw: unknown): ReplayGainInfo | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as Record<string, unknown>;
    const info: ReplayGainInfo = {};
    if (num(r.trackGain) !== undefined) info.trackGain = num(r.trackGain);
    if (num(r.albumGain) !== undefined) info.albumGain = num(r.albumGain);
    if ((num(r.trackPeak) || 0) > 0) info.trackPeak = num(r.trackPeak);
    if ((num(r.albumPeak) || 0) > 0) info.albumPeak = num(r.albumPeak);
    return Object.keys(info).length ? info : undefined;
}

/** Multiplicador de volume da música (1 = sem mudança). */
export function replayGainFactor(song: null | Pick<Song, 'replayGain'> | undefined, options: ReplayGainOptions): number {
    if (options.mode === 'off' || !song) return 1;
    const rg = song.replayGain || {};
    const gain = options.mode === 'album' ? (rg.albumGain ?? rg.trackGain) : (rg.trackGain ?? rg.albumGain);
    const peak = options.mode === 'album' ? (rg.albumPeak ?? rg.trackPeak) : (rg.trackPeak ?? rg.albumPeak);
    const db = (gain ?? options.fallback) + options.preamp;
    let factor = 10 ** (db / 20);
    if (options.preventClipping && peak && gain !== undefined) factor = Math.min(factor, 1 / peak);
    // Limites de segurança: no máximo +12 dB e -40 dB.
    return Math.min(3.98, Math.max(0.01, factor));
}

/** Equalizador de 10 faixas: frequências, limites e predefinições. */

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_MAX_DB = 12;

export interface EqPreset {
    id: string;
    bands: number[];
}

export const EQ_PRESETS: EqPreset[] = [
    { bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], id: 'flat' },
    { bands: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], id: 'bass' },
    { bands: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6], id: 'treble' },
    { bands: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1], id: 'vocal' },
    { bands: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4], id: 'rock' },
    { bands: [-1, 0, 2, 3, 4, 3, 1, 0, -1, -1], id: 'pop' },
    { bands: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3], id: 'jazz' },
    { bands: [5, 4, 1, 0, -2, 1, 0, 1, 4, 5], id: 'electronic' },
    { bands: [5, 4, 1, 2, -1, -1, 1, 1, 2, 3], id: 'hiphop' },
    { bands: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4], id: 'classical' },
    { bands: [3, 3, 2, 1, 1, 1, 2, 2, 2, 1], id: 'acoustic' },
    { bands: [5, 4, 0, 0, -2, 0, -1, 0, 4, 2], id: 'loudness' },
];

export const presetBands = (id: string) => EQ_PRESETS.find((p) => p.id === id)?.bands || null;

/** Qual predefinição bate com as faixas (ou "custom"). */
export const matchPreset = (bands: number[]) => EQ_PRESETS.find((p) => p.bands.every((v, i) => Math.abs(v - (bands[i] || 0)) < 0.05))?.id || 'custom';

/** Garante 10 faixas dentro dos limites (configurações antigas ou vindas de outro aparelho). */
export const normalizeBands = (bands: unknown): number[] =>
    EQ_FREQUENCIES.map((_, i) => {
        const v = Array.isArray(bands) ? Number(bands[i]) : 0;
        return Number.isFinite(v) ? Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, v)) : 0;
    });

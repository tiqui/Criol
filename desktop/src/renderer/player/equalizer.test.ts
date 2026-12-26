import { describe, expect, it } from 'vitest';

import { EQ_PRESETS, matchPreset, normalizeBands } from './equalizer';

describe('equalizador', () => {
    it('reconhece a predefinição pelas faixas', () => {
        expect(matchPreset([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe('flat');
        expect(matchPreset(EQ_PRESETS.find((p) => p.id === 'rock')!.bands)).toBe('rock');
        expect(matchPreset([1, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe('custom');
    });

    it('arruma faixas faltando ou fora do limite', () => {
        expect(normalizeBands([20, -20, 'x'])).toEqual([12, -12, 0, 0, 0, 0, 0, 0, 0, 0]);
        expect(normalizeBands(null)).toHaveLength(10);
        for (const p of EQ_PRESETS) expect(p.bands).toHaveLength(10);
    });
});

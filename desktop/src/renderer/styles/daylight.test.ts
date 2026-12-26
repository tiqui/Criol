import { describe, expect, it } from 'vitest';

import { dayNightPair, isNight, resolvePalette } from './daylight';

const at = (h: number, m = 0) => isNight(h * 60 + m);

describe('tema seguindo o dia', () => {
    it('claro das 6h às 18h, escuro no resto', () => {
        expect(at(5, 59)).toBe(true);
        expect(at(6)).toBe(false);
        expect(at(12)).toBe(false);
        expect(at(17, 59)).toBe(false);
        expect(at(18)).toBe(true);
        expect(at(23)).toBe(true);
        expect(at(0)).toBe(true);
    });

    it('o tema escolhido é uma das pontas', () => {
        expect(dayNightPair('nord').map((p) => p.id)).toEqual(['default-light', 'nord']);
        expect(dayNightPair('catppuccin-latte').map((p) => p.id)).toEqual(['catppuccin-latte', 'default-dark']);
        expect(resolvePalette('nord', false).id).toBe('nord');
        expect(resolvePalette('nord', true, new Date(2026, 10, 26, 9)).id).toBe('default-light');
        expect(resolvePalette('nord', true, new Date(2026, 10, 26, 19)).id).toBe('nord');
        expect(resolvePalette('catppuccin-latte', true, new Date(2026, 10, 26, 19)).id).toBe('default-dark');
    });
});

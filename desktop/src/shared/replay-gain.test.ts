import { describe, expect, it } from 'vitest';

import { replayGainFactor, replayGainFromSubsonic, replayGainFromTags } from './replay-gain';

const opts = { fallback: 0, mode: 'track' as const, preamp: 0, preventClipping: true };

describe('volume igual (ReplayGain)', () => {
    it('lê as tags do music-metadata e o objeto do OpenSubsonic', () => {
        expect(replayGainFromTags({ replaygain_album_gain: { dB: -7, ratio: 0.2 }, replaygain_track_gain: { dB: -6.5, ratio: 0.22 }, replaygain_track_peak: { dB: -0.1, ratio: 0.98 } })).toEqual({
            albumGain: -7,
            trackGain: -6.5,
            trackPeak: 0.98,
        });
        expect(replayGainFromTags(null)).toEqual({});
        expect(replayGainFromSubsonic({ albumGain: -8, trackGain: -5, trackPeak: 0 })).toEqual({ albumGain: -8, trackGain: -5 });
        expect(replayGainFromSubsonic({})).toBeUndefined();
    });

    it('calcula o multiplicador pelo modo escolhido', () => {
        const song = { replayGain: { albumGain: -12, trackGain: -6 } };
        expect(replayGainFactor(song, { ...opts, mode: 'off' })).toBe(1);
        expect(replayGainFactor(song, opts)).toBeCloseTo(0.501, 3);
        expect(replayGainFactor(song, { ...opts, mode: 'album' })).toBeCloseTo(0.251, 3);
        expect(replayGainFactor(song, { ...opts, preamp: 6 })).toBeCloseTo(1, 2);
    });

    it('usa o padrão sem tag e não passa do pico', () => {
        expect(replayGainFactor({}, { ...opts, fallback: -6 })).toBeCloseTo(0.501, 3);
        expect(replayGainFactor({ replayGain: { trackGain: 6, trackPeak: 0.8 } }, opts)).toBeCloseTo(1.25, 3);
        expect(replayGainFactor({ replayGain: { trackGain: 6, trackPeak: 0.8 } }, { ...opts, preventClipping: false })).toBeCloseTo(1.995, 3);
    });
});

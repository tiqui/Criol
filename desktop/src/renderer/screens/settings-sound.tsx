import clsx from 'clsx';
import { useTranslation } from 'react-i18next';

import { Select, Switch } from '@/components/ui';
import { EQ_FREQUENCIES, EQ_MAX_DB, EQ_PRESETS, matchPreset, normalizeBands, presetBands } from '@/player/equalizer';
import { equalizerAvailable } from '@/player/store';
import { useSettings } from '@/settings/store';

import { Group, Row } from './settings-layout';
import styles from './settings.module.css';

const formatDb = (db: number) => `${db > 0 ? '+' : ''}${Math.round(db * 10) / 10} dB`;
const formatHz = (hz: number) => (hz >= 1000 ? `${hz / 1000}k` : String(hz));

function Range({ disabled, label, max, min, onChange, step = 1, suffix, value }: { value: number; min: number; max: number; step?: number; label: string; suffix: string; disabled?: boolean; onChange: (value: number) => void }) {
    return (
        <div className={styles.range}>
            <input aria-label={label} disabled={disabled} max={max} min={min} onChange={(e) => onChange(Number(e.target.value))} step={step} type="range" value={value} />
            <span>{suffix}</span>
        </div>
    );
}

function Equalizer() {
    const { t } = useTranslation();
    const s = useSettings();
    const bands = normalizeBands(s.eqBands);
    const preset = matchPreset(bands);
    const off = !s.eqEnabled;
    const setBand = (i: number, value: number) => {
        const next = [...bands];
        next[i] = value;
        s.set({ eqBands: next, eqPreset: matchPreset(next) });
    };
    return (
        <Group title={t('settings.sound.eq')}>
            <Row description={equalizerAvailable() ? t('settings.sound.eqHint') : t('settings.sound.eqUnavailable')} title={t('settings.sound.eqEnabled')}>
                <Switch checked={s.eqEnabled} onChange={(v) => s.set({ eqEnabled: v })} />
            </Row>
            <Row title={t('settings.sound.eqPreset')}>
                <Select
                    disabled={off}
                    onChange={(v) => {
                        const next = presetBands(v);
                        if (next) s.set({ eqBands: [...next], eqPreset: v });
                    }}
                    options={[
                        ...EQ_PRESETS.map((p) => ({ label: t(`settings.sound.presets.${p.id}`), value: p.id })),
                        ...(preset === 'custom' ? [{ label: t('settings.sound.presets.custom'), value: 'custom' }] : []),
                    ]}
                    value={preset}
                />
            </Row>
            <div className={clsx(styles.eq, off && styles.eqOff)}>
                <div className={styles.eqBand}>
                    <span className={styles.eqValue}>{formatDb(s.eqPreamp)}</span>
                    <input aria-label={t('settings.sound.eqPreamp')} disabled={off} max={EQ_MAX_DB} min={-EQ_MAX_DB} onChange={(e) => s.set({ eqPreamp: Number(e.target.value) })} onDoubleClick={() => s.set({ eqPreamp: 0 })} step={0.5} type="range" value={s.eqPreamp} />
                    <span className={styles.eqLabel}>{t('settings.sound.eqPreampShort')}</span>
                </div>
                <span className={styles.eqDivider} />
                {EQ_FREQUENCIES.map((hz, i) => (
                    <div className={styles.eqBand} key={hz}>
                        <span className={styles.eqValue}>{formatDb(bands[i])}</span>
                        <input aria-label={`${formatHz(hz)} Hz`} disabled={off} max={EQ_MAX_DB} min={-EQ_MAX_DB} onChange={(e) => setBand(i, Number(e.target.value))} onDoubleClick={() => setBand(i, 0)} step={0.5} type="range" value={bands[i]} />
                        <span className={styles.eqLabel}>{formatHz(hz)}</span>
                    </div>
                ))}
            </div>
            <p className={styles.help} style={{ paddingBottom: 14 }}>
                {t('settings.sound.eqTip')}
            </p>
        </Group>
    );
}

export function SoundSection() {
    const { t } = useTranslation();
    const s = useSettings();
    const rgOff = s.replayGainMode === 'off';
    const db = (values: number[]) => values.map((v) => ({ label: formatDb(v), value: String(v) }));
    return (
        <>
            <Group title={t('settings.sound.replayGain')}>
                <Row description={t('settings.sound.replayGainHint')} title={t('settings.sound.replayGainMode')}>
                    <Select
                        onChange={(v) => s.set({ replayGainMode: v })}
                        options={(['off', 'track', 'album'] as const).map((value) => ({ label: t(`settings.sound.replayGainModes.${value}`), value }))}
                        value={s.replayGainMode}
                    />
                </Row>
                <Row description={t('settings.sound.preampHint')} title={t('settings.sound.preamp')}>
                    <Select disabled={rgOff} onChange={(v) => s.set({ replayGainPreamp: Number(v) })} options={db([-6, -3, 0, 3, 6])} value={String(s.replayGainPreamp)} />
                </Row>
                <Row description={t('settings.sound.fallbackHint')} title={t('settings.sound.fallback')}>
                    <Select disabled={rgOff} onChange={(v) => s.set({ replayGainFallback: Number(v) })} options={db([-9, -6, -3, 0])} value={String(s.replayGainFallback)} />
                </Row>
                <Row description={t('settings.sound.clipHint')} title={t('settings.sound.clip')}>
                    <Switch checked={s.replayGainClip} disabled={rgOff} onChange={(v) => s.set({ replayGainClip: v })} />
                </Row>
            </Group>
            <Group title={t('settings.sound.crossfade')}>
                <Row description={t('settings.sound.crossfadeHint')} title={t('settings.sound.crossfadeEnabled')}>
                    <Switch checked={s.crossfadeEnabled} onChange={(v) => s.set({ crossfadeEnabled: v })} />
                </Row>
                <Row title={t('settings.sound.crossfadeSeconds')}>
                    <Range
                        disabled={!s.crossfadeEnabled}
                        label={t('settings.sound.crossfadeSeconds')}
                        max={12}
                        min={1}
                        onChange={(v) => s.set({ crossfadeSeconds: v })}
                        suffix={t('settings.sound.seconds', { count: s.crossfadeSeconds })}
                        value={s.crossfadeSeconds}
                    />
                </Row>
                <Row description={t('settings.sound.curveHint')} title={t('settings.sound.curve')}>
                    <Select
                        disabled={!s.crossfadeEnabled}
                        onChange={(v) => s.set({ crossfadeCurve: v })}
                        options={(['equalPower', 'linear'] as const).map((value) => ({ label: t(`settings.sound.curves.${value}`), value }))}
                        value={s.crossfadeCurve}
                    />
                </Row>
                <Row description={t('settings.sound.skipAlbumsHint')} title={t('settings.sound.skipAlbums')}>
                    <Switch checked={s.crossfadeSkipAlbums} disabled={!s.crossfadeEnabled} onChange={(v) => s.set({ crossfadeSkipAlbums: v })} />
                </Row>
            </Group>
            <Equalizer />
        </>
    );
}

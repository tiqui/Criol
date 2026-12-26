/**
 * Motor de áudio: dois elementos <audio> que se revezam. A próxima música é carregada no
 * elemento livre um pouco antes da atual acabar, então a troca é praticamente sem pausa.
 *
 * O som passa pelo Web Audio:
 *
 *   <audio> → ganho da música (volume igual × transição) ─┐
 *   <audio> → ganho da música (volume igual × transição) ─┴→ pré-amplificação → 10 filtros → volume → saída
 *
 * Na transição suave (crossfade) os dois elementos tocam juntos: o que sai abaixa enquanto o
 * que entra sobe. Se o servidor não libera o som para o Web Audio (CORS), o motor volta para os
 * elementos simples: volume, volume igual (só para baixo) e transição continuam, o equalizador não.
 */
import { EQ_FREQUENCIES } from './equalizer';

export interface EngineEvents {
    onTime: (positionMs: number, durationMs: number, bufferedMs: number) => void;
    onState: (state: 'loading' | 'paused' | 'playing') => void;
    onEnded: () => void;
    onError: (message: string) => void;
    /** O som não pôde passar pelo Web Audio: o equalizador ficou indisponível. */
    onPlainMode?: () => void;
}

export type FadeCurve = 'equalPower' | 'linear';

export interface LoadOptions {
    /** Multiplicador do volume igual (ReplayGain) desta música. */
    gain?: number;
    /** Transição suave: a música atual some enquanto esta entra, nesse tempo. */
    crossfadeMs?: number;
    curve?: FadeCurve;
}

/** Volume perceptual: o controle linear vira uma curva quadrática. */
const curve = (v: number) => Math.max(0, Math.min(1, v)) ** 2;

const CURVE_POINTS = 64;
const fadeCurve = (kind: FadeCurve, rising: boolean, from = 1) =>
    Float32Array.from({ length: CURVE_POINTS }, (_, i) => {
        const t = i / (CURVE_POINTS - 1);
        const x = rising ? t : 1 - t;
        return (kind === 'equalPower' ? Math.sin((x * Math.PI) / 2) : x) * from;
    });

interface Voice {
    audio: HTMLAudioElement;
    /** Nó do Web Audio (só no modo com grafo). */
    gain: GainNode | null;
    /** Volume igual desta música. */
    rg: number;
    /** Multiplicador da transição (0 a 1), usado no modo simples. */
    fade: number;
    fadeTimer?: ReturnType<typeof setInterval>;
    /** Até quando (no relógio do Web Audio) a curva de entrada está rodando. */
    rampUntil: number;
}

class AudioEngine {
    private ctx: AudioContext | null = null;
    private preamp: GainNode | null = null;
    private filters: BiquadFilterNode[] = [];
    private master: GainNode | null = null;
    private plain = false;
    private current: Voice;
    private spare: Voice;
    private spareKey: null | string = null;
    /** Elemento que está sumindo numa transição. */
    private fading: null | Voice = null;
    private fadeEndTimer: ReturnType<typeof setTimeout> | undefined;
    /** Pré-carregamento pedido enquanto o elemento livre ainda sumia. */
    private pendingPreload: null | { key: string; url: string; gain: number } = null;
    private events: EngineEvents | null = null;
    private volume = 1;
    private muted = false;
    private speed = 1;
    private loadId = 0;
    private eq = { bands: EQ_FREQUENCIES.map(() => 0), enabled: false, preamp: 0 };
    private lastLoad: null | { key: string; url: string; autoplay: boolean; startMs: number; gain: number } = null;
    private retriedPlain = false;

    constructor() {
        this.buildGraph();
        this.current = this.createVoice();
        this.spare = this.createVoice();
    }

    attach(events: EngineEvents) {
        this.events = events;
    }

    // -----------------------------------------------------------------------
    // Grafo do Web Audio
    // -----------------------------------------------------------------------

    private buildGraph() {
        try {
            const ctx = new AudioContext({ latencyHint: 'playback' });
            const preamp = ctx.createGain();
            const filters = EQ_FREQUENCIES.map((frequency, i) => {
                const f = ctx.createBiquadFilter();
                f.type = i === 0 ? 'lowshelf' : i === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
                f.frequency.value = frequency;
                f.Q.value = 1.1;
                f.gain.value = 0;
                return f;
            });
            const master = ctx.createGain();
            let node: AudioNode = preamp;
            for (const f of filters) {
                node.connect(f);
                node = f;
            }
            node.connect(master);
            master.connect(ctx.destination);
            this.ctx = ctx;
            this.preamp = preamp;
            this.filters = filters;
            this.master = master;
            this.applyEq();
        } catch {
            this.plain = true;
        }
    }

    private createVoice(): Voice {
        const audio = new Audio();
        audio.preload = 'auto';
        let gain: GainNode | null = null;
        if (!this.plain && this.ctx && this.preamp) {
            // Precisa vir antes do src: sem isso o Web Audio recebe silêncio de outro endereço.
            audio.crossOrigin = 'anonymous';
            gain = this.ctx.createGain();
            this.ctx.createMediaElementSource(audio).connect(gain);
            gain.connect(this.preamp);
        }
        const voice: Voice = { audio, fade: 1, gain, rampUntil: 0, rg: 1 };
        this.bind(voice);
        return voice;
    }

    /** Volta para os elementos simples (servidor sem CORS) e tenta a música de novo. */
    private switchToPlain() {
        this.plain = true;
        for (const v of [this.current, this.spare, this.fading]) {
            if (!v) continue;
            v.audio.pause();
            v.audio.removeAttribute('src');
            v.audio.load();
            v.gain?.disconnect();
        }
        this.fading = null;
        this.spareKey = null;
        this.current = this.createVoice();
        this.spare = this.createVoice();
        this.events?.onPlainMode?.();
    }

    private resume() {
        if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    }

    private applyEq() {
        if (!this.preamp || !this.ctx) return;
        const on = this.eq.enabled;
        const now = this.ctx.currentTime;
        this.preamp.gain.setTargetAtTime(on ? 10 ** (this.eq.preamp / 20) : 1, now, 0.03);
        this.filters.forEach((f, i) => f.gain.setTargetAtTime(on ? this.eq.bands[i] || 0 : 0, now, 0.03));
    }

    // -----------------------------------------------------------------------
    // Volume de cada elemento
    // -----------------------------------------------------------------------

    private apply(voice: Voice) {
        const { audio } = voice;
        audio.playbackRate = this.speed;
        audio.preservesPitch = true;
        const level = this.muted ? 0 : curve(this.volume);
        if (voice.gain && this.master && this.ctx) {
            audio.volume = 1;
            this.master.gain.setTargetAtTime(level, this.ctx.currentTime, 0.015);
            // Durante uma curva de transição o ganho não pode receber outro comando.
            if (voice !== this.fading && this.ctx.currentTime >= voice.rampUntil) voice.gain.gain.setTargetAtTime(voice.rg, this.ctx.currentTime, 0.015);
        } else {
            // Elemento simples: o volume do <audio> vai só até 1, então o volume igual só abaixa.
            audio.volume = Math.max(0, Math.min(1, level * Math.min(1, voice.rg) * voice.fade));
        }
    }

    private bind(voice: Voice) {
        const { audio } = voice;
        const isCurrent = () => voice === this.current;
        const emitTime = () => {
            if (!isCurrent() || !this.events) return;
            const buffered = audio.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : 0;
            this.events.onTime(audio.currentTime * 1000, (Number.isFinite(audio.duration) ? audio.duration : 0) * 1000, buffered * 1000);
        };
        audio.addEventListener('timeupdate', emitTime);
        audio.addEventListener('durationchange', emitTime);
        audio.addEventListener('progress', emitTime);
        audio.addEventListener('playing', () => isCurrent() && this.events?.onState('playing'));
        audio.addEventListener('pause', () => isCurrent() && !audio.ended && this.events?.onState('paused'));
        audio.addEventListener('waiting', () => isCurrent() && this.events?.onState('loading'));
        audio.addEventListener('ended', () => {
            if (voice === this.fading) this.finishFade();
            else if (isCurrent()) this.events?.onEnded();
        });
        audio.addEventListener('error', () => {
            if (!isCurrent() || !audio.src) return;
            const code = audio.error?.code;
            void this.handleError(code === 4 ? 'format' : code === 2 ? 'network' : 'decode');
        });
    }

    /** Erro com o Web Audio ligado: se for o servidor sem CORS, troca para o modo simples e tenta de novo. */
    private async handleError(reason: string) {
        const last = this.lastLoad;
        if (!this.plain && last && !this.retriedPlain && /^https?:/i.test(last.url) && new URL(last.url, location.href).origin !== location.origin) {
            // Só é CORS se o pedido normal falha e o "sem CORS" chega no servidor (fora do ar falha nos dois).
            const reaches = (mode: RequestMode) =>
                fetch(last.url, { headers: { Range: 'bytes=0-1' }, mode })
                    .then((r) => {
                        void r.body?.cancel().catch(() => undefined);
                        return true;
                    })
                    .catch(() => false);
            const corsBlocked = !(await reaches('cors')) && (await reaches('no-cors'));
            if (corsBlocked) {
                this.retriedPlain = true;
                this.switchToPlain();
                void this.load(last.key, last.url, last.autoplay, last.startMs, { gain: last.gain });
                return;
            }
        }
        this.events?.onError(reason);
    }

    // -----------------------------------------------------------------------
    // Transição suave
    // -----------------------------------------------------------------------

    private rampVoice(voice: Voice, rising: boolean, ms: number, kind: FadeCurve) {
        clearInterval(voice.fadeTimer);
        voice.fadeTimer = undefined;
        if (voice.gain && this.ctx) {
            const param = voice.gain.gain;
            const now = this.ctx.currentTime;
            const from = param.value || voice.rg;
            param.cancelScheduledValues(now);
            param.setValueCurveAtTime(fadeCurve(kind, rising, rising ? voice.rg : from), now, ms / 1000);
            voice.rampUntil = now + ms / 1000 + 0.01;
            voice.fade = 1;
            return;
        }
        // Modo simples: passos no volume do elemento.
        const start = performance.now();
        voice.fade = rising ? 0 : 1;
        this.apply(voice);
        voice.fadeTimer = setInterval(() => {
            const t = Math.min(1, (performance.now() - start) / ms);
            const x = rising ? t : 1 - t;
            voice.fade = kind === 'equalPower' ? Math.sin((x * Math.PI) / 2) : x;
            this.apply(voice);
            if (t >= 1) {
                clearInterval(voice.fadeTimer);
                voice.fadeTimer = undefined;
            }
        }, 40);
    }

    /** Termina a transição: para o elemento que sumia e libera para o próximo pré-carregamento. */
    private finishFade() {
        clearTimeout(this.fadeEndTimer);
        const voice = this.fading;
        if (!voice) return;
        this.fading = null;
        clearInterval(voice.fadeTimer);
        voice.fadeTimer = undefined;
        voice.audio.pause();
        voice.audio.removeAttribute('src');
        voice.audio.load();
        voice.fade = 1;
        if (voice.gain && this.ctx) {
            voice.gain.gain.cancelScheduledValues(this.ctx.currentTime);
            voice.gain.gain.setValueAtTime(voice.rg, this.ctx.currentTime);
            voice.rampUntil = 0;
        }
        const pending = this.pendingPreload;
        this.pendingPreload = null;
        if (pending) this.preload(pending.key, pending.url, pending.gain);
    }

    get crossfading() {
        return this.fading !== null;
    }

    // -----------------------------------------------------------------------
    // Comandos
    // -----------------------------------------------------------------------

    /** Carrega uma música (key = id único na fila) e começa a tocar se autoplay. */
    async load(key: string, url: string, autoplay: boolean, startMs = 0, options: LoadOptions = {}) {
        const id = ++this.loadId;
        const gain = options.gain ?? 1;
        if (this.lastLoad?.key !== key) this.retriedPlain = false;
        this.lastLoad = { autoplay, gain, key, startMs, url };
        this.resume();
        const crossfade = autoplay && options.crossfadeMs && options.crossfadeMs > 0 && !this.current.audio.paused && this.current.audio.src ? options.crossfadeMs : 0;
        // Uma transição em andamento termina na hora (pulou de novo, por exemplo).
        if (this.fading) this.finishFade();

        const old = this.current;
        if (this.spareKey === key && this.spare.audio.src) {
            // Já estava pré-carregada: só troca os elementos.
            this.current = this.spare;
            this.spare = old;
        } else {
            this.clearPreload();
            if (crossfade) {
                // Carrega no elemento livre para o atual continuar tocando enquanto some.
                this.current = this.spare;
                this.spare = old;
                this.current.audio.src = url;
            } else {
                old.audio.src = url;
            }
        }
        this.spareKey = null;
        const voice = this.current;
        voice.rg = gain;
        voice.fade = 1;

        if (crossfade && old !== voice) {
            this.fading = old;
            this.rampVoice(old, false, crossfade, options.curve || 'equalPower');
            this.fadeEndTimer = setTimeout(() => this.finishFade(), crossfade + 120);
        } else if (old !== voice) {
            old.audio.pause();
            old.audio.removeAttribute('src');
            old.audio.load();
        }

        this.apply(voice);
        if (crossfade) this.rampVoice(voice, true, crossfade, options.curve || 'equalPower');
        const audio = voice.audio;
        if (startMs > 0) {
            const seek = () => {
                audio.currentTime = startMs / 1000;
            };
            if (audio.readyState >= 1) seek();
            else audio.addEventListener('loadedmetadata', seek, { once: true });
        } else if (audio.currentTime > 0) {
            audio.currentTime = 0;
        }
        this.events?.onState('loading');
        if (!autoplay) {
            audio.pause();
            this.events?.onState('paused');
            return;
        }
        try {
            await audio.play();
        } catch (error) {
            if (id !== this.loadId) return;
            if ((error as DOMException)?.name === 'NotAllowedError') this.events?.onState('paused');
            else if ((error as DOMException)?.name !== 'AbortError') this.events?.onError('decode');
        }
    }

    /** Pré-carrega a próxima música no elemento livre. */
    preload(key: string, url: string, gain = 1) {
        if (this.spareKey === key) return;
        if (this.fading) {
            this.pendingPreload = { gain, key, url };
            return;
        }
        this.spareKey = key;
        this.spare.rg = gain;
        this.spare.fade = 1;
        this.spare.audio.src = url;
        this.apply(this.spare);
        this.spare.audio.load();
    }

    clearPreload() {
        this.spareKey = null;
        this.pendingPreload = null;
        if (this.spare.audio.src && this.spare !== this.fading) {
            this.spare.audio.removeAttribute('src');
            this.spare.audio.load();
        }
    }

    async play() {
        if (!this.current.audio.src) return false;
        this.resume();
        try {
            await this.current.audio.play();
            return true;
        } catch {
            return false;
        }
    }

    pause() {
        if (this.fading) this.finishFade();
        this.current.audio.pause();
    }

    stop() {
        if (this.fading) this.finishFade();
        this.current.audio.pause();
        this.current.audio.removeAttribute('src');
        this.current.audio.load();
        this.clearPreload();
    }

    seek(ms: number) {
        if (this.current.audio.src) this.current.audio.currentTime = Math.max(0, ms / 1000);
    }

    get positionMs() {
        return this.current.audio.currentTime * 1000;
    }

    get durationMs() {
        return Number.isFinite(this.current.audio.duration) ? this.current.audio.duration * 1000 : 0;
    }

    get hasSource() {
        return Boolean(this.current.audio.src);
    }

    /** O equalizador funciona (Web Audio ligado). */
    get equalizerAvailable() {
        return !this.plain && this.ctx !== null;
    }

    setVolume(volume: number, muted: boolean) {
        this.volume = volume;
        this.muted = muted;
        this.apply(this.current);
        this.apply(this.spare);
        if (this.fading && !this.fading.gain) this.apply(this.fading);
    }

    setSpeed(speed: number) {
        this.speed = speed;
        this.apply(this.current);
        this.apply(this.spare);
    }

    /** Volume igual: muda o ganho da música atual e da pré-carregada (configuração mudou). */
    setGains(current: number, spare: number) {
        this.current.rg = current;
        this.spare.rg = spare;
        this.apply(this.current);
        this.apply(this.spare);
    }

    setEqualizer(enabled: boolean, bands: number[], preamp: number) {
        this.eq = { bands, enabled, preamp };
        this.applyEq();
    }
}

export const engine = new AudioEngine();

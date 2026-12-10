/**
 * Imagem do resumo mensal para redes sociais, desenhada num canvas (1080 de largura).
 *
 * O cartão junta três escolhas: o conteúdo (tudo, um destaque ou o que a pessoa marcar), a arte
 * e as cores. As artes são do próprio Criol: "vinil" repete o C do ícone, "equalizador" usa os
 * minutos de cada dia do mês e "mosaico" sorteia as peças a partir do mês (sempre as mesmas).
 *
 * O Android desenha o mesmo cartão (android/.../insights/ShareCard.kt).
 */

export const CARD_WIDTH = 1080;
export const CARD_HEIGHTS = { post: 1350, story: 1920 } as const;
export type CardFormat = keyof typeof CARD_HEIGHTS;

export const CARD_ARTS = ['vinyl', 'equalizer', 'mosaic', 'waves', 'glow', 'cover'] as const;
export type CardArt = (typeof CARD_ARTS)[number];

export const CARD_LISTS = ['artists', 'songs', 'albums', 'genres'] as const;
export type CardList = (typeof CARD_LISTS)[number];
/** O que dá para ligar e desligar no cartão personalizado. */
export const CARD_SECTIONS = ['cover', ...CARD_LISTS, 'minutes', 'numbers'] as const;
export type CardSection = (typeof CARD_SECTIONS)[number];

export const CARD_CONTENTS = ['full', 'minutes', 'artist', 'song', 'artists', 'songs', 'albums', 'genres', 'custom'] as const;
export type CardContent = (typeof CARD_CONTENTS)[number];

export interface CardPalette {
    id: string;
    bg: string;
    fg: string;
    /** Cores da arte. */
    colors: [string, string, string];
}

export interface CardItem {
    name: string;
    subtitle: string;
    /** "312 minutos". */
    detail: string;
    /** Parte do primeiro lugar (0 a 1), para as barras dos gêneros. */
    share: number;
    image: CanvasImageSource | null;
}

export interface CardData {
    month: string;
    monthName: string;
    year: string;
    /** "até agora", no mês que ainda não acabou. */
    note: string;
    /** Nome no perfil (vazio = não mostra). */
    name: string;
    minutes: string;
    lists: Record<CardList, CardItem[]>;
    numbers: { label: string; value: string }[];
    /** Minutos de cada dia do mês. */
    days: number[];
    /** Frases do cartão de minutos. */
    facts: string[];
    labels: Record<'artistOfMonth' | 'minutes' | 'songOfMonth' | CardList, string>;
}

export interface CardOptions {
    art: CardArt;
    content: CardContent;
    format: CardFormat;
    palette: CardPalette;
    /** Só no conteúdo "custom". */
    sections: ReadonlySet<CardSection>;
}

const W = CARD_WIDTH;
const MARGIN = 76;
const FONT = "'Inter', 'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Roboto, sans-serif";

// ---------------------------------------------------------------------------
// Cores
// ---------------------------------------------------------------------------

const toRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const mix = (a: string, b: string, amount: number) => {
    const cb = toRgb(b);
    return `#${toRgb(a)
        .map((v, i) => Math.round(v + (cb[i] - v) * amount).toString(16).padStart(2, '0'))
        .join('')}`;
};
const alpha = (hex: string, value: number) => `rgba(${toRgb(hex).join(', ')}, ${value})`;

const PALETTES: CardPalette[] = [
    { bg: '#0c0c0c', colors: ['#3574fc', '#8a5cff', '#2fd6ff'], fg: '#ffffff', id: 'night' },
    { bg: '#ff6b4a', colors: ['#3a1466', '#ffd23f', '#fff0dc'], fg: '#1c0b06', id: 'coral' },
    { bg: '#c9f24d', colors: ['#12301f', '#ff5c8a', '#ffffff'], fg: '#0f160a', id: 'lime' },
    { bg: '#f4eee2', colors: ['#e2453c', '#2f5bea', '#f2b632'], fg: '#17130d', id: 'cream' },
    { bg: '#2a1055', colors: ['#ff4fb1', '#ffb34a', '#8f6bff'], fg: '#ffffff', id: 'grape' },
];

/** Paletas do cartão; a primeira usa a cor do perfil. */
export const cardPalettes = (accent: string): CardPalette[] => [
    { bg: mix('#0c0c0c', accent, 0.1), colors: [accent, mix(accent, '#ffffff', 0.55), mix(accent, '#000000', 0.45)], fg: '#ffffff', id: 'mine' },
    ...PALETTES,
];

// ---------------------------------------------------------------------------
// Desenho
// ---------------------------------------------------------------------------

type Ctx = CanvasRenderingContext2D;

const seeded = (text: string) => {
    let state = 2166136261;
    for (let i = 0; i < text.length; i += 1) state = Math.imul(state ^ text.charCodeAt(i), 16777619);
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

interface TextStyle {
    align?: CanvasTextAlign;
    color: string;
    maxWidth?: number;
    size: number;
    weight?: number;
}

const setFont = (ctx: Ctx, size: number, weight: number) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
};

/** Escreve numa linha só, cortando com reticências. `y` é a linha de base. */
function text(ctx: Ctx, value: string, x: number, y: number, { align = 'left', color, maxWidth = W, size, weight = 700 }: TextStyle) {
    setFont(ctx, size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    let shown = value;
    if (ctx.measureText(shown).width > maxWidth) {
        const chars = [...value];
        while (chars.length > 1 && ctx.measureText(`${chars.join('').trimEnd()}…`).width > maxWidth) chars.pop();
        shown = `${chars.join('').trimEnd()}…`;
    }
    ctx.fillText(shown, x, y);
    return ctx.measureText(shown).width;
}

/** Maior tamanho em que o texto cabe na largura. */
function fitSize(ctx: Ctx, value: string, maxWidth: number, max: number, min: number) {
    setFont(ctx, max, 900);
    return Math.max(min, Math.min(max, Math.floor((max * maxWidth) / Math.max(1, ctx.measureText(value).width))));
}

/** Quebra em até duas linhas por palavras; a última pode sair cortada em `text`. */
function wrap(ctx: Ctx, value: string, maxWidth: number, size: number) {
    setFont(ctx, size, 900);
    const words = value.split(/\s+/);
    let first = words[0];
    let i = 1;
    while (i < words.length && ctx.measureText(`${first} ${words[i]}`).width <= maxWidth) {
        first += ` ${words[i]}`;
        i += 1;
    }
    return i < words.length ? [first, words.slice(i).join(' ')] : [first];
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
    const radius = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
}

/** Imagem preenchendo a área, cortada no centro. */
function coverImage(ctx: Ctx, image: CanvasImageSource, x: number, y: number, w: number, h: number) {
    const { height, width } = image as { height: number; width: number };
    const scale = Math.max(w / width, h / height);
    const sw = w / scale;
    const sh = h / scale;
    ctx.drawImage(image, (width - sw) / 2, (height - sh) / 2, sw, sh, x, y, w, h);
}

/** O "C" do ícone: arco aberto para a direita com o ponto no meio. */
function logoMark(ctx: Ctx, cx: number, cy: number, size: number, arc: string, dot: string) {
    const unit = size / 53;
    ctx.beginPath();
    ctx.arc(cx, cy, 22 * unit, Math.PI / 4, -Math.PI / 4);
    ctx.lineWidth = 9 * unit;
    ctx.lineCap = 'round';
    ctx.strokeStyle = arc;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 6.5 * unit, 0, Math.PI * 2);
    ctx.fillStyle = dot;
    ctx.fill();
}

/** Capa quadrada (ou redonda, para artistas); sem imagem, o C nas cores do cartão. */
function cover(ctx: Ctx, image: CanvasImageSource | null, x: number, y: number, size: number, palette: CardPalette, options: { round?: boolean; shadow?: boolean } = {}) {
    const radius = options.round ? size / 2 : size * 0.035;
    ctx.save();
    if (options.shadow) {
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = size * 0.09;
        ctx.shadowOffsetY = size * 0.03;
        roundRect(ctx, x, y, size, size, radius);
        ctx.fillStyle = '#000000';
        ctx.fill();
        ctx.restore();
    }
    roundRect(ctx, x, y, size, size, radius);
    ctx.clip();
    if (image) {
        coverImage(ctx, image, x, y, size, size);
    } else {
        const gradient = ctx.createLinearGradient(x, y, x + size, y + size);
        gradient.addColorStop(0, palette.colors[0]);
        gradient.addColorStop(1, palette.colors[1]);
        ctx.fillStyle = gradient;
        ctx.fillRect(x, y, size, size);
        logoMark(ctx, x + size / 2, y + size / 2, size * 0.62, '#ffffff', '#ffffff');
    }
    ctx.restore();
}

// ---------------------------------------------------------------------------
// Artes (preenchem de 0 a `h`)
// ---------------------------------------------------------------------------

interface ArtInput {
    ctx: Ctx;
    /** Centro da capa. */
    cy: number;
    data: CardData;
    h: number;
    palette: CardPalette;
    random: () => number;
}

/** Arcos concêntricos abertos, como o C do ícone, cada um virado para um lado. */
function drawVinyl({ ctx, cy, h, palette, random }: ArtInput) {
    const step = 66;
    let start = random() * Math.PI * 2;
    const reach = Math.hypot(W / 2, Math.max(cy, h - cy)) + step;
    for (let i = 0, r = 70; r < reach; i += 1, r += step) {
        ctx.beginPath();
        ctx.arc(W / 2, cy, r, start + 0.5, start + Math.PI * 2 - 0.5);
        ctx.lineWidth = step * 0.6;
        ctx.lineCap = 'round';
        ctx.strokeStyle = palette.colors[[0, 1, 0, 2][i % 4]];
        ctx.stroke();
        start += 0.55 + random() * 0.7;
    }
}

/** Uma barra por dia do mês, com a altura dos minutos ouvidos, espelhada em cima e embaixo. */
function drawEqualizer({ ctx, data, h, palette }: ArtInput) {
    const { days } = data;
    const top = Math.max(1, ...days);
    const slot = W / days.length;
    days.forEach((value, i) => {
        const up = h * (0.14 + 0.62 * Math.sqrt(value / top));
        const down = h * (0.1 + 0.3 * Math.sqrt(days[days.length - 1 - i] / top));
        const x = i * slot + slot * 0.14;
        const w = slot * 0.72;
        ctx.fillStyle = mix(palette.colors[1], palette.colors[2], i / days.length);
        roundRect(ctx, x, -w, w, down + w, w / 2);
        ctx.fill();
        const gradient = ctx.createLinearGradient(0, h - up, 0, h);
        gradient.addColorStop(0, palette.colors[0]);
        gradient.addColorStop(1, mix(palette.colors[0], palette.colors[1], 0.3));
        ctx.fillStyle = gradient;
        roundRect(ctx, x, h - up, w, up + w, w / 2);
        ctx.fill();
    });
}

/** Azulejos com quartos de círculo, meias-luas, discos e faixas. */
function drawMosaic({ ctx, h, palette, random }: ArtInput) {
    const tile = W / 6;
    const t = tile / 2;
    const tones = [...palette.colors, mix(palette.bg, palette.fg, 0.1)];
    for (let y = 0; y < h; y += tile) {
        for (let x = 0; x < W - 1; x += tile) {
            const back = Math.floor(random() * tones.length);
            const front = (back + 1 + Math.floor(random() * (tones.length - 1))) % tones.length;
            const kind = Math.floor(random() * 5);
            const turn = Math.floor(random() * 4);
            ctx.save();
            ctx.translate(x + t, y + t);
            ctx.rotate((turn * Math.PI) / 2);
            ctx.beginPath();
            ctx.rect(-t - 0.5, -t - 0.5, tile + 1, tile + 1);
            ctx.clip();
            ctx.fillStyle = tones[back];
            ctx.fillRect(-t - 1, -t - 1, tile + 2, tile + 2);
            ctx.fillStyle = tones[front];
            ctx.strokeStyle = tones[front];
            ctx.lineCap = 'butt';
            ctx.beginPath();
            if (kind === 0) {
                // Quarto de círculo.
                ctx.moveTo(-t, -t);
                ctx.arc(-t, -t, tile, 0, Math.PI / 2);
                ctx.fill();
            } else if (kind === 1) {
                // Duas meias-luas empilhadas.
                ctx.arc(0, -t, t, 0, Math.PI);
                ctx.fill();
                ctx.beginPath();
                ctx.arc(0, 0, t, 0, Math.PI);
                ctx.fill();
            } else if (kind === 2) {
                // Disco.
                ctx.arc(0, 0, t * 0.74, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = tones[back];
                ctx.beginPath();
                ctx.arc(0, 0, t * 0.26, 0, Math.PI * 2);
                ctx.fill();
            } else if (kind === 3) {
                for (let i = 0; i < 4; i += 1) ctx.fillRect(-t + (i * tile) / 4, -t - 1, tile / 8, tile + 2);
            } else {
                ctx.lineWidth = tile / 7;
                for (const r of [0.3, 0.6, 0.9]) {
                    ctx.beginPath();
                    ctx.arc(-t, t, tile * r, -Math.PI / 2, 0);
                    ctx.stroke();
                }
            }
            ctx.restore();
        }
    }
}

/** Fita de linhas grossas ondulando de um lado ao outro. */
function drawWaves({ ctx, h, palette, random }: ArtInput) {
    const phase = random() * Math.PI * 2;
    const bend = 0.8 + random() * 0.5;
    const lines = 30;
    for (let i = 0; i < lines; i += 1) {
        const p = i / (lines - 1);
        const tone = p < 0.5 ? mix(palette.colors[2], palette.colors[0], p * 2) : mix(palette.colors[0], palette.colors[1], (p - 0.5) * 2);
        ctx.beginPath();
        for (let x = -40; x <= W + 40; x += 12) {
            const u = x / W;
            const y =
                h * (-0.1 + 1.25 * p) +
                Math.sin(u * Math.PI * 2 * bend + phase + p * 1.9) * h * 0.15 * (0.5 + p) +
                Math.sin(u * Math.PI * 3.4 + phase * 2 - p * 3) * h * 0.055;
            if (x === -40) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.lineWidth = h * 0.038;
        ctx.lineJoin = 'round';
        // As linhas alternam o lado escuro: dá o volume da fita.
        const gradient = ctx.createLinearGradient(0, 0, W, 0);
        gradient.addColorStop(0, mix(tone, palette.bg, 0.65 * (i % 2)));
        gradient.addColorStop(0.5, tone);
        gradient.addColorStop(1, mix(tone, '#000000', 0.35 * ((i + 1) % 2)));
        ctx.strokeStyle = gradient;
        ctx.stroke();
    }
}

/** Manchas de luz coloridas que se misturam e somem no fundo. */
function drawGlow({ ctx, h, palette, random }: ArtInput) {
    const spots: [number, number, number, string][] = [
        [0.12, 0.2, 0.8, palette.colors[0]],
        [0.95, 0.3, 0.75, palette.colors[1]],
        [0.45 + random() * 0.2, 0.85, 0.62, palette.colors[2]],
        [0.2 + random() * 0.6, 0.05, 0.5, palette.colors[1]],
    ];
    for (const [x, y, r, color] of spots) {
        const gradient = ctx.createRadialGradient(x * W, y * h, 0, x * W, y * h, r * W);
        gradient.addColorStop(0, alpha(color, 0.95));
        gradient.addColorStop(0.45, alpha(color, 0.5));
        gradient.addColorStop(1, alpha(color, 0));
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, W, h);
    }
    const fade = ctx.createLinearGradient(0, h * 0.62, 0, h);
    fade.addColorStop(0, alpha(palette.bg, 0));
    fade.addColorStop(1, palette.bg);
    ctx.fillStyle = fade;
    ctx.fillRect(0, h * 0.62, W, h * 0.38 + 2);
}

const ARTS = { equalizer: drawEqualizer, glow: drawGlow, mosaic: drawMosaic, vinyl: drawVinyl, waves: drawWaves };

/** Capa desfocada no cartão inteiro. Reduz e amplia em passos: o filtro de blur não existe no Safari. */
function drawBlurredCover(ctx: Ctx, image: CanvasImageSource | null, h: number, palette: CardPalette) {
    if (image) {
        let current: CanvasImageSource = image;
        for (const size of [96, 32, 12, 40, 160]) {
            const step = document.createElement('canvas');
            step.width = size;
            step.height = size;
            const stepCtx = step.getContext('2d')!;
            stepCtx.imageSmoothingQuality = 'high';
            coverImage(stepCtx, current, 0, 0, size, size);
            current = step;
        }
        ctx.imageSmoothingQuality = 'high';
        coverImage(ctx, current, 0, 0, W, h);
    } else {
        const gradient = ctx.createLinearGradient(0, 0, W, h);
        gradient.addColorStop(0, palette.colors[0]);
        gradient.addColorStop(1, palette.colors[1]);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, W, h);
    }
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, 'rgba(0, 0, 0, 0.28)');
    shade.addColorStop(0.45, 'rgba(0, 0, 0, 0.52)');
    shade.addColorStop(1, 'rgba(0, 0, 0, 0.78)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, h);
}

// ---------------------------------------------------------------------------
// Cartão
// ---------------------------------------------------------------------------

interface Frame {
    /** Fim da área útil, acima do rodapé. */
    bottom: number;
    ctx: Ctx;
    data: CardData;
    fg: string;
    height: number;
    muted: string;
    /** Pinta a arte de 0 a `h`; `cy` é o centro da capa. */
    paintArt: (h: number, cy?: number) => void;
    palette: CardPalette;
    story: boolean;
}

const LIST = { gap: 46, item: 50, label: 46 };
const STAT_ROW = 142;

/** Capa do cartão: a do artista mais ouvido; sem ela, a da música ou do álbum. */
const heroImage = (data: CardData) => data.lists.artists[0]?.image || data.lists.songs[0]?.image || data.lists.albums[0]?.image || null;

function drawSummary({ bottom, ctx, data, fg, muted, paintArt, palette, story }: Frame, sections: ReadonlySet<CardSection>) {
    const lists = CARD_LISTS.filter((l) => sections.has(l) && data.lists[l].length);
    const stats = [...(sections.has('minutes') ? [{ label: data.labels.minutes, value: data.minutes }] : []), ...(sections.has('numbers') ? data.numbers : [])];
    const hasCover = sections.has('cover');
    const rows: CardList[][] = [];
    for (let i = 0; i < lists.length; i += 2) rows.push(lists.slice(i, i + 2));
    const rowHeight = (row: CardList[]) => LIST.label + LIST.item * Math.max(...row.map((l) => Math.min(5, data.lists[l].length))) + LIST.gap;
    const content = 150 + rows.reduce((sum, r) => sum + rowHeight(r), 0) + Math.ceil(stats.length / 2) * STAT_ROW;
    // O texto cresce quando há pouca coisa e encolhe para a arte sempre ter espaço.
    const minArt = story ? (hasCover ? 760 : 420) : hasCover ? 420 : 240;
    const k = Math.max(0.6, Math.min(story ? 1.4 : 1.15, (bottom - minArt) / content));
    const artHeight = bottom - content * k;

    const above = story ? 118 : 52;
    const below = story ? 84 : 52;
    const coverSize = Math.min(680, artHeight - above - below);
    const coverY = above + (artHeight - above - below - coverSize) / 2;
    paintArt(artHeight, hasCover ? coverY + coverSize / 2 : artHeight / 2);
    if (hasCover) cover(ctx, heroImage(data), (W - coverSize) / 2, coverY, coverSize, palette, { shadow: true });

    let y = artHeight + 92 * k;
    const titleWidth = text(ctx, data.monthName, MARGIN, y, { color: fg, size: 78 * k, weight: 900 });
    text(ctx, [data.year, data.note].filter(Boolean).join(' · '), MARGIN + titleWidth + 20 * k, y, {
        color: muted,
        maxWidth: W - MARGIN * 2 - titleWidth - 20 * k,
        size: 34 * k,
        weight: 600,
    });
    y += 58 * k;

    const colWidth = (W - MARGIN * 2 - 48) / 2;
    const colX = [MARGIN, MARGIN + colWidth + 48];
    for (const row of rows) {
        row.forEach((list, col) => {
            const width = row.length === 1 ? W - MARGIN * 2 : colWidth;
            text(ctx, data.labels[list], colX[col], y + 28 * k, { color: muted, maxWidth: width, size: 27 * k, weight: 600 });
            data.lists[list].slice(0, 5).forEach((item, i) => {
                const lineY = y + (LIST.label + LIST.item * i + 36) * k;
                text(ctx, String(i + 1), colX[col], lineY, { color: fg, size: 35 * k, weight: 800 });
                text(ctx, item.name, colX[col] + 36 * k, lineY, { color: fg, maxWidth: width - 36 * k, size: 35 * k, weight: 700 });
            });
        });
        y += rowHeight(row) * k;
    }
    stats.forEach((stat, i) => {
        const x = colX[i % 2];
        const rowY = y + Math.floor(i / 2) * STAT_ROW * k;
        text(ctx, stat.label, x, rowY + 24 * k, { color: muted, maxWidth: colWidth, size: 27 * k, weight: 600 });
        text(ctx, stat.value, x, rowY + 92 * k, { color: fg, maxWidth: colWidth, size: 68 * k, weight: 900 });
    });
}

function drawMinutes({ bottom, ctx, data, fg, height, muted, paintArt, palette, story }: Frame) {
    const artHeight = height * (story ? 0.34 : 0.26);
    paintArt(artHeight);
    const center = W / 2;
    const width = W - MARGIN * 2;
    let y = artHeight + (story ? 160 : 100);
    text(ctx, data.labels.minutes, center, y, { align: 'center', color: fg, maxWidth: width, size: 46, weight: 700 });
    const size = fitSize(ctx, data.minutes, width, story ? 330 : 250, 90);
    y += size * 0.8 + 40;
    text(ctx, data.minutes, center, y, { align: 'center', color: fg, size, weight: 900 });
    y += 78;
    text(ctx, [`${data.monthName} ${data.year}`, data.note].filter(Boolean).join(' · '), center, y, { align: 'center', color: muted, maxWidth: width, size: 38, weight: 600 });
    y += story ? 96 : 66;
    for (const fact of data.facts) {
        text(ctx, fact, center, y, { align: 'center', color: fg, maxWidth: width, size: 34, weight: 600 });
        y += 54;
    }
    // Minutos por dia, do primeiro ao último dia do mês.
    const chartHeight = Math.min(300, bottom - y - 30);
    if (chartHeight < 70) return;
    const top = Math.max(1, ...data.days);
    const slot = width / data.days.length;
    data.days.forEach((value, i) => {
        const h = Math.max(slot * 0.62, chartHeight * (value / top));
        ctx.fillStyle = value === top ? palette.colors[0] : alpha(fg, value > 0 ? 0.5 : 0.16);
        roundRect(ctx, MARGIN + i * slot + slot * 0.19, bottom - 20 - h, slot * 0.62, h, slot * 0.31);
        ctx.fill();
    });
}

function drawSpotlight({ bottom, ctx, data, fg, muted, paintArt, palette, story }: Frame, kind: 'artist' | 'song') {
    const item = data.lists[kind === 'artist' ? 'artists' : 'songs'][0];
    if (!item) return;
    const width = W - MARGIN * 2;
    const lines = wrap(ctx, item.name, width, 96);
    const nameSize = Math.min(...lines.map((l) => fitSize(ctx, l, width, 104, 60)));
    const artHeight = bottom - (118 + lines.length * nameSize * 1.06 + (item.subtitle ? 62 : 0) + 110);
    const size = Math.min(story ? 800 : 620, artHeight - (story ? 220 : 110));
    const coverY = (artHeight - size) / 2 + (story ? 24 : 0);
    paintArt(artHeight, coverY + size / 2);
    cover(ctx, item.image, (W - size) / 2, coverY, size, palette, { round: kind === 'artist', shadow: true });
    let y = artHeight + 84;
    text(ctx, kind === 'artist' ? data.labels.artistOfMonth : data.labels.songOfMonth, W / 2, y, { align: 'center', color: muted, maxWidth: width, size: 38, weight: 700 });
    y += 24;
    for (const line of lines) {
        y += nameSize * 1.06;
        text(ctx, line, W / 2, y, { align: 'center', color: fg, maxWidth: width, size: nameSize, weight: 900 });
    }
    if (item.subtitle) {
        y += 62;
        text(ctx, item.subtitle, W / 2, y, { align: 'center', color: fg, maxWidth: width, size: 42, weight: 600 });
    }
    y += 82;
    text(ctx, item.detail, W / 2, y, { align: 'center', color: fg, maxWidth: width, size: 46, weight: 800 });
}

function drawList({ bottom, ctx, data, fg, height, muted, paintArt, palette, story }: Frame, list: CardList) {
    const artHeight = height * (story ? 0.25 : 0.17);
    paintArt(artHeight);
    const items = data.lists[list].slice(0, 5);
    const full = W - MARGIN * 2;
    let y = artHeight + (story ? 108 : 84);
    const title = text(ctx, data.labels[list], MARGIN, y, { color: fg, maxWidth: full, size: story ? 66 : 56, weight: 900 });
    if (title < full - 220) {
        const when = [data.monthName.toLowerCase(), data.note].filter(Boolean).join(' · ');
        text(ctx, when, W - MARGIN, y, { align: 'right', color: muted, maxWidth: full - title - 30, size: 34, weight: 600 });
    }
    y += story ? 56 : 40;
    const rowHeight = Math.min(story ? 236 : 184, (bottom - y) / Math.max(1, items.length));
    items.forEach((item, i) => {
        const middle = y + (i + 0.5) * rowHeight;
        text(ctx, String(i + 1), MARGIN, middle + 28, { color: fg, size: 80, weight: 900 });
        const x = MARGIN + 84;
        if (list === 'genres') {
            const width = W - MARGIN - x;
            const size = fitSize(ctx, item.name, width - 10, rowHeight * 0.36, 34);
            text(ctx, item.name, x, middle + 4, { color: fg, maxWidth: width, size, weight: 900 });
            ctx.fillStyle = alpha(fg, 0.16);
            roundRect(ctx, x, middle + 30, width, 18, 9);
            ctx.fill();
            ctx.fillStyle = palette.colors[0];
            roundRect(ctx, x, middle + 30, Math.max(18, width * item.share), 18, 9);
            ctx.fill();
            return;
        }
        const size = rowHeight - (story ? 40 : 26);
        cover(ctx, item.image, x, middle - size / 2, size, palette, { round: list === 'artists' });
        const textX = x + size + 34;
        const width = W - MARGIN - textX;
        const second = list === 'artists' ? item.detail : item.subtitle || item.detail;
        text(ctx, item.name, textX, middle - 4, { color: fg, maxWidth: width, size: 44, weight: 800 });
        text(ctx, second, textX, middle + 44, { color: muted, maxWidth: width, size: 33, weight: 500 });
    });
}

/** Marca do Criol à esquerda; o nome da pessoa (ou o mês, onde ele não aparece) à direita. */
function drawFooter({ ctx, data, fg }: Frame, y: number, hasMonth: boolean) {
    const size = 60;
    roundRect(ctx, MARGIN, y - size / 2, size, size, 15);
    ctx.fillStyle = '#0c0c0c';
    ctx.fill();
    logoMark(ctx, MARGIN + size / 2, y, size * 0.72, '#3574fc', '#e1e1e1');
    text(ctx, 'Criol', MARGIN + size + 18, y + 14, { color: fg, size: 40, weight: 900 });
    const right = data.name || (hasMonth ? '' : `${data.monthName} ${data.year}`);
    if (right) text(ctx, right, W - MARGIN, y + 12, { align: 'right', color: fg, maxWidth: 560, size: 34, weight: 700 });
}

const ALL_SECTIONS: ReadonlySet<CardSection> = new Set(CARD_SECTIONS);

/** Desenha o cartão inteiro; `width` menor que 1080 faz miniaturas. */
export function drawShareCard(canvas: HTMLCanvasElement, data: CardData, options: CardOptions, width = CARD_WIDTH) {
    const height = CARD_HEIGHTS[options.format];
    const scale = width / CARD_WIDTH;
    canvas.width = Math.round(width);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const { art, content, format, palette } = options;
    const story = format === 'story';
    const summary = content === 'full' || content === 'custom';
    const onCover = art === 'cover';
    const fg = onCover ? '#ffffff' : palette.fg;
    ctx.fillStyle = onCover ? '#000000' : palette.bg;
    ctx.fillRect(0, 0, W, height);
    if (onCover) {
        const { albums, songs } = data.lists;
        const own = content === 'song' || content === 'songs' ? songs[0]?.image : content === 'albums' ? albums[0]?.image : null;
        drawBlurredCover(ctx, own || heroImage(data), height, palette);
    }
    const footerY = height - (story ? 120 : 76);
    const frame: Frame = {
        bottom: footerY - (story ? 66 : 50),
        ctx,
        data,
        fg,
        height,
        muted: alpha(fg, 0.68),
        paintArt: (h, cy = h / 2) => {
            if (onCover) return;
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, W, h);
            ctx.clip();
            ARTS[art]({ ctx, cy, data, h, palette, random: seeded(`${data.month}${art}`) });
            ctx.restore();
        },
        palette,
        story,
    };
    if (summary) drawSummary(frame, content === 'full' ? ALL_SECTIONS : options.sections);
    else if (content === 'minutes') drawMinutes(frame);
    else if (content === 'artist' || content === 'song') drawSpotlight(frame, content);
    else drawList(frame, content);
    drawFooter(frame, footerY, summary || content === 'minutes');
}

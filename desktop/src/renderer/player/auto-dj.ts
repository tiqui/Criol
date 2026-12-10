import { normalizeText } from '@shared/text';
import type { Song } from '@shared/types';

import type { ListenEntry } from '@/insights/listening-db';
import { moodProfile, MoodScorer, profileFromPlayCounts } from '@/insights/mood';
import type { Album, Library } from '@/library/library';
import type { UserData } from '@/library/store';

import { genreKinship, genreLookup, isPlaceholder, mainArtist, namesOf, relations, titleKey, weightedOrder, yearGap } from './similarity';

/**
 * Auto DJ: quando a fila está acabando, escolhe mais músicas ou álbuns.
 *
 * "Parecidas": compara com as últimas músicas que você pôs na fila (as que o próprio Auto DJ
 * escolheu contam bem menos, para ele não se afastar do que você pediu), usando gênero, artistas
 * que você ouve juntos, músicas tocadas na mesma sessão e época. Quando faltam parecidas,
 * completa com o que combina com você neste horário. O mesmo artista não toca duas vezes seguidas
 * nem mais de 2 vezes a cada 10 músicas.
 * "Aleatória": qualquer coisa da biblioteca.
 *
 * O Android usa a mesma conta (android/.../playback/AutoDj.kt).
 */

export interface AutoDjOptions {
    mode: 'albums' | 'songs';
    strategy: 'random' | 'similar';
    count: number;
    allowDuplicates: boolean;
}

export interface AutoDjContext {
    library: Library;
    user: UserData;
    /** Escutas em ordem de horário. */
    history: ListenEntry[];
    /** A fila inteira, na ordem de tocar. */
    queue: { song: Song; auto?: boolean }[];
    now?: number;
    random?: () => number;
}

const MAX_SONGS = 150;
const MAX_ALBUMS = 20;
const RECENT_MS = 2 * 60 * 60 * 1000;
/** Ligação mínima (sem contar época, favoritos e notas) para ser considerada parecida. */
const MIN_SIMILAR = 1.6;
/** Encaixe mínimo com o horário para completar a fila. */
const MIN_FIT = 0.5;
const ARTIST_WINDOW = 10;
const MAX_IN_WINDOW = 2;
/** Vezes ouvidas juntas para confiar totalmente na ligação. */
const TOGETHER_EVIDENCE = 3;
const CHOSEN_WEIGHTS = [1, 0.85, 0.7, 0.55, 0.4];
const AUTO_WEIGHTS = [0.3, 0.2];

export const shuffled = <T,>(items: T[], random = Math.random) => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
};

/** Músicas que servem de referência, com peso: as últimas que você escolheu e, fracas, as do Auto DJ. */
export function autoDjSeeds(queue: AutoDjContext['queue']): [Song, number][] {
    const last = (auto: boolean, weights: number[]) =>
        queue
            .filter((i) => Boolean(i.auto) === auto)
            .slice(-weights.length)
            .reverse()
            .map((i, n): [Song, number] => [i.song, weights[n]]);
    return [...last(false, CHOSEN_WEIGHTS), ...last(true, AUTO_WEIGHTS)];
}

/** Nota de semelhança com as referências (0 = nada a ver). */
function similarityScorer({ history, library, now = Date.now(), queue, user }: AutoDjContext) {
    const seeds = autoDjSeeds(queue);
    // Puladas não dizem que duas músicas combinam.
    const heard = history.filter((e) => e.counted);
    const genresOf = genreLookup(library, heard);
    const strongest = Math.max(1e-9, ...seeds.map(([, w]) => w));
    const strong = seeds.filter(([, w]) => w >= strongest / 2).map(([s]) => s);
    const seedArtists = new Set(strong.flatMap(namesOf));
    const related = relations(library, heard, new Set(strong.map((s) => s.id)), seedArtists);
    const normalized = (map: Map<string, number>) => {
        const top = Math.max(TOGETHER_EVIDENCE, ...map.values());
        return (key: string) => (map.get(key) || 0) / top;
    };
    const relatedArtist = normalized(related.artists);
    const heardTogether = normalized(related.songs);
    const favorites = new Set(user.favoriteSongs);

    const seedGenres = seeds.map(([s, w]) => [genresOf(s), w / strongest] as const).filter(([g]) => g.length);
    const totalWeight = seedGenres.reduce((sum, [, w]) => sum + w, 0);
    const genreCache = new Map<string, number>();
    const genreScore = (genres: string[]) => {
        const key = genres.join('\n');
        const cached = genreCache.get(key);
        if (cached !== undefined) return cached;
        let best = 0;
        let sum = 0;
        for (const [wanted, w] of seedGenres) {
            const matches = wanted.map((g) => Math.max(0, ...genres.map((x) => genreKinship(g, x))));
            const match = 0.7 * Math.max(...matches) + (0.3 * matches.reduce((a, b) => a + b, 0)) / matches.length;
            best = Math.max(best, match * w);
            sum += match * w;
        }
        const value = totalWeight > 0 ? 0.5 * best + (0.5 * sum) / totalWeight : 0;
        genreCache.set(key, value);
        return value;
    };

    return (s: Song) => {
        const genres = genresOf(s);
        const genre = genreScore(genres);
        const names = namesOf(s);
        // Gêneros conhecidos e sem parentesco: ter tocado na mesma sessão vale bem menos.
        const clash = genres.length > 0 && totalWeight > 0 && genre <= 0 ? 0.4 : 1;
        let value =
            4 * genre +
            (names.some((n) => seedArtists.has(n)) ? 3 : 0) +
            clash * (2.5 * Math.max(0, ...names.map(relatedArtist)) + 4.5 * heardTogether(s.id));
        if (value < MIN_SIMILAR) return 0;
        const gap = Math.min(...strong.map((seed) => yearGap(seed, s)));
        value += gap <= 3 ? 1.2 : gap <= 8 ? 0.6 : 0;
        if (favorites.has(s.id)) value += 0.6;
        value += (user.ratings[s.id] || 0) * 0.25;
        return value * recentFactor(user, s, now);
    };
}

const recentFactor = (user: UserData, s: Song, now: number) => {
    const last = user.lastPlayed[s.id];
    return last && now - last < RECENT_MS ? 0.25 : 1;
};

/** Quanto cada música combina com você neste horário (a mesma conta da daylist). */
function moodFit({ history, library, now = Date.now(), user }: AutoDjContext) {
    const hours = [new Date(now).getHours()];
    const all = moodProfile(history, null, now);
    const general = all.isEmpty ? profileFromPlayCounts(library.songs, user.playCounts) : all;
    const scorer = new MoodScorer(moodProfile(history, hours, now), general, hours);
    return (s: Song) => scorer.fit(s) * recentFactor(user, s, now);
}

/** Ordem de preferência: parecidas, as que combinam com o horário e, por fim, o resto. */
function rank<T>(items: T[], similarity: (item: T) => number, fit: (item: T) => number, random: () => number) {
    const similar: [T, number][] = [];
    const mood: [T, number][] = [];
    const rest: [T, number][] = [];
    for (const item of items) {
        const score = similarity(item);
        if (score > 0) {
            similar.push([item, score ** 2]);
            continue;
        }
        const f = fit(item);
        if (f >= MIN_FIT) mood.push([item, f ** 4]);
        else rest.push([item, f]);
    }
    return [weightedOrder(similar, random), weightedOrder(mood, random), rest.sort((a, b) => b[1] - a[1]).map(([item]) => item)];
}

export function pickSongs(context: AutoDjContext, opt: AutoDjOptions): Song[] {
    const { library, queue, random = Math.random } = context;
    const count = Math.min(Math.max(opt.count, 1), MAX_SONGS);
    const last = queue[queue.length - 1]?.song;
    if (!last) return [];
    const queueIds = new Set(queue.map((i) => i.song.id));
    const available = library.songs.filter((s) => s.id !== last.id && (opt.allowDuplicates || !queueIds.has(s.id)));
    if (!available.length) return [];
    if (opt.strategy === 'random') return shuffled(available, random).slice(0, count);

    const tiers = rank(available, similarityScorer(context), moodFit(context), random);
    const artists = queue.slice(-(ARTIST_WINDOW - 1)).map((i) => mainArtist(i.song));
    const titles = new Set((opt.allowDuplicates ? queue.slice(-ARTIST_WINDOW) : queue).map((i) => titleKey(i.song)));
    const perAlbum = new Map<string, number>();
    const albumCap = Math.max(2, Math.floor(count / 10));
    const picked: Song[] = [];
    const taken = new Set<string>();

    const notInARow = (s: Song) => isPlaceholder(mainArtist(s)) || mainArtist(s) !== artists[artists.length - 1];
    const spaced = (s: Song) => {
        const artist = mainArtist(s);
        return (
            notInARow(s) &&
            (isPlaceholder(artist) || artists.slice(-(ARTIST_WINDOW - 1)).filter((a) => a === artist).length < MAX_IN_WINDOW) &&
            (perAlbum.get(s.albumId) || 0) < albumCap
        );
    };
    const find = (allowed: (s: Song) => boolean) => {
        for (const tier of tiers) {
            const s = tier.find((x) => !taken.has(x.id) && !titles.has(titleKey(x)) && allowed(x));
            if (s) return s;
        }
        return undefined;
    };
    while (picked.length < count) {
        // Só afrouxa o espaço entre artistas se a biblioteca não tiver outra opção.
        const s = find(spaced) || find(notInARow) || find(() => true);
        if (!s) break;
        picked.push(s);
        taken.add(s.id);
        titles.add(titleKey(s));
        artists.push(mainArtist(s));
        perAlbum.set(s.albumId, (perAlbum.get(s.albumId) || 0) + 1);
    }
    return picked;
}

export function pickAlbums(context: AutoDjContext, opt: AutoDjOptions): Album[] {
    const { library, queue, random = Math.random } = context;
    const count = Math.min(Math.max(opt.count, 1), MAX_ALBUMS);
    const last = queue[queue.length - 1]?.song;
    if (!last) return [];
    const queueAlbums = new Set(queue.map((i) => i.song.albumId));
    const available = library.albums.filter((a) => a.id !== last.albumId && a.songs.length > 0 && (opt.allowDuplicates || !queueAlbums.has(a.id)));
    if (!available.length) return [];
    if (opt.strategy === 'random') return shuffled(available, random).slice(0, count);

    const similarity = similarityScorer(context);
    const fit = moodFit(context);
    const favorites = new Set(context.user.favoriteAlbums);
    const average = (a: Album, score: (s: Song) => number) => a.songs.reduce((sum, s) => sum + score(s), 0) / a.songs.length;
    const albumSimilarity = (a: Album) => {
        const value = average(a, similarity);
        return value >= MIN_SIMILAR ? value + (favorites.has(a.id) ? 1 : 0) : 0;
    };
    const pool = rank(available, albumSimilarity, (a) => average(a, fit), random).flat();
    const artistOf = (a: Album) => normalizeText(a.artistNames[0] || '');
    const picked: Album[] = [];
    let previous = normalizeText(last.albumArtist || last.artists[0] || last.artist);
    while (picked.length < count && pool.length) {
        const [album] = pool.splice(Math.max(0, pool.findIndex((a) => artistOf(a) !== previous)), 1);
        picked.push(album);
        previous = artistOf(album);
    }
    return picked;
}

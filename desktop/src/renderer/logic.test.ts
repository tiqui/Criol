import { describe, expect, it } from 'vitest';

import type { Song } from '@shared/types';

import type { ListenEntry } from './insights/listening-db';
import { Library, VARIOUS_ARTISTS } from './library/library';
import type { UserData } from './library/store';
import { md5 } from './lib/md5';
import { autoDjSeeds, pickAlbums, pickSongs } from './player/auto-dj';
import { genreKinship, titleKey } from './player/similarity';
import { buildRadio } from './player/song-radio';

const song = (id: string, patch: Partial<Song> = {}): Song => ({
    album: 'Álbum',
    albumArtist: '',
    albumId: 'al1',
    artist: 'Artista',
    artists: ['Artista'],
    bitrate: 0,
    coverId: null,
    dateAdded: 0,
    disc: 1,
    durationMs: 200_000,
    format: 'mp3',
    genres: ['Rock'],
    id,
    path: '',
    sampleRate: 0,
    size: 0,
    title: `Música ${id}`,
    track: Number(id.replace(/\D/g, '')) || 0,
    year: 2000,
    ...patch,
});

const user: UserData = { favoriteAlbums: [], favoriteArtists: [], favoriteSongs: [], lastPlayed: {}, playCounts: {}, playlists: [], ratings: {} };

describe('md5', () => {
    it('confere com valores conhecidos', () => {
        expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
        expect(md5('sesame')).toBe('c8dae1c50e092f3d877192fc555b1dcf');
        expect(md5('ação senhas4lt')).toBe('56df47c57ee8ff64032463b2be0e8923');
    });
});

describe('biblioteca', () => {
    const lib = new Library([
        song('s2', { track: 2 }),
        song('s1', { track: 1 }),
        song('c1', { album: 'Coletânea', albumId: 'al2', artist: 'X', artists: ['X'], genres: ['Pop'] }),
        song('c2', { album: 'Coletânea', albumId: 'al2', artist: 'Y feat', artists: ['Y'], genres: ['Pop'] }),
        song('p1', { album: 'Pastas', albumId: 'al3', path: 'A/B/01 - p1.mp3' }),
    ]);

    it('monta álbuns em ordem de faixa', () => {
        expect(lib.albumsById.get('al1')!.songs.map((s) => s.id)).toEqual(['s1', 's2']);
        expect(lib.albumsById.get('al2')!.artist).toBe(VARIOUS_ARTISTS);
    });

    it('monta artistas, gêneros e pastas', () => {
        expect(lib.artistByName('artista')?.songs).toHaveLength(3);
        expect(lib.artistByName('X')?.appearsOn).toHaveLength(1);
        expect(lib.genres[0].name).toBe('Rock');
        expect(lib.foldersByPath.get('A')?.totalSongs).toBe(1);
        expect(lib.hasFolders).toBe(true);
    });

    it('busca ignorando acentos', () => {
        expect(lib.search('coletanea').albums.map((a) => a.id)).toEqual(['al2']);
        expect(lib.search('musica s1').songs.map((s) => s.id)).toEqual(['s1']);
    });
});

describe('rádio e Auto DJ', () => {
    const songs = Array.from({ length: 60 }, (_, i) =>
        song(`r${i}`, {
            album: `Álbum ${i % 12}`,
            albumId: `a${i % 12}`,
            artist: `Artista ${i % 6}`,
            artists: [`Artista ${i % 6}`],
            genres: [i % 2 ? 'Rock' : 'Jazz'],
            title: `Faixa ${i}`,
        }),
    );
    const lib = new Library(songs);

    it('o rádio não repete a semente nem o mesmo artista em sequência', () => {
        const seed = songs[0];
        const radio = buildRadio(lib, user, [], seed, 20);
        expect(radio).toHaveLength(20);
        expect(radio.some((s) => s.id === seed.id)).toBe(false);
        for (let i = 1; i < radio.length; i += 1) expect(radio[i].artists[0]).not.toBe(radio[i - 1].artists[0]);
        expect(new Set(radio.map(titleKey)).size).toBe(radio.length);
    });

    it('o Auto DJ respeita a quantidade e evita o que já está na fila', () => {
        const picks = pickSongs({ history: [], library: lib, queue: [songs[3], songs[5], songs[1]].map((s) => ({ song: s })), user }, { allowDuplicates: false, count: 5, mode: 'songs', strategy: 'similar' });
        expect(picks).toHaveLength(5);
        expect(picks.some((s) => s.id === 'r3' || s.id === 'r5' || s.id === 'r1')).toBe(false);
    });
});

describe('Auto DJ: parecidas', () => {
    // Como numa biblioteca do Navidrome: gêneros escritos de jeitos diferentes e músicas sem gênero.
    const catalog: [string, string[], number][] = [
        ['Yeat', ['Trap'], 2023], ['Don Toliver', [], 2023], ['Travis Scott', ['Hip-Hop'], 2021], ['Future', ['Rap'], 2022],
        ['Playboi Carti', ['Hip Hop/Rap'], 2020], ['Lil Uzi Vert', ['Trap'], 2020], ['Ken Carson', ['Rage Rap'], 2023], ['Gunna', ['Trap'], 2022],
        ['Grupo Revelação', ['Pagode'], 2005], ['Phil Collins', ['Pop Rock'], 1985], ['The Waterboys', ['Folk Rock'], 1985], ['Al Green', ['Soul'], 1972],
        ['Slayer', ['Thrash Metal'], 1986], ['Cartola', ['Samba'], 1976], ['Bach', ['Classical'], 0], ['Metallica', ['Metal'], 1991],
    ];
    const songs = catalog.flatMap(([artist, genres, year]) =>
        Array.from({ length: 6 }, (_, i) =>
            song(`${artist}-${i}`, {
                albumId: `${artist}-al${i % 3}`,
                artist,
                artists: [artist],
                // Don Toliver só tem gênero numa das faixas.
                genres: artist === 'Don Toliver' && i === 0 ? ['Hip-Hop'] : genres,
                title: `${artist} ${i}`,
                year,
            }),
        ),
    );
    const library = new Library(songs);
    const hipHop = new Set(catalog.slice(0, 8).map(([artist]) => artist));
    const by = (artist: string, i = 0) => songs.find((s) => s.id === `${artist}-${i}`)!;
    const options = { allowDuplicates: false, count: 10, mode: 'songs', strategy: 'similar' } as const;
    const now = new Date(2026, 11, 10, 20).getTime();
    const listen = (s: Song, playedAt: number, counted = true): ListenEntry => ({
        album: s.album, albumId: s.albumId, artist: s.artist, artistId: null, artists: [{ id: s.artist, name: s.artist }], counted,
        durationMs: s.durationMs, genres: s.genres, id: `${s.id}@${playedAt}`, imageId: null, listenedMs: counted ? 180_000 : 12_000,
        playedAt, serverId: 'x', songId: s.id, title: s.title,
    });

    it('gêneros aparentados combinam, os outros não', () => {
        expect(genreKinship('Hip-Hop', 'hip hop')).toBeGreaterThan(0);
        expect(genreKinship('Rap', 'Trap')).toBeGreaterThan(0);
        expect(genreKinship('Pagode', 'Samba')).toBeGreaterThan(0);
        expect(genreKinship('Trap', 'Pagode')).toBe(0);
        expect(genreKinship('Dubstep', 'Dub')).toBe(0);
        expect(genreKinship('Trip Hop', 'Trap')).toBe(0);
    });

    it('depois de trap não vem pagode nem rock, mesmo com músicas sem gênero', () => {
        for (let n = 0; n < 30; n += 1) {
            const picks = pickSongs({ history: [], library, now, queue: [{ song: by('Yeat') }, { song: by('Don Toliver', 1) }], user }, options);
            expect(picks).toHaveLength(10);
            expect(picks.filter((s) => !hipHop.has(s.artist)).map((s) => s.artist)).toEqual([]);
        }
    });

    it('continua no mesmo estilo ao longo de muitas rodadas, sem agrupar artistas', () => {
        const queue: { song: Song; auto?: boolean }[] = [{ song: by('Yeat') }];
        for (let n = 0; n < 8; n += 1) {
            const picks = pickSongs({ history: [], library, now, queue, user }, { ...options, count: 5 });
            queue.push(...picks.map((s) => ({ auto: true, song: s })));
        }
        expect(queue).toHaveLength(41);
        expect(queue.every((i) => hipHop.has(i.song.artist))).toBe(true);
        queue.forEach((item, i) => {
            if (i > 0) expect(item.song.artist).not.toBe(queue[i - 1].song.artist);
            const before = queue.slice(Math.max(0, i - 9), i).filter((x) => x.song.artist === item.song.artist);
            expect(before.length).toBeLessThan(2);
        });
    });

    it('as músicas que você escolheu pesam mais que as do Auto DJ', () => {
        const seeds = autoDjSeeds([{ song: by('Yeat') }, { auto: true, song: by('Cartola') }, { auto: true, song: by('Slayer') }]);
        expect(seeds.map(([s, w]) => [s.artist, w])).toEqual([['Yeat', 1], ['Slayer', 0.3], ['Cartola', 0.2]]);
    });

    it('sem parecidas, completa com o que você ouve neste horário', () => {
        const history = Array.from({ length: 24 }, (_, i) => listen(by(i % 2 ? 'Cartola' : 'Grupo Revelação', i % 6), now - (i + 1) * 24 * 3_600_000)).reverse();
        for (let n = 0; n < 20; n += 1) {
            const picks = pickSongs({ history, library, now, queue: [{ song: by('Bach') }], user }, { ...options, count: 3 });
            expect(picks.slice(1).every((s) => ['Bach', 'Cartola', 'Grupo Revelação'].includes(s.artist))).toBe(true);
        }
    });

    it('uma única sessão misturada não faz dois gêneros diferentes combinarem', () => {
        const history = [listen(by('Yeat'), now - 90_000_000), listen(by('Phil Collins'), now - 89_800_000), listen(by('Slayer'), now - 89_700_000, false)];
        for (let n = 0; n < 20; n += 1) {
            const picks = pickSongs({ history, library, now, queue: [{ song: by('Yeat') }], user }, options);
            expect(picks.every((s) => hipHop.has(s.artist))).toBe(true);
        }
    });

    it('álbuns seguem a mesma regra', () => {
        for (let n = 0; n < 20; n += 1) {
            const albums = pickAlbums({ history: [], library, now, queue: [{ song: by('Yeat') }], user }, { ...options, count: 5, mode: 'albums' });
            expect(albums).toHaveLength(5);
            expect(albums.every((a) => hipHop.has(a.songs[0].artist))).toBe(true);
            albums.forEach((a, i) => i > 0 && expect(a.songs[0].artist).not.toBe(albums[i - 1].songs[0].artist));
        }
    });

    it('biblioteca com um artista só ainda completa a fila', () => {
        const solo = new Library(songs.filter((s) => s.artist === 'Yeat'));
        expect(pickSongs({ history: [], library: solo, now, queue: [{ song: by('Yeat') }], user }, { ...options, count: 4 })).toHaveLength(4);
    });
});

describe('capas dos gêneros', () => {
    it('uma capa por artista, começando por quem tem mais músicas no gênero', () => {
        const songs = [
            song('g1', { albumId: 'a1', artist: 'Pouco', artists: ['Pouco'], coverId: 'c-pouco', genres: ['Hip Hop'] }),
            song('g2', { albumId: 'a2', artist: 'Muito', artists: ['Muito'], coverId: 'c-muito', genres: ['Hip Hop'] }),
            song('g3', { albumId: 'a2', artist: 'Muito', artists: ['Muito'], coverId: 'c-muito', genres: ['Hip Hop'] }),
            song('g4', { albumId: 'a3', artist: 'Muito', artists: ['Muito'], coverId: 'c-muito-2', genres: ['Hip Hop'] }),
            song('g5', { albumId: 'a4', artist: 'SemCapa', artists: ['SemCapa'], coverId: null, genres: ['Hip Hop'] }),
        ];
        const genre = new Library(songs).genres.find((g) => g.name === 'Hip Hop')!;
        expect(genre.coverIds).toEqual(['c-muito', 'c-pouco']);
        expect(genre.coverId).toBe('c-muito');
    });

    it('gênero sem nenhuma capa fica sem imagem', () => {
        const genre = new Library([song('h1', { genres: ['Jazz'] })]).genres[0];
        expect(genre.coverIds).toEqual([]);
        expect(genre.coverId).toBeNull();
    });
});

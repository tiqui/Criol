import { describe, expect, it } from 'vitest';

import type { ListenEntry } from './listening-db';
import { buildMonthlyRecap } from './monthly-recap';
import { encodeBackup, type LocalProfile, mergeHistory, mergeProfile, mergeRecaps, parseBackup } from './profile-backup';

const at = (m: number, d: number, h: number, min = 0, s = 0) => new Date(2026, m - 1, d, h, min, s).getTime();

const listen = (id: string, title: string, playedAt: number, patch: Partial<ListenEntry> = {}): ListenEntry => ({
    album: 'LP',
    albumId: 'a',
    artist: 'Miles Davis',
    artistId: null,
    artists: [{ id: 'miles davis', name: 'Miles Davis' }],
    counted: true,
    durationMs: 300_000,
    genres: ['Jazz'],
    id,
    imageId: null,
    listenedMs: 180_000,
    playedAt,
    serverId: 'local',
    songId: `song-${title}`,
    title,
    ...patch,
});

const profile = (patch: Partial<LocalProfile> = {}): LocalProfile => ({
    accent: '#1db954',
    avatar: null,
    banner: null,
    bio: '',
    createdAt: 2_000,
    displayName: '',
    pinnedBadge: null,
    recaps: {},
    seenRecaps: [],
    ...patch,
});

describe('backup do perfil', () => {
    it('junta o histórico sem duplicar e completando o que falta', () => {
        const t = at(10, 10, 8);
        const local = [listen('a', 'So What', t), listen('b', 'Blue in Green', t + 600_000, { album: '', counted: false, genres: [], listenedMs: 15_000 })];
        const incoming = [
            listen('a', 'So What', t),
            listen('x', 'blue in green', t + 640_000, { listenedMs: 200_000 }),
            listen('y', 'Freddie Freeloader', t + 1_200_000),
            listen('z', 'Freddie Freeloader', t + 1_230_000),
            listen('w', 'So What', t + 86_400_000),
        ];
        const merge = mergeHistory(local, incoming);
        expect(merge.fresh.map((e) => e.id)).toEqual(['y', 'w']);
        expect(merge.updated).toHaveLength(1);
        expect(merge.updated[0]).toMatchObject({ album: 'LP', counted: true, genres: ['Jazz'], id: 'b', listenedMs: 200_000 });
        const again = mergeHistory([local[0], merge.updated[0], ...merge.fresh], incoming);
        expect(again.fresh).toHaveLength(0);
        expect(again.updated).toHaveLength(0);
    });

    it('o perfil daqui fica e só entra o que está vazio', () => {
        const incoming = { accent: '#ff8a3d', avatar: 'data:image/jpeg;base64,AQID', banner: null, bio: 'Ouço jazz de manhã', createdAt: 1_000, displayName: 'Outro nome', pinnedBadge: 'night-owl' };
        const { filled, patch } = mergeProfile(profile({ displayName: 'tiqui', seenRecaps: ['2026-09'] }), incoming, ['2026-10']);
        expect(patch.displayName).toBeUndefined();
        expect(patch.accent).toBeUndefined();
        expect(patch).toMatchObject({ avatar: incoming.avatar, bio: incoming.bio, createdAt: 1_000, pinnedBadge: 'night-owl', seenRecaps: ['2026-09', '2026-10'] });
        expect(filled).toEqual(['bio', 'avatar', 'pinned']);
        expect(mergeProfile(profile({ avatar: 'data:image/jpeg;base64,AA' }), incoming, []).patch.avatar).toBeUndefined();
        expect(mergeProfile(profile(), incoming, []).patch).toMatchObject({ accent: '#ff8a3d', displayName: 'Outro nome' });
    });

    it('resumos acrescentam e são recalculados só quando ganham', () => {
        const oct = [listen('1', 'So What', at(10, 5, 9)), listen('2', 'Blue in Green', at(10, 6, 9))];
        const old = buildMonthlyRecap(oct.slice(0, 1), '2026-10');
        const sept = buildMonthlyRecap([listen('3', 'Milestones', at(9, 3, 9))], '2026-09');
        const { changed, recaps } = mergeRecaps({ '2026-10': old }, [sept, old], oct, new Set(['2026-10', '2026-11']), '2026-11');
        expect(recaps['2026-09']).toBe(sept);
        expect(recaps['2026-10'].totalMs).toBe(360_000);
        expect(recaps['2026-11']).toBeUndefined();
        expect(changed).toBe(2);
        const kept = mergeRecaps({ '2026-10': recaps['2026-10'] }, [], oct.slice(0, 1), new Set(['2026-10']), '2026-11');
        expect(kept.recaps['2026-10']).toBe(recaps['2026-10']);
        expect(kept.changed).toBe(0);
    });

    it('lê o próprio arquivo, o do Android e o histórico antigo', () => {
        const entries = [listen('a', 'So What', at(10, 10, 8))];
        const recap = buildMonthlyRecap(entries, '2026-10');
        const mine = parseBackup(encodeBackup(profile({ avatar: 'data:image/jpeg;base64,CQg=', displayName: 'tiqui', recaps: { '2026-10': recap } }), entries), 'local');
        expect(mine.profile).toMatchObject({ accent: '#1db954', avatar: 'data:image/jpeg;base64,CQg=', displayName: 'tiqui' });
        expect(mine.history).toEqual(entries);
        expect(mine.recaps[0].totalMs).toBe(recap.totalMs);

        const android = JSON.stringify({
            app: 'android',
            format: 'criol-profile',
            history: [{ artists: ['John Coltrane'], counted: true, id: 'd1', listenedMs: 200_000, playedAt: 1_767_000_000_000, songId: 's', title: 'Naima' }],
            profile: { accent: '#7C5CFF', bio: '', createdAt: 5, displayName: 'tiqui' },
            recaps: [{ activeDays: 1, favoriteDaypart: 'MORNING', generatedAt: 1, month: '2026-10', plays: 1, totalMs: 60_000 }],
            seenRecaps: ['2026-10'],
            version: 1,
        });
        const fromAndroid = parseBackup(android, 'local');
        expect(fromAndroid.recaps[0].favoriteDaypart).toBe('morning');
        expect(fromAndroid.history[0]).toMatchObject({ artist: 'John Coltrane', artists: [{ name: 'John Coltrane' }], serverId: 'local' });
        expect(fromAndroid.profile?.accent).toBe('#7c5cff');

        const legacy = parseBackup(JSON.stringify([{ artist: 'X', id: 'o1', listenedMs: 1000, playedAt: 10, songId: 's', title: 'T' }]), 'local');
        expect(legacy.profile).toBeNull();
        expect(legacy.history[0].id).toBe('o1');
        expect(() => parseBackup('{"format":"outra-coisa"}', 'local')).toThrow();
    });
});

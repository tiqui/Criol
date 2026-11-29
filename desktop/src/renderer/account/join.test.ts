import { describe, expect, it } from 'vitest';

import type { SourceConfig } from '@/sources/types';

import { joinProfiles, joinSources } from './join';

const source = (id: string, url: string, username = 'tiqui'): SourceConfig => ({ createdAt: 1, id, name: url, type: 'subsonic', url, username });

describe('juntar os dados do navegador à conta', () => {
    it('o perfil da conta fica e o do navegador completa o que falta', () => {
        const server = { accent: '#7c5cff', avatar: null, bio: '', createdAt: 5_000, displayName: 'tiqui', pinnedBadge: null, recaps: {}, seenRecaps: ['2026-10'] };
        const local = {
            accent: '#1db954',
            avatar: 'data:image/jpeg;base64,AA',
            bio: 'jazz de manhã',
            createdAt: 1_000,
            displayName: 'Outro',
            pinnedBadge: 'night-owl',
            recaps: {},
            seenRecaps: ['2026-09'],
        };
        expect(joinProfiles(server, local)).toEqual({
            accent: '#7c5cff',
            avatar: local.avatar,
            bio: 'jazz de manhã',
            createdAt: 1_000,
            displayName: 'tiqui',
            pinnedBadge: 'night-owl',
            recaps: {},
            seenRecaps: ['2026-10', '2026-09'],
        });
    });

    it('servidores dos dois lados ficam, sem repetir o mesmo servidor', () => {
        const server = { activeId: 'a', sources: [source('a', 'http://navidrome:4533')] };
        const local = { activeId: 'b', sources: [source('b', 'http://NAVIDROME:4533/'), source('c', 'http://jellyfin:8096')] };
        const joined = joinSources(server, local);
        expect(joined.sources.map((s) => s.id)).toEqual(['a', 'c']);
        expect(joined.activeId).toBe('a');
    });
});

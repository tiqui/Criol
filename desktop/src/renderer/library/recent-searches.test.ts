import { describe, expect, it } from 'vitest';

import { addRecent, pruneRecent, RECENT_LIMIT, RECENT_MAX_AGE, removeRecent, type RecentSearch } from './recent-searches';

const DAY = 24 * 60 * 60 * 1000;

describe('buscas recentes', () => {
    it('põe a mais nova no topo e não repete', () => {
        let list: RecentSearch[] = [];
        list = addRecent(list, { id: 'a1', kind: 'album' }, 1000);
        list = addRecent(list, { id: 'x', kind: 'artist' }, 2000);
        list = addRecent(list, { id: 'a1', kind: 'album' }, 3000);
        expect(list.map((r) => r.id)).toEqual(['a1', 'x']);
        expect(list[0].at).toBe(3000);
    });

    it('trata o mesmo id de tipos diferentes como itens diferentes', () => {
        let list: RecentSearch[] = [];
        list = addRecent(list, { id: '1', kind: 'album' }, 1);
        list = addRecent(list, { id: '1', kind: 'song' }, 2);
        expect(list).toHaveLength(2);
    });

    it('junta textos digitados que só mudam em maiúsculas e espaços', () => {
        let list: RecentSearch[] = [];
        list = addRecent(list, { id: 'Gal  Costa ', kind: 'query' }, 1);
        list = addRecent(list, { id: 'gal costa', kind: 'query' }, 2);
        expect(list).toEqual([{ at: 2, id: 'gal costa', kind: 'query' }]);
        expect(addRecent([], { id: '   ', kind: 'query' }, 3)).toEqual([]);
    });

    it(`guarda no máximo ${RECENT_LIMIT}`, () => {
        let list: RecentSearch[] = [];
        for (let i = 0; i < RECENT_LIMIT + 5; i += 1) list = addRecent(list, { id: `s${i}`, kind: 'song' }, i);
        expect(list).toHaveLength(RECENT_LIMIT);
        expect(list[0].id).toBe(`s${RECENT_LIMIT + 4}`);
    });

    it('apaga depois de 30 dias sem uso', () => {
        const now = 100 * DAY;
        const list: RecentSearch[] = [
            { at: now - DAY, id: 'novo', kind: 'album' },
            { at: now - RECENT_MAX_AGE - 1, id: 'velho', kind: 'album' },
        ];
        expect(pruneRecent(list, now).map((r) => r.id)).toEqual(['novo']);
        // Usar de novo renova a validade.
        expect(addRecent(list, { id: 'velho', kind: 'album' }, now).map((r) => r.id)).toEqual(['velho', 'novo']);
    });

    it('descarta datas no futuro (relógio mexido)', () => {
        expect(pruneRecent([{ at: 10 * DAY, id: 'x', kind: 'song' }], DAY)).toEqual([]);
    });

    it('remove um item', () => {
        const list = addRecent(addRecent([], { id: 'a', kind: 'genre' }, 1), { id: 'b', kind: 'query' }, 2);
        expect(removeRecent(list, { id: 'B', kind: 'query' }).map((r) => r.id)).toEqual(['a']);
    });
});

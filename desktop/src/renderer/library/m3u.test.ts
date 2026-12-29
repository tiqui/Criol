import { describe, expect, it } from 'vitest';

import type { Song } from '@shared/types';

import { buildM3u, matchM3u, parseM3u } from './m3u';

const song = (id: string, artist: string, title: string, path: string, durationMs = 200000) => ({ artist, durationMs, id, path, title }) as Song;

const library = [
    song('1', 'Gal Costa', 'Vapor Barato', 'Gal Costa/Fa-Tal/03 - Vapor Barato.flac'),
    song('2', 'Novos Baianos', 'Preta Pretinha', 'Novos Baianos/Acabou Chorare/02 - Preta Pretinha.mp3'),
    song('3', 'Tim Maia', 'Azul da Cor do Mar', 'Tim Maia/1970/05 - Azul da Cor do Mar.mp3'),
];

describe('M3U', () => {
    it('exporta e importa de volta na mesma ordem', () => {
        const text = buildM3u('Domingo', [library[2], library[0]], (s) => `D:\\Música\\${s.path.replace(/\//g, '\\')}`);
        expect(text.startsWith('#EXTM3U\n#PLAYLIST:Domingo\n#EXTINF:200,Tim Maia - Azul da Cor do Mar\n')).toBe(true);
        const parsed = parseM3u(text);
        expect(parsed.name).toBe('Domingo');
        expect(matchM3u(parsed.entries, library).ids).toEqual(['3', '1']);
    });

    it('casa pelo caminho mesmo vindo de outro computador ou de um link file://', () => {
        const text = '#EXTM3U\r\n/home/ana/musica/Novos Baianos/Acabou Chorare/02 - Preta Pretinha.mp3\r\nfile:///C:/Music/Gal%20Costa/Fa-Tal/03%20-%20Vapor%20Barato.flac\r\n';
        expect(matchM3u(parseM3u(text).entries, library).ids).toEqual(['2', '1']);
    });

    it('sem caminho conhecido, usa artista e título do #EXTINF e depois o nome do arquivo', () => {
        const text = '#EXTM3U\n#EXTINF:123,tim maia - azul da cor do mar\nqualquer/lugar/faixa.ogg\nX:/outra/pasta/02. Preta Pretinha.ogg\n';
        expect(matchM3u(parseM3u(text).entries, library).ids).toEqual(['3', '2']);
    });

    it('caminho com % solto não quebra a leitura', () => {
        expect(matchM3u(parseM3u('C:/x/100% Hits/02 - Preta Pretinha.mp3\n').entries, library).ids).toEqual(['2']);
    });

    it('lista o que não achou', () => {
        const { ids, missing } = matchM3u(parseM3u('#EXTINF:1,Fulano - Inexistente\nnada.mp3\n').entries, library);
        expect(ids).toEqual([]);
        expect(missing).toHaveLength(1);
        expect(missing[0].title).toBe('Inexistente');
    });
});

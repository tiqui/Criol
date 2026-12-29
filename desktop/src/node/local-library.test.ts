import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createLocalLibrary, normalizeRoots } from './local-library';

const temps: string[] = [];
const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'criol-lib-'));
    temps.push(dir);
    return dir;
};
afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { force: true, recursive: true });
});

/** Arquivos falsos: sem tags legíveis, o nome vira título/álbum/artista. */
function musicFolder(files: string[]) {
    const root = temp();
    for (const rel of files) {
        mkdirSync(join(root, rel, '..'), { recursive: true });
        writeFileSync(join(root, rel), `fake ${rel}`);
    }
    return root;
}

const library = () => createLocalLibrary({ dataDir: temp(), saveArt: async () => false });
const noop = () => undefined;

describe('biblioteca de pastas', () => {
    it('lê mais de uma pasta e mantém os ids da pasta principal', async () => {
        const main = musicFolder(['Artista/Álbum/01 - Um.mp3', 'Artista/Álbum/02 - Dois.mp3']);
        const extra = musicFolder(['Outro/Disco/01 - Três.mp3']);
        const lib = library();
        const single = await lib.scan('src', main, noop);
        const both = await lib.scan('src', [main, extra], noop);

        expect(both.songs).toHaveLength(3);
        const idsBefore = single.songs.map((s) => s.id).sort();
        expect(idsBefore.every((id) => both.songs.some((s) => s.id === id))).toBe(true);

        const fromExtra = both.songs.find((s) => s.title.includes('Três'))!;
        expect(fromExtra.path.endsWith('Outro/Disco/01 - Três.mp3')).toBe(true);
        expect(fromExtra.path).not.toMatch(/^@/);
        expect(lib.songPath('src', fromExtra.id)).toBe(join(extra, 'Outro', 'Disco', '01 - Três.mp3'));
    });

    it('pasta principal em outro lugar (outra letra de disco): mesmos ids', async () => {
        const first = musicFolder(['A/B/01 - Um.mp3', 'A/B/02 - Dois.mp3']);
        const moved = join(temp(), 'copia');
        cpSync(first, moved, { recursive: true });
        for (const rel of ['A/B/01 - Um.mp3', 'A/B/02 - Dois.mp3']) {
            const st = statSync(join(first, rel));
            utimesSync(join(moved, rel), st.atime, st.mtime);
        }
        const lib = library();
        const before = await lib.scan('src', first, noop);
        const after = await lib.scan('src', moved, noop);
        expect(after.songs.map((s) => s.id).sort()).toEqual(before.songs.map((s) => s.id).sort());
        const song = after.songs[0];
        expect(lib.songPath('src', song.id)!.startsWith(moved)).toBe(true);
    });

    it('carrega o índice salvo só com as mesmas pastas', async () => {
        const main = musicFolder(['x/01 - Um.mp3']);
        const extra = musicFolder(['y/01 - Dois.mp3']);
        const lib = library();
        await lib.scan('src', [main, extra], noop);
        expect((await lib.load('src', [main, extra]))?.songs).toHaveLength(2);
        expect(await lib.load('src', [main])).toBeNull();
    });

    it('índice antigo (uma pasta em "root") continua valendo', async () => {
        const main = musicFolder(['x/01 - Um.mp3']);
        const dataDir = temp();
        const lib = createLocalLibrary({ dataDir, saveArt: async () => false });
        await lib.scan('src', main, noop);
        const file = join(dataDir, 'src', 'index.json');
        const index = JSON.parse(readFileSync(file, 'utf8'));
        index.root = index.roots[0];
        delete index.roots;
        writeFileSync(file, JSON.stringify(index));
        const fresh = createLocalLibrary({ dataDir, saveArt: async () => false });
        expect((await fresh.load('src', main))?.songs).toHaveLength(1);
    });

    it('pasta fora do ar: não apaga o índice nem as músicas', async () => {
        const main = musicFolder(['x/01 - Um.mp3', 'x/02 - Dois.mp3']);
        const lib = library();
        await lib.scan('src', main, noop);
        rmSync(main, { force: true, recursive: true });
        await expect(lib.scan('src', main, noop)).rejects.toThrow(/indisponível/);
        expect((await lib.load('src', main))?.songs).toHaveLength(2);
    });

    it('pasta extra fora do ar também para o escaneamento', async () => {
        const main = musicFolder(['x/01 - Um.mp3']);
        const lib = library();
        await expect(lib.scan('src', [main, join(main, '..', 'nao-existe-criol')], noop)).rejects.toThrow(/indisponível/);
    });

    it('ignora pasta repetida ou dentro de outra', () => {
        const main = temp();
        expect(normalizeRoots([main, join(main, 'sub'), main, ''])).toEqual([main]);
    });
});

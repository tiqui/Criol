// Teste do servidor da versão web (docker/server.mjs): contas, sessões, administração, dados e a
// pasta de músicas.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createCriolServer, optionsFromEnv } from './server.mjs';

let base = '';
let app: Awaited<ReturnType<typeof createCriolServer>>;
let dataDir: string;

/** MP3 de verdade (curto e mudo) com as tags ID3v2.4 pedidas. */
function mp3(tags: Record<string, string>) {
    const syncsafe = (n: number) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
    const frames = Object.entries(tags).map(([id, text]) => {
        const data = Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')]);
        return Buffer.concat([Buffer.from(id, 'latin1'), syncsafe(data.length), Buffer.from([0, 0]), data]);
    });
    const body = Buffer.concat(frames);
    const header = Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0]), syncsafe(body.length)]);
    // Quadros MPEG-1 Layer III de 128 kbps a 44,1 kHz (417 bytes cada), em silêncio.
    const frame = Buffer.alloc(417);
    frame.set([0xff, 0xfb, 0x90, 0x64]);
    return Buffer.concat([header, body, ...Array.from({ length: 40 }, () => frame)]);
}

/** Um "navegador": guarda o cookie da sessão entre os pedidos. */
class Browser {
    cookie = '';
    async call(path: string, method = 'GET', body?: unknown, extra: Record<string, string> = {}) {
        const response = await fetch(base + path, {
            body: body === undefined ? undefined : JSON.stringify(body),
            headers: { 'X-Criol': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(this.cookie ? { Cookie: this.cookie } : {}), ...extra },
            method,
        });
        const set = response.headers.get('set-cookie');
        if (set) this.cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
        return { body: await response.json().catch(() => null), headers: response.headers, status: response.status };
    }
}

beforeAll(async () => {
    const web = mkdtempSync(join(tmpdir(), 'criol-web-'));
    mkdirSync(join(web, 'assets'));
    writeFileSync(join(web, 'index.html'), '<!doctype html><div id="root"></div>');
    writeFileSync(join(web, 'assets', 'app-123.js'), `console.log(${JSON.stringify('x'.repeat(5000))});`);
    dataDir = mkdtempSync(join(tmpdir(), 'criol-data-'));
    // Dados guardados pela versão 2.1.4 (por conta do Navidrome).
    const legacy = join(dataDir, 'users', 'a'.repeat(32));
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, 'account.txt'), 'subsonic|http://navidrome:4533|tiqui\n');
    writeFileSync(join(legacy, 'profile.json'), JSON.stringify({ data: { displayName: 'Do Navidrome' }, updatedAt: 7 }));
    writeFileSync(join(legacy, 'history.jsonl'), `${JSON.stringify({ id: 'old1', playedAt: 1, songId: 's' })}\n`);

    // Pasta de músicas: uma com tags, capa e letra ao lado; outra sem tag nenhuma.
    const music = mkdtempSync(join(tmpdir(), 'criol-music-'));
    mkdirSync(join(music, 'Yeat', 'Lyfë'), { recursive: true });
    writeFileSync(join(music, 'Yeat', 'Lyfë', '01 - Griddlë.mp3'), mp3({ TALB: 'Lyfë', TCON: 'Trap', TDRC: '2024', TIT2: 'Griddlë', TPE1: 'Yeat; Don Toliver', TRCK: '1' }));
    writeFileSync(join(music, 'Yeat', 'Lyfë', '01 - Griddlë.lrc'), '[00:01.00]Primeira linha');
    writeFileSync(join(music, 'Yeat', 'Lyfë', 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    mkdirSync(join(music, 'Cartola', 'Verde que te quero rosa'), { recursive: true });
    writeFileSync(join(music, 'Cartola', 'Verde que te quero rosa', '03 - As Rosas Não Falam.mp3'), mp3({}));

    app = await createCriolServer({
        ...optionsFromEnv({}),
        dataDir,
        musicDir: music,
        rescanMinutes: 0,
        serverType: 'subsonic',
        serverUrl: 'http://navidrome:4533',
        webDir: web,
    });
    base = `http://127.0.0.1:${await app.listen(0)}`;
    await app.scanMusic();
});

afterAll(() => app?.close());

const admin = new Browser();
const ana = new Browser();

describe('contas da versão web', () => {
    it('começa pedindo a conta de administrador e mostra os dados guardados antes', async () => {
        const config = await (await fetch(`${base}/config.js`)).text();
        expect(config).toContain('"accounts": true');
        expect(config).toContain('"musicFolder": true');
        const { body } = await new Browser().call('/api/auth/state');
        expect(body.setup).toBe(true);
        expect(body.user).toBeNull();
        expect(body.legacy).toEqual([{ id: 'a'.repeat(32), label: 'tiqui (Navidrome/Subsonic http://navidrome:4533)' }]);
    });

    it('cria o administrador, traz os dados antigos e já entra', async () => {
        expect((await admin.call('/api/auth/setup', 'POST', { name: 'tiqui', password: '12' })).body.error).toBe('password');
        const created = await admin.call('/api/auth/setup', 'POST', { legacy: 'a'.repeat(32), name: 'tiqui', password: 'senha-forte' });
        expect(created.status).toBe(200);
        expect(created.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/);
        expect((await admin.call('/api/auth/state')).body.user).toMatchObject({ admin: true, name: 'tiqui' });
        expect((await admin.call('/api/sync/profile')).body.data.displayName).toBe('Do Navidrome');
        expect((await admin.call('/api/sync/history')).body.entries.map((e: { id: string }) => e.id)).toEqual(['old1']);
        expect(existsSync(join(dataDir, 'users', 'a'.repeat(32)))).toBe(false);
        // Só existe um "primeiro administrador".
        expect((await new Browser().call('/api/auth/setup', 'POST', { name: 'outro', password: 'qualquer' })).status).toBe(409);
    });

    it('guarda a senha só como hash', () => {
        const file = readFileSync(join(dataDir, 'accounts.json'), 'utf8');
        expect(file).not.toContain('senha-forte');
        expect(JSON.parse(file).users[0].hash).toMatch(/^[0-9a-f]{128}$/);
    });

    it('recusa pedidos sem o cabeçalho do app (outro site agindo pela pessoa)', async () => {
        const response = await fetch(`${base}/api/sync/profile`, { body: '{"updatedAt":99}', headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' }, method: 'PUT' });
        expect(response.status).toBe(403);
    });

    it('o administrador cria contas; cada uma tem os seus dados', async () => {
        expect((await ana.call('/api/users', 'POST', { name: 'Ana', password: '1234' })).status).toBe(401);
        expect((await admin.call('/api/users', 'POST', { admin: false, name: 'Ana', password: 'ana-1234' })).status).toBe(200);
        expect((await admin.call('/api/users', 'POST', { name: 'ana', password: 'outra' })).body.error).toBe('exists');

        expect((await ana.call('/api/auth/login', 'POST', { name: 'ana', password: 'errada' })).status).toBe(401);
        expect((await ana.call('/api/auth/login', 'POST', { name: 'ANA', password: 'ana-1234' })).status).toBe(200);
        expect((await ana.call('/api/users')).status).toBe(403); // não é administradora

        await ana.call('/api/sync/settings', 'PUT', { data: { themeId: 'nord' }, updatedAt: 5 });
        await ana.call('/api/sync/history', 'POST', { entries: [{ id: 'ana1', playedAt: 2, songId: 's' }] });
        expect((await admin.call('/api/sync/settings')).body.data).toBeNull();
        expect((await admin.call('/api/sync/history')).body.entries.map((e: { id: string }) => e.id)).toEqual(['old1']);
        expect((await ana.call('/api/sync/history')).body.entries.map((e: { id: string }) => e.id)).toEqual(['ana1']);
    });

    it('o mais novo ganha nos documentos e o histórico não repete', async () => {
        expect((await ana.call('/api/sync/settings', 'PUT', { data: { themeId: 'velho' }, updatedAt: 3 })).body.data.themeId).toBe('nord');
        expect((await ana.call('/api/sync/settings', 'PUT', { data: { themeId: 'dracula' }, updatedAt: 9 })).body.data.themeId).toBe('dracula');
        expect((await ana.call('/api/sync/history', 'POST', { entries: [{ id: 'ana1', playedAt: 2, songId: 's' }, { id: 'ana2', playedAt: 3, songId: 's' }] })).body.added).toBe(1);
        expect((await ana.call('/api/sync/senhas')).status).toBe(404);
    });

    it('a tela de entrada lista as contas (e esconde quando o administrador quer)', async () => {
        const anon = new Browser();
        expect((await anon.call('/api/auth/state')).body.users.map((u: { name: string }) => u.name)).toEqual(['tiqui', 'Ana']);
        await admin.call('/api/users/options', 'PATCH', { showUsers: false });
        expect((await anon.call('/api/auth/state')).body.users).toEqual([]);
    });

    it('trocar a senha derruba as outras sessões da conta', async () => {
        const otherDevice = new Browser();
        await otherDevice.call('/api/auth/login', 'POST', { name: 'Ana', password: 'ana-1234' });
        expect((await ana.call('/api/auth/password', 'POST', { current: 'errada', next: 'nova-1234' })).status).toBe(403);
        expect((await ana.call('/api/auth/password', 'POST', { current: 'ana-1234', next: 'nova-1234' })).status).toBe(200);
        expect((await ana.call('/api/auth/state')).body.user?.name).toBe('Ana');
        expect((await otherDevice.call('/api/auth/state')).body.user).toBeNull();
        expect((await new Browser().call('/api/auth/login', 'POST', { name: 'Ana', password: 'nova-1234' })).status).toBe(200);
    });

    it('sempre fica um administrador, ninguém remove a si mesmo, e remover guarda os dados', async () => {
        const users = (await admin.call('/api/users')).body.users as { id: string; name: string }[];
        const me = users.find((u) => u.name === 'tiqui')!;
        const anaId = users.find((u) => u.name === 'Ana')!.id;
        expect((await admin.call(`/api/users/${me.id}`, 'PATCH', { admin: false })).body.error).toBe('lastAdmin');
        expect((await admin.call(`/api/users/${me.id}`, 'DELETE')).body.error).toBe('self');
        expect((await admin.call(`/api/users/${anaId}`, 'DELETE')).status).toBe(200);
        expect((await ana.call('/api/auth/state')).body.user).toBeNull();
        expect(readdirSync(join(dataDir, 'deleted')).some((d) => d.startsWith(anaId))).toBe(true);
    });

    it('a pasta de músicas vira biblioteca, com tags, gênero, capa e letra', async () => {
        expect((await new Browser().call('/api/music')).status).toBe(401);
        const { body } = await admin.call('/api/music');
        expect(body.count).toBe(2);
        const griddle = body.songs.find((s: { title: string }) => s.title === 'Griddlë');
        expect(griddle).toMatchObject({ album: 'Lyfë', artists: ['Yeat', 'Don Toliver'], genres: ['Trap'], lyricsPath: 'server', track: 1, year: 2024 });
        expect(griddle.coverId).toBe(griddle.albumId);
        expect(griddle.durationMs).toBeGreaterThan(0);
        // Sem tags: título, faixa, álbum e artista pelo caminho "Artista/Álbum/03 - Título".
        expect(body.songs.find((s: { title: string }) => s.title === 'As Rosas Não Falam')).toMatchObject({ album: 'Verde que te quero rosa', albumArtist: 'Cartola', track: 3 });

        const whole = await fetch(`${base}/api/music/stream/${griddle.id}`, { headers: { Cookie: admin.cookie } });
        expect(whole.status).toBe(200);
        expect(whole.headers.get('content-type')).toBe('audio/mpeg');
        const size = Number(whole.headers.get('content-length'));
        expect((await whole.arrayBuffer()).byteLength).toBe(size);
        const part = await fetch(`${base}/api/music/stream/${griddle.id}`, { headers: { Cookie: admin.cookie, Range: 'bytes=10-19' } });
        expect(part.status).toBe(206);
        expect(part.headers.get('content-range')).toBe(`bytes 10-19/${size}`);
        expect((await part.arrayBuffer()).byteLength).toBe(10);

        const art = await fetch(`${base}/api/music/art/${griddle.coverId}`, { headers: { Cookie: admin.cookie } });
        expect(art.headers.get('content-type')).toBe('image/jpeg');
        expect((await admin.call(`/api/music/lyrics/${griddle.id}`)).body.text).toBe('[00:01.00]Primeira linha');
        expect((await admin.call('/api/music/stream/nao-existe')).status).toBe(404);
        expect((await admin.call('/api/music/art/..%2f..%2faccounts')).status).toBe(404);
    });

    it('favoritos e playlists de uma fonte guardada na conta também ficam no servidor', async () => {
        expect((await admin.call('/api/sync/userdata-abc123', 'PUT', { data: { favoriteSongs: ['x'] }, updatedAt: 3 })).body.data.favoriteSongs).toEqual(['x']);
        expect((await admin.call('/api/sync/userdata-../../x')).status).toBe(404);
    });

    it('sair encerra a sessão', async () => {
        await admin.call('/api/auth/logout', 'POST', {});
        expect((await admin.call('/api/auth/state')).body.user).toBeNull();
        expect((await admin.call('/api/sync/profile')).status).toBe(401);
    });

    it('limita as tentativas de senha errada', async () => {
        const attacker = new Browser();
        let last = 0;
        for (let i = 0; i < 11; i++) last = (await attacker.call('/api/auth/login', 'POST', { name: 'tiqui', password: `chute${i}` })).status;
        expect(last).toBe(429);
    });

    it('entrega o app com as regras de cache', async () => {
        const index = await fetch(`${base}/`);
        expect(index.headers.get('cache-control')).toBe('no-cache');
        expect(await (await fetch(`${base}/album/123`)).text()).toContain('<div id="root">');
        const js = await fetch(`${base}/assets/app-123.js`, { headers: { 'Accept-Encoding': 'gzip' } });
        expect(js.headers.get('cache-control')).toContain('immutable');
        expect(js.headers.get('content-encoding')).toBe('gzip');
        expect((await fetch(`${base}/assets/nao-existe.js`)).status).toBe(404);
        expect(await (await fetch(`${base}/..%2f..%2fserver.mjs`)).text()).not.toContain('createServer');
    });
});

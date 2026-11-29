// Teste do servidor da versão web (docker/server.mjs) com um Navidrome falso.
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const PASS = 'segredo';
const FAKE_PORT = 4599;
const PORT = 9199;
const base = `http://127.0.0.1:${PORT}`;
const salt = 'abc123';
const good = { 'X-Criol-Salt': salt, 'X-Criol-Server': `http://127.0.0.1:${FAKE_PORT}`, 'X-Criol-Token': md5(PASS + salt), 'X-Criol-User': 'tiqui' };

let fake: Server;
let app: ChildProcess;
let dataDir: string;
let pings = 0;

const call = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) =>
    fetch(base + path, { ...init, headers: { ...headers, ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
const put = (doc: string, updatedAt: number, data: unknown) =>
    call(`/api/sync/${doc}`, good, { body: JSON.stringify({ data, updatedAt }), method: 'PUT' }).then((r) => r.json());
const post = (entries: unknown[]) => call('/api/sync/history', good, { body: JSON.stringify({ entries }), method: 'POST' }).then((r) => r.json());
const entry = (id: string) => ({ id, listenedMs: 1, playedAt: 1000, songId: 's', title: 'T' });

beforeAll(async () => {
    fake = createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://x');
        if (url.pathname !== '/rest/ping.view') return void res.writeHead(404).end();
        pings += 1;
        const ok = url.searchParams.get('u') === 'tiqui' && url.searchParams.get('t') === md5(PASS + url.searchParams.get('s'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ 'subsonic-response': { status: ok ? 'ok' : 'failed' } }));
    }).listen(FAKE_PORT);

    const web = mkdtempSync(join(tmpdir(), 'criol-web-'));
    mkdirSync(join(web, 'assets'));
    writeFileSync(join(web, 'index.html'), '<!doctype html><div id="root"></div>');
    writeFileSync(join(web, 'assets', 'app-123.js'), `console.log(${JSON.stringify('x'.repeat(5000))});`);
    writeFileSync(join(web, 'favicon.svg'), '<svg/>');
    dataDir = mkdtempSync(join(tmpdir(), 'criol-data-'));

    app = spawn(process.execPath, [resolve(__dirname, 'server.mjs')], {
        env: {
            ...process.env,
            CRIOL_DATA_DIR: dataDir,
            CRIOL_SERVER_FALLBACK_URL: 'http://100.64.0.1:4533',
            CRIOL_SERVER_TYPE: 'navidrome',
            CRIOL_SERVER_URL: `http://127.0.0.1:${FAKE_PORT}/`,
            CRIOL_WEB_DIR: web,
            PORT: String(PORT),
        },
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise((r) => app.stdout!.once('data', r));
});

afterAll(() => {
    app?.kill();
    fake?.close();
});

describe('servidor da versão web', () => {
    it('avisa o app que a sincronização está ligada', async () => {
        const cfg = await (await call('/config.js')).text();
        expect(cfg).toContain('"sync": true');
        expect(cfg).toContain('"serverType": "subsonic"');
    });

    it('só entrega dados com o login certo, no servidor configurado', async () => {
        expect((await call('/api/sync/profile')).status).toBe(401);
        expect((await call('/api/sync/profile', { ...good, 'X-Criol-Token': md5(`errada${salt}`) })).status).toBe(401);
        expect((await call('/api/sync/profile', { ...good, 'X-Criol-Server': 'http://evil.example' })).status).toBe(401);
        expect(await (await call('/api/sync/profile', good)).json()).toEqual({ data: null, updatedAt: 0 });
        expect((await call('/api/sync/senhas', good)).status).toBe(404);
    });

    it('o documento mais novo ganha', async () => {
        expect((await put('profile', 5, { displayName: 'tiqui' })).updatedAt).toBe(5);
        expect((await put('profile', 3, { displayName: 'velho' })).data.displayName).toBe('tiqui');
        expect((await put('profile', 9, { displayName: 'novo' })).data.displayName).toBe('novo');
    });

    it('o histórico só acrescenta, sem repetir', async () => {
        expect((await post([entry('e1'), entry('e2'), entry('e2')])).added).toBe(2);
        expect((await post([entry('e1'), entry('e3')])).added).toBe(1);
        const history = await (await call('/api/sync/history', good)).json();
        expect(history.entries.map((e: { id: string }) => e.id)).toEqual(['e1', 'e2', 'e3']);
        expect(pings).toBeLessThanOrEqual(4); // login conferido uma vez e guardado
    });

    it('guarda cada conta numa pasta própria, sem senha', () => {
        const users = readdirSync(join(dataDir, 'users'));
        expect(users).toHaveLength(1);
        const account = readFileSync(join(dataDir, 'users', users[0], 'account.txt'), 'utf8');
        expect(account.trim()).toBe(`subsonic|http://127.0.0.1:${FAKE_PORT}|tiqui`);
        expect(readFileSync(join(dataDir, 'users', users[0], 'profile.json'), 'utf8')).not.toContain(PASS);
    });

    it('entrega o app com as regras de cache', async () => {
        const index = await call('/');
        expect(index.headers.get('cache-control')).toBe('no-cache');
        expect(await (await call('/album/123')).text()).toContain('<div id="root">');
        const js = await call('/assets/app-123.js', { 'Accept-Encoding': 'gzip' });
        expect(js.headers.get('cache-control')).toContain('immutable');
        expect(js.headers.get('content-encoding')).toBe('gzip');
        expect((await call('/assets/nao-existe.js')).status).toBe(404);
        expect((await call('/favicon.svg')).headers.get('cache-control')).toBe('no-cache');
        expect(await (await call('/..%2f..%2fserver.mjs')).text()).not.toContain('createServer');
    });
});

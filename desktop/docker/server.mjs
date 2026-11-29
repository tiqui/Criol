// Criol (versão web, Docker): entrega o app e guarda as contas dos usuários.
//
// Cada pessoa tem uma conta do Criol (nome e senha), como no Jellyfin: perfil, histórico,
// configurações, fila e servidores de música ficam guardados aqui, em CRIOL_DATA_DIR (um volume).
// Entrar por outro navegador, aparelho ou endereço traz tudo de volta. A primeira conta criada é
// a de administrador, que cria e gerencia as outras.
//
// Só Node, sem dependências.

import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { appendFile, cp, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';

const scryptAsync = promisify(scrypt);

const PORT = Number(process.env.PORT || 9180);
const WEB_DIR = resolve(process.env.CRIOL_WEB_DIR || '/app/web');
const DATA_DIR = resolve(process.env.CRIOL_DATA_DIR || '/data');

const env = (...names) => names.map((n) => process.env[n]?.trim()).find(Boolean) || '';

// ---------------------------------------------------------------------------
// Configuração (aceita também CRIFY_SERVER_* e SERVER_*)
// ---------------------------------------------------------------------------

const serverUrl = env('CRIOL_SERVER_URL', 'CRIFY_SERVER_URL', 'SERVER_URL');
const fallbackUrl = env('CRIOL_SERVER_FALLBACK_URL');
const rawType = env('CRIOL_SERVER_TYPE', 'CRIFY_SERVER_TYPE', 'SERVER_TYPE').toLowerCase();
const serverType = ['navidrome', 'subsonic'].includes(rawType) ? 'subsonic' : rawType === 'jellyfin' ? 'jellyfin' : '';
const serverName = env('CRIOL_SERVER_NAME', 'CRIFY_SERVER_NAME', 'SERVER_NAME');
const serverLock = env('CRIOL_SERVER_LOCK', 'CRIFY_SERVER_LOCK', 'SERVER_LOCK') === 'true';
const accountsEnabled = env('CRIOL_ACCOUNTS') !== 'false';

const configJs = `window.CRIOL_CONFIG = ${JSON.stringify(
    { accounts: accountsEnabled, serverFallbackUrl: fallbackUrl, serverLock, serverName, serverType, serverUrl },
    null,
    4,
)};\n`;

// ---------------------------------------------------------------------------
// Arquivos de dados
// ---------------------------------------------------------------------------

const ACCOUNTS_FILE = join(DATA_DIR, 'accounts.json');
const SESSIONS_FILE = join(DATA_DIR, 'sessions.json');
const LEGACY_DIR = join(DATA_DIR, 'users');

async function readJson(file, fallback) {
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    } catch {
        return fallback;
    }
}

async function writeAtomic(file, text) {
    await mkdir(join(file, '..'), { recursive: true });
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, text);
    await rename(tmp, file);
}

/** Uma operação de cada vez por chave (conta, lista de contas, sessões). */
const locks = new Map();
function withLock(key, task) {
    const run = (locks.get(key) || Promise.resolve()).then(task, task);
    locks.set(key, run.catch(() => undefined));
    return run;
}

// ---------------------------------------------------------------------------
// Contas
// ---------------------------------------------------------------------------

/** { users: [{ id, name, admin, salt, hash, createdAt }], options: { showUsers } } */
let accounts = null;

async function loadAccounts() {
    accounts ??= await readJson(ACCOUNTS_FILE, { options: { showUsers: true }, users: [] });
    accounts.options ??= { showUsers: true };
    return accounts;
}

const saveAccounts = () => writeAtomic(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2));

const nameKey = (name) => name.normalize('NFKC').trim().toLowerCase();
const cleanName = (name) => (typeof name === 'string' ? name.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 32) : '');

async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
    const hash = (await scryptAsync(password, salt, 64)).toString('hex');
    return { hash, salt };
}

async function checkPassword(user, password) {
    const { hash } = await hashPassword(password, user.salt);
    return timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}

const MIN_PASSWORD = 4;
const validPassword = (p) => typeof p === 'string' && p.length >= MIN_PASSWORD && p.length <= 256;

const accountDir = (id) => join(DATA_DIR, 'accounts', id);

/** Nome que aparece na tela de entrada e a foto do perfil (se tiver). */
async function publicUser(user) {
    const profile = await readJson(join(accountDir(user.id), 'profile.json'), { data: null });
    const avatar = typeof profile.data?.avatar === 'string' && profile.data.avatar.startsWith('data:image/') ? profile.data.avatar : null;
    return { admin: user.admin, avatar, id: user.id, name: user.name };
}

// ---------------------------------------------------------------------------
// Sessões (cookie HttpOnly; no arquivo fica só o hash do token)
// ---------------------------------------------------------------------------

const SESSION_DAYS = 180;
const COOKIE = 'criol_session';
let sessions = null;

async function loadSessions() {
    sessions ??= await readJson(SESSIONS_FILE, {});
    return sessions;
}

const saveSessions = () => writeAtomic(SESSIONS_FILE, JSON.stringify(sessions));
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');

function readCookie(req, name) {
    for (const part of (req.headers.cookie || '').split(';')) {
        const [key, ...rest] = part.trim().split('=');
        if (key === name) return decodeURIComponent(rest.join('='));
    }
    return null;
}

const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);

function setSessionCookie(req, res, token, maxAgeSeconds) {
    const parts = [`${COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
    if (isHttps(req)) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
}

async function createSession(req, res, userId) {
    const token = randomBytes(32).toString('base64url');
    await withLock('sessions', async () => {
        await loadSessions();
        const now = Date.now();
        for (const [key, s] of Object.entries(sessions)) if (s.expires < now) delete sessions[key];
        sessions[tokenHash(token)] = { created: now, expires: now + SESSION_DAYS * 86_400_000, userId };
        await saveSessions();
    });
    setSessionCookie(req, res, token, SESSION_DAYS * 86_400);
}

/** Conta da sessão do pedido, ou null. */
async function currentUser(req) {
    const token = readCookie(req, COOKIE);
    if (!token) return null;
    await loadSessions();
    const session = sessions[tokenHash(token)];
    if (!session || session.expires < Date.now()) return null;
    const { users } = await loadAccounts();
    return users.find((u) => u.id === session.userId) || null;
}

async function endSessions(predicate) {
    await withLock('sessions', async () => {
        await loadSessions();
        for (const [key, s] of Object.entries(sessions)) if (predicate(key, s)) delete sessions[key];
        await saveSessions();
    });
}

// ---------------------------------------------------------------------------
// Tentativas de login: no máximo 10 erradas em 10 minutos por endereço
// ---------------------------------------------------------------------------

const failures = new Map();
const FAIL_WINDOW = 10 * 60 * 1000;
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

function tooManyFailures(req) {
    const entry = failures.get(clientIp(req));
    return Boolean(entry && entry.count >= 10 && Date.now() - entry.since < FAIL_WINDOW);
}

function recordFailure(req) {
    const ip = clientIp(req);
    const entry = failures.get(ip);
    if (!entry || Date.now() - entry.since > FAIL_WINDOW) failures.set(ip, { count: 1, since: Date.now() });
    else entry.count += 1;
}

// ---------------------------------------------------------------------------
// Dados guardados pela versão 2.1.4 (por conta do Navidrome/Jellyfin, em /data/users)
// ---------------------------------------------------------------------------

async function legacyFolders() {
    const names = await readdir(LEGACY_DIR).catch(() => []);
    const out = [];
    for (const name of names) {
        if (!/^[0-9a-f]{32}$/.test(name)) continue;
        const account = (await readFile(join(LEGACY_DIR, name, 'account.txt'), 'utf8').catch(() => '')).trim();
        const [type, server, user] = account.split('|');
        if (!type) continue;
        const label = `${user || '?'} (${type === 'jellyfin' ? 'Jellyfin' : 'Navidrome/Subsonic'} ${server || ''})`.trim();
        out.push({ id: name, label });
    }
    return out;
}

/** Traz para a conta os dados guardados antes das contas existirem (sem apagar o que a conta já tem). */
async function claimLegacy(userId, legacyId) {
    if (typeof legacyId !== 'string' || !/^[0-9a-f]{32}$/.test(legacyId)) return;
    const from = join(LEGACY_DIR, legacyId);
    if (!(await stat(from).then((s) => s.isDirectory(), () => false))) return;
    const to = accountDir(userId);
    await mkdir(to, { recursive: true });
    for (const doc of DOCS) {
        const target = join(to, `${doc}.json`);
        const exists = await stat(target).then(() => true, () => false);
        if (!exists) await cp(join(from, `${doc}.json`), target).catch(() => undefined);
    }
    const legacyHistory = await readHistory(from);
    if (legacyHistory.length) await appendHistory(userId, legacyHistory);
    await rename(from, `${from}.claimed-${userId}`);
}

// ---------------------------------------------------------------------------
// Dados de cada conta (DATA_DIR/accounts/<id>/)
// ---------------------------------------------------------------------------

/** Documentos que valem por inteiro (o mais novo ganha). */
const DOCS = ['profile', 'queue', 'settings', 'sources'];
const historyIds = new Map();

async function readHistory(dir) {
    try {
        const text = await readFile(join(dir, 'history.jsonl'), 'utf8');
        return text.split('\n').filter(Boolean).flatMap((line) => {
            try {
                return [JSON.parse(line)];
            } catch {
                return [];
            }
        });
    } catch {
        return [];
    }
}

/** Acrescenta escutas que a conta ainda não tem (pelo id). Retorna quantas entraram. */
function appendHistory(userId, entries) {
    return withLock(`user:${userId}`, async () => {
        const dir = accountDir(userId);
        await mkdir(dir, { recursive: true });
        if (!historyIds.has(userId)) historyIds.set(userId, new Set((await readHistory(dir)).map((e) => e.id)));
        const ids = historyIds.get(userId);
        const fresh = entries.filter((e) => e && typeof e.id === 'string' && typeof e.playedAt === 'number' && !ids.has(e.id));
        const unique = [...new Map(fresh.map((e) => [e.id, e])).values()];
        if (unique.length) {
            await appendFile(join(dir, 'history.jsonl'), unique.map((e) => JSON.stringify(e)).join('\n') + '\n');
            unique.forEach((e) => ids.add(e.id));
        }
        return unique.length;
    });
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const MAX_BODY = 32 * 1024 * 1024;

async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) throw Object.assign(new Error('Grande demais'), { status: 413 });
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') ?? {};
    } catch {
        throw Object.assign(new Error('JSON inválido'), { status: 400 });
    }
}

function sendJson(res, status, body) {
    res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
}

const fail = (res, status, error) => sendJson(res, status, { error });

async function handleAuth(req, res, route, body) {
    const { options, users } = await loadAccounts();

    if (route === 'state' && req.method === 'GET') {
        const user = await currentUser(req);
        return sendJson(res, 200, {
            legacy: !users.length ? await legacyFolders() : [],
            setup: users.length === 0,
            showUsers: options.showUsers,
            user: user ? { admin: user.admin, id: user.id, name: user.name } : null,
            users: options.showUsers && !user ? await Promise.all(users.map(publicUser)) : [],
        });
    }

    if (route === 'setup' && req.method === 'POST') {
        const name = cleanName(body.name);
        if (!name) return fail(res, 400, 'name');
        if (!validPassword(body.password)) return fail(res, 400, 'password');
        const created = await withLock('accounts', async () => {
            await loadAccounts();
            if (accounts.users.length) return null;
            const user = { admin: true, createdAt: Date.now(), id: randomUUID(), name, ...(await hashPassword(body.password)) };
            accounts.users.push(user);
            await saveAccounts();
            return user;
        });
        if (!created) return fail(res, 409, 'exists');
        if (body.legacy) await claimLegacy(created.id, body.legacy);
        await createSession(req, res, created.id);
        return sendJson(res, 200, { user: { admin: true, id: created.id, name } });
    }

    if (route === 'login' && req.method === 'POST') {
        if (tooManyFailures(req)) return fail(res, 429, 'tooMany');
        const key = nameKey(cleanName(body.name));
        const user = users.find((u) => nameKey(u.name) === key);
        const ok = user && typeof body.password === 'string' && (await checkPassword(user, body.password));
        if (!ok) {
            recordFailure(req);
            return fail(res, 401, 'wrong');
        }
        await createSession(req, res, user.id);
        return sendJson(res, 200, { user: { admin: user.admin, id: user.id, name: user.name } });
    }

    if (route === 'logout' && req.method === 'POST') {
        const token = readCookie(req, COOKIE);
        if (token) await endSessions((key) => key === tokenHash(token));
        setSessionCookie(req, res, '', 0);
        return sendJson(res, 200, { ok: true });
    }

    if (route === 'password' && req.method === 'POST') {
        const user = await currentUser(req);
        if (!user) return fail(res, 401, 'session');
        if (!(await checkPassword(user, String(body.current ?? '')))) return fail(res, 403, 'wrong');
        if (!validPassword(body.next)) return fail(res, 400, 'password');
        await withLock('accounts', async () => {
            Object.assign(user, await hashPassword(body.next));
            await saveAccounts();
        });
        // As outras sessões desta conta saem; esta continua.
        const token = readCookie(req, COOKIE);
        await endSessions((key, s) => s.userId === user.id && key !== tokenHash(token));
        return sendJson(res, 200, { ok: true });
    }

    return fail(res, 404, 'notFound');
}

async function handleUsers(req, res, rest, body) {
    const me = await currentUser(req);
    if (!me) return fail(res, 401, 'session');
    if (!me.admin) return fail(res, 403, 'admin');
    await loadAccounts();

    if (!rest && req.method === 'GET') {
        return sendJson(res, 200, {
            legacy: await legacyFolders(),
            showUsers: accounts.options.showUsers,
            users: await Promise.all(accounts.users.map(async (u) => ({ ...(await publicUser(u)), createdAt: u.createdAt }))),
        });
    }

    if (!rest && req.method === 'POST') {
        const name = cleanName(body.name);
        if (!name) return fail(res, 400, 'name');
        if (!validPassword(body.password)) return fail(res, 400, 'password');
        const user = await withLock('accounts', async () => {
            if (accounts.users.some((u) => nameKey(u.name) === nameKey(name))) return null;
            const created = { admin: body.admin === true, createdAt: Date.now(), id: randomUUID(), name, ...(await hashPassword(body.password)) };
            accounts.users.push(created);
            await saveAccounts();
            return created;
        });
        if (!user) return fail(res, 409, 'exists');
        if (body.legacy) await claimLegacy(user.id, body.legacy);
        return sendJson(res, 200, await publicUser(user));
    }

    if (rest === 'options' && req.method === 'PATCH') {
        await withLock('accounts', async () => {
            if (typeof body.showUsers === 'boolean') accounts.options.showUsers = body.showUsers;
            await saveAccounts();
        });
        return sendJson(res, 200, accounts.options);
    }

    const target = accounts.users.find((u) => u.id === rest);
    if (!target) return fail(res, 404, 'notFound');
    const admins = accounts.users.filter((u) => u.admin);

    if (req.method === 'PATCH') {
        if (body.password !== undefined && !validPassword(body.password)) return fail(res, 400, 'password');
        // Sempre fica pelo menos um administrador.
        if (body.admin === false && target.admin && admins.length === 1) return fail(res, 409, 'lastAdmin');
        if (body.legacy) await claimLegacy(target.id, body.legacy);
        await withLock('accounts', async () => {
            if (typeof body.admin === 'boolean') target.admin = body.admin;
            if (body.password !== undefined) Object.assign(target, await hashPassword(body.password));
            await saveAccounts();
        });
        if (body.password !== undefined) await endSessions((_, s) => s.userId === target.id && target.id !== me.id);
        return sendJson(res, 200, await publicUser(target));
    }

    if (req.method === 'DELETE') {
        if (target.id === me.id) return fail(res, 409, 'self');
        await withLock('accounts', async () => {
            accounts.users = accounts.users.filter((u) => u.id !== target.id);
            await saveAccounts();
        });
        await endSessions((_, s) => s.userId === target.id);
        // Os dados não são apagados: vão para /data/deleted, caso tenha sido engano.
        const dir = accountDir(target.id);
        if (await stat(dir).then(() => true, () => false)) {
            await mkdir(join(DATA_DIR, 'deleted'), { recursive: true });
            await rename(dir, join(DATA_DIR, 'deleted', `${target.id}-${Date.now()}`));
        }
        historyIds.delete(target.id);
        return sendJson(res, 200, { ok: true });
    }

    return fail(res, 405, 'method');
}

async function handleSync(req, res, name, body) {
    const user = await currentUser(req);
    if (!user) return fail(res, 401, 'session');
    const dir = accountDir(user.id);

    if (name === 'history') {
        if (req.method === 'GET') return sendJson(res, 200, { entries: await withLock(`user:${user.id}`, () => readHistory(dir)) });
        if (req.method === 'POST') return sendJson(res, 200, { added: await appendHistory(user.id, Array.isArray(body.entries) ? body.entries : []) });
        return fail(res, 405, 'method');
    }
    if (!DOCS.includes(name)) return fail(res, 404, 'notFound');
    const file = join(dir, `${name}.json`);
    if (req.method === 'GET') return sendJson(res, 200, await readJson(file, { data: null, updatedAt: 0 }));
    if (req.method === 'PUT') {
        if (typeof body.updatedAt !== 'number') return fail(res, 400, 'doc');
        const stored = await withLock(`user:${user.id}`, async () => {
            const current = await readJson(file, { data: null, updatedAt: 0 });
            // O mais novo ganha; quem mandou recebe de volta o que ficou valendo.
            if (body.updatedAt <= current.updatedAt) return current;
            const doc = { data: body.data ?? null, updatedAt: body.updatedAt };
            await writeAtomic(file, JSON.stringify(doc));
            return doc;
        });
        return sendJson(res, 200, stored);
    }
    return fail(res, 405, 'method');
}

async function handleApi(req, res, path) {
    if (!accountsEnabled) return fail(res, 404, 'disabled');
    // Pedidos que mudam algo precisam deste cabeçalho: outro site não consegue mandá-lo sem
    // permissão (CORS), então um link ou formulário de fora não age em nome de quem está logado.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-criol'] !== '1') return fail(res, 403, 'csrf');
    const body = req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE' ? {} : await readBody(req);
    if (path.startsWith('/api/auth/')) return handleAuth(req, res, path.slice('/api/auth/'.length), body);
    if (path === '/api/users' || path.startsWith('/api/users/')) return handleUsers(req, res, path.slice('/api/users'.length).replace(/^\//, ''), body);
    if (path.startsWith('/api/sync/')) return handleSync(req, res, path.slice('/api/sync/'.length), body);
    return fail(res, 404, 'notFound');
}

// ---------------------------------------------------------------------------
// Arquivos do app (página e ícones sempre conferidos; assets com hash em cache longo)
// ---------------------------------------------------------------------------

const TYPES = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
    '.webmanifest': 'application/manifest+json',
    '.webp': 'image/webp',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};
const COMPRESSIBLE = new Set(['.css', '.html', '.js', '.json', '.svg', '.txt', '.webmanifest']);
const gzipCache = new Map();

async function serveFile(req, res, file, cacheControl) {
    const info = await stat(file);
    const ext = extname(file).toLowerCase();
    const headers = { 'Cache-Control': cacheControl, 'Content-Type': TYPES[ext] || 'application/octet-stream' };
    let body = await readFile(file);
    if (COMPRESSIBLE.has(ext) && body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
        const cached = gzipCache.get(file);
        if (cached?.mtime === info.mtimeMs) body = cached.body;
        else {
            body = gzipSync(body);
            gzipCache.set(file, { body, mtime: info.mtimeMs });
        }
        headers['Content-Encoding'] = 'gzip';
        headers.Vary = 'Accept-Encoding';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
}

async function handleStatic(req, res, path) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405).end();
        return;
    }
    if (path === '/config.js') {
        res.writeHead(200, { 'Cache-Control': 'no-cache', 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : configJs);
        return;
    }
    const file = resolve(WEB_DIR, `.${path}`);
    const inside = file === WEB_DIR || file.startsWith(WEB_DIR + sep);
    const isFile = inside && (await stat(file).then((s) => s.isFile(), () => false));
    if (!isFile) {
        if (path.startsWith('/assets/')) {
            res.writeHead(404).end();
            return;
        }
        return serveFile(req, res, join(WEB_DIR, 'index.html'), 'no-cache');
    }
    const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    return serveFile(req, res, file, cache);
}

const server = createServer(async (req, res) => {
    try {
        const path = decodeURIComponent(new URL(req.url || '/', 'http://criol').pathname);
        if (path.startsWith('/api/')) await handleApi(req, res, path);
        else await handleStatic(req, res, path);
    } catch (error) {
        if (!res.headersSent) fail(res, error?.status || 500, error?.status ? error.message : 'server');
        else res.end();
        if (!error?.status) console.error(error);
    }
});

server.listen(PORT, async () => {
    const { users } = await loadAccounts();
    console.log(`Criol na porta ${PORT}.`);
    if (!accountsEnabled) console.log('Contas desligadas (CRIOL_ACCOUNTS=false): os dados ficam só no navegador.');
    else console.log(`Contas em ${DATA_DIR}: ${users.length || 'nenhuma ainda (a primeira a entrar cria a de administrador)'}.`);
});

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));


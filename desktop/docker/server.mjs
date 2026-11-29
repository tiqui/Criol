// Criol (versão web, Docker): entrega o app e guarda os dados de cada usuário no servidor.
//
// Sem isso, perfil, histórico, configurações e fila ficam só no navegador: outro navegador,
// outro aparelho ou outro endereço (IP da rede, Tailscale...) começa do zero. Aqui eles ficam
// em CRIOL_DATA_DIR (um volume), separados por conta do servidor de música. Para ler ou gravar,
// o app manda o mesmo login que usa no Navidrome/Subsonic ou no Jellyfin, e este servidor
// confirma com o servidor de música antes. A senha nunca é guardada.
//
// Só Node, sem dependências.

import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const PORT = Number(process.env.PORT || 9180);
const WEB_DIR = resolve(process.env.CRIOL_WEB_DIR || '/app/web');
const DATA_DIR = resolve(process.env.CRIOL_DATA_DIR || '/data');

const env = (...names) => names.map((n) => process.env[n]?.trim()).find(Boolean) || '';
const canonical = (url) => url.trim().replace(/\/+$/, '').toLowerCase();

// ---------------------------------------------------------------------------
// Configuração (as mesmas variáveis de antes; aceita também CRIFY_SERVER_* e SERVER_*)
// ---------------------------------------------------------------------------

const serverUrl = env('CRIOL_SERVER_URL', 'CRIFY_SERVER_URL', 'SERVER_URL');
const fallbackUrl = env('CRIOL_SERVER_FALLBACK_URL');
const rawType = env('CRIOL_SERVER_TYPE', 'CRIFY_SERVER_TYPE', 'SERVER_TYPE').toLowerCase();
const serverType = ['navidrome', 'subsonic'].includes(rawType) ? 'subsonic' : rawType === 'jellyfin' ? 'jellyfin' : '';
const serverName = env('CRIOL_SERVER_NAME', 'CRIFY_SERVER_NAME', 'SERVER_NAME');
const serverLock = env('CRIOL_SERVER_LOCK', 'CRIFY_SERVER_LOCK', 'SERVER_LOCK') === 'true';

/**
 * Servidores de música cujas contas podem guardar dados aqui: o pré-configurado (com o
 * endereço alternativo) e os de CRIOL_SYNC_SERVERS (separados por vírgula). O Criol só
 * confere login nesses endereços, nunca num endereço qualquer mandado pelo navegador.
 */
const groups = [];
if (serverUrl) groups.push({ main: canonical(serverUrl), urls: [serverUrl, fallbackUrl].filter(Boolean).map(canonical) });
for (const url of env('CRIOL_SYNC_SERVERS').split(',').map((u) => u.trim()).filter(Boolean)) {
    if (!groups.some((g) => g.urls.includes(canonical(url)))) groups.push({ main: canonical(url), urls: [canonical(url)] });
}
const syncEnabled = env('CRIOL_SYNC') !== 'false' && groups.length > 0;

const configJs = `window.CRIOL_CONFIG = ${JSON.stringify(
    { serverFallbackUrl: fallbackUrl, serverLock, serverName, serverType, serverUrl, sync: syncEnabled },
    null,
    4,
)};\n`;

// ---------------------------------------------------------------------------
// Login: confere com o servidor de música e guarda o resultado por 10 minutos
// ---------------------------------------------------------------------------

const AUTH_CACHE_MS = 10 * 60 * 1000;
const authCache = new Map();

async function fetchJson(url, init = {}) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    return res.json().catch(() => null);
}

/** Conta dona do pedido ("subsonic|servidor|usuário"), ou null se o login não confere. */
async function identify(req) {
    const url = req.headers['x-criol-server'];
    if (typeof url !== 'string') return null;
    const group = groups.find((g) => g.urls.includes(canonical(url)));
    if (!group) return null;
    const user = req.headers['x-criol-user'];
    const token = req.headers['x-criol-token'];
    const salt = req.headers['x-criol-salt'];
    const jellyfin = req.headers['x-criol-jellyfin'];

    const cacheKey = createHash('sha256').update(JSON.stringify([group.main, user, token, salt, jellyfin])).digest('hex');
    const cached = authCache.get(cacheKey);
    if (cached && cached.until > Date.now()) return cached.identity;

    // Tenta primeiro o endereço que o navegador está usando; os outros do mesmo servidor só se
    // ele estiver fora do ar (se respondeu que o login não confere, a resposta é essa).
    const urls = [canonical(url), ...group.urls.filter((u) => u !== canonical(url))];
    let identity = null;
    for (const base of urls) {
        try {
            if (typeof user === 'string' && typeof token === 'string' && typeof salt === 'string') {
                const params = new URLSearchParams({ c: 'criol-sync', f: 'json', s: salt, t: token, u: user, v: '1.16.1' });
                const body = await fetchJson(`${base}/rest/ping.view?${params}`);
                if (body?.['subsonic-response']?.status === 'ok') identity = `subsonic|${group.main}|${user.toLowerCase()}`;
            } else if (typeof jellyfin === 'string') {
                const auth = `MediaBrowser Client="Criol", Device="Criol (sincronização)", DeviceId="criol-sync", Version="1", Token="${jellyfin}"`;
                const body = await fetchJson(`${base}/Users/Me`, { headers: { Authorization: auth } });
                if (body?.Id) identity = `jellyfin|${group.main}|${String(body.Id).toLowerCase()}`;
            }
            break;
        } catch {
            /* endereço fora do ar: tenta o próximo */
        }
    }
    if (identity) authCache.set(cacheKey, { identity, until: Date.now() + AUTH_CACHE_MS });
    return identity;
}

// ---------------------------------------------------------------------------
// Dados de cada conta (DATA_DIR/users/<hash>/)
// ---------------------------------------------------------------------------

/** Documentos que valem por inteiro (o mais novo ganha). */
const DOCS = new Set(['profile', 'queue', 'settings']);
const locks = new Map();
const historyIds = new Map();

/** Uma operação de cada vez por conta. */
function withLock(identity, task) {
    const run = (locks.get(identity) || Promise.resolve()).then(task, task);
    locks.set(identity, run.catch(() => undefined));
    return run;
}

async function userDir(identity) {
    const dir = join(DATA_DIR, 'users', createHash('sha256').update(identity).digest('hex').slice(0, 32));
    await mkdir(dir, { recursive: true });
    // Só para quem administra o servidor saber de quem é a pasta (nunca tem senha).
    await writeFile(join(dir, 'account.txt'), `${identity}\n`, { flag: 'wx' }).catch(() => undefined);
    return dir;
}

async function readDoc(dir, name) {
    try {
        return JSON.parse(await readFile(join(dir, `${name}.json`), 'utf8'));
    } catch {
        return { data: null, updatedAt: 0 };
    }
}

async function writeAtomic(file, text) {
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, text);
    await rename(tmp, file);
}

/** Histórico em JSON Lines: uma escuta por linha, só acrescenta. */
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

async function knownHistoryIds(identity, dir) {
    if (!historyIds.has(identity)) historyIds.set(identity, new Set((await readHistory(dir)).map((e) => e.id)));
    return historyIds.get(identity);
}

const MAX_BODY = 32 * 1024 * 1024;

async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) throw Object.assign(new Error('Grande demais'), { status: 413 });
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
}

function sendJson(res, status, body) {
    res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
}

async function handleSync(req, res, path) {
    if (!syncEnabled) return sendJson(res, 404, { error: 'Sincronização desligada' });
    const identity = await identify(req);
    if (!identity) return sendJson(res, 401, { error: 'Login não confere com o servidor de música' });
    const dir = await userDir(identity);
    const name = path.slice('/api/sync/'.length);

    if (name === 'history') {
        if (req.method === 'GET') return sendJson(res, 200, { entries: await withLock(identity, () => readHistory(dir)) });
        if (req.method === 'POST') {
            const body = await readBody(req);
            const incoming = Array.isArray(body?.entries) ? body.entries : [];
            const added = await withLock(identity, async () => {
                const ids = await knownHistoryIds(identity, dir);
                const fresh = incoming.filter((e) => e && typeof e.id === 'string' && typeof e.playedAt === 'number' && !ids.has(e.id));
                // Repetidas no próprio pedido entram uma vez.
                const unique = [...new Map(fresh.map((e) => [e.id, e])).values()];
                if (unique.length) {
                    await appendFile(join(dir, 'history.jsonl'), unique.map((e) => JSON.stringify(e)).join('\n') + '\n');
                    unique.forEach((e) => ids.add(e.id));
                }
                return unique.length;
            });
            return sendJson(res, 200, { added });
        }
        return sendJson(res, 405, { error: 'Método não aceito' });
    }

    if (DOCS.has(name)) {
        if (req.method === 'GET') return sendJson(res, 200, await withLock(identity, () => readDoc(dir, name)));
        if (req.method === 'PUT') {
            const body = await readBody(req);
            if (!body || typeof body.updatedAt !== 'number') return sendJson(res, 400, { error: 'Documento inválido' });
            const stored = await withLock(identity, async () => {
                const current = await readDoc(dir, name);
                // O mais novo ganha; o outro lado recebe de volta o que ficou valendo.
                if (body.updatedAt <= current.updatedAt) return current;
                const doc = { data: body.data ?? null, updatedAt: body.updatedAt };
                await writeAtomic(join(dir, `${name}.json`), JSON.stringify(doc));
                return doc;
            });
            return sendJson(res, 200, stored);
        }
        return sendJson(res, 405, { error: 'Método não aceito' });
    }
    return sendJson(res, 404, { error: 'Não encontrado' });
}

// ---------------------------------------------------------------------------
// Arquivos do app (as mesmas regras de cache do nginx de antes)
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
        // Rotas do app (ex.: /album/123) abrem a página principal.
        if (path.startsWith('/assets/')) {
            res.writeHead(404).end();
            return;
        }
        return serveFile(req, res, join(WEB_DIR, 'index.html'), 'no-cache');
    }
    // Arquivos com hash no nome ficam em cache; página, ícones e manifesto são sempre conferidos.
    const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    return serveFile(req, res, file, cache);
}

const server = createServer(async (req, res) => {
    try {
        const path = decodeURIComponent(new URL(req.url || '/', 'http://criol').pathname);
        if (path.startsWith('/api/sync/')) await handleSync(req, res, path);
        else await handleStatic(req, res, path);
    } catch (error) {
        if (!res.headersSent) sendJson(res, error?.status || 500, { error: 'Erro no servidor do Criol' });
        else res.end();
        if (!error?.status) console.error(error);
    }
});

server.listen(PORT, () => {
    console.log(`Criol na porta ${PORT}.`);
    console.log(syncEnabled ? `Dados dos usuários em ${DATA_DIR} (${groups.map((g) => g.main).join(', ')}).` : 'Sincronização desligada (configure CRIOL_SERVER_URL).');
});

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));

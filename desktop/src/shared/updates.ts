/**
 * Atualizações do app: versões novas vêm das releases do GitHub (o texto de cada uma é a seção
 * do CHANGELOG). Contas puras, usadas pela interface e testadas sem rede.
 */

export const RELEASES_API = 'https://api.github.com/repos/tiqui/Criol/releases?per_page=20';
export const RELEASES_PAGE = 'https://github.com/tiqui/Criol/releases';
/** Só baixa instaladores daqui. */
export const DOWNLOAD_PREFIX = 'https://github.com/tiqui/Criol/releases/download/';
export const DOCKER_IMAGE = 'ghcr.io/tiqui/criol:latest';

export interface ReleaseAsset {
    name: string;
    url: string;
    size: number;
}

export interface Release {
    version: string;
    name: string;
    notes: string;
    url: string;
    publishedAt: number;
    assets: ReleaseAsset[];
}

/** Como o app desktop foi instalado (para escolher o arquivo certo da release). */
export interface InstallInfo {
    platform: string;
    arch: string;
    /** Windows instalado pelo instalador (não o .zip). */
    installer: boolean;
}

const parts = (v: string) =>
    v
        .replace(/^v/i, '')
        .split(/[.-]/)
        .slice(0, 3)
        .map((n) => parseInt(n, 10) || 0);

/** >0 quando a é mais nova que b. */
export function compareVersions(a: string, b: string): number {
    const x = parts(a);
    const y = parts(b);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
}

const VERSION_TAG = /^v?\d+\.\d+\.\d+$/;

/** Releases da API do GitHub, só as versões do desktop publicadas (sem rascunho nem prévia). */
export function parseReleases(json: unknown): Release[] {
    if (!Array.isArray(json)) return [];
    const out: Release[] = [];
    for (const r of json as Record<string, unknown>[]) {
        const tag = typeof r?.tag_name === 'string' ? r.tag_name : '';
        if (!VERSION_TAG.test(tag) || r.draft || r.prerelease) continue;
        const assets = Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : [];
        out.push({
            assets: assets
                .filter((a) => typeof a?.name === 'string' && typeof a.browser_download_url === 'string')
                .map((a) => ({ name: a.name as string, size: Number(a.size) || 0, url: a.browser_download_url as string })),
            name: typeof r.name === 'string' && r.name ? r.name : tag,
            notes: typeof r.body === 'string' ? r.body : '',
            publishedAt: Date.parse(String(r.published_at || '')) || 0,
            url: typeof r.html_url === 'string' ? r.html_url : `${RELEASES_PAGE}/tag/${tag}`,
            version: tag.replace(/^v/i, ''),
        });
    }
    return out.sort((a, b) => compareVersions(b.version, a.version));
}

/** As versões mais novas que a atual, da mais nova para a mais antiga. */
export const newerReleases = (releases: Release[], current: string) => releases.filter((r) => compareVersions(r.version, current) > 0);

/**
 * Arquivo que atualiza este app sozinho, ou null quando o jeito é abrir a página da release
 * (Linux e Windows pelo .zip: lá a pessoa escolhe o pacote).
 */
export function pickAsset(release: Release, info: InstallInfo): null | ReleaseAsset {
    const arch = info.arch === 'arm64' ? 'arm64' : 'x64';
    const find = (name: string) => release.assets.find((a) => a.name === name && a.url.startsWith(DOWNLOAD_PREFIX)) || null;
    if (info.platform === 'win32' && info.installer) return find(`Criol-${release.version}-win-${arch}.exe`) || find(`Criol-${release.version}-win.exe`);
    if (info.platform === 'darwin') return find(`Criol-${release.version}-mac-${arch}.dmg`);
    return null;
}

export type NoteBlock = { type: 'heading'; text: string } | { type: 'item'; text: string } | { type: 'text'; text: string };

/** O markdown simples do CHANGELOG (títulos ###, itens "- " com quebras de linha, parágrafos). */
export function parseNotes(markdown: string): NoteBlock[] {
    const blocks: NoteBlock[] = [];
    let current: NoteBlock | null = null;
    const flush = () => {
        if (current && current.text.trim()) blocks.push({ ...current, text: current.text.trim() });
        current = null;
    };
    for (const raw of markdown.replace(/\r/g, '').split('\n')) {
        const line = raw.trimEnd();
        if (!line.trim()) {
            flush();
            continue;
        }
        const heading = /^#{1,6}\s+(.*)$/.exec(line.trim());
        if (heading) {
            flush();
            blocks.push({ text: heading[1].trim(), type: 'heading' });
            continue;
        }
        const item = /^\s*[-*]\s+(.*)$/.exec(line);
        if (item) {
            flush();
            current = { text: item[1], type: 'item' };
            continue;
        }
        if (current) (current as NoteBlock).text += ` ${line.trim()}`;
        else current = { text: line.trim(), type: 'text' };
    }
    flush();
    return blocks;
}

import { describe, expect, it } from 'vitest';

import { compareVersions, newerReleases, parseNotes, parseReleases, pickAsset } from './updates';

const asset = (name: string) => ({ browser_download_url: `https://github.com/tiqui/Criol/releases/download/v2.2.0/${name}`, name, size: 10 });

const api = [
    { assets: [asset('Criol-2.1.7-win-x64.exe')], body: 'antiga', html_url: 'https://github.com/tiqui/Criol/releases/tag/v2.1.7', name: 'Criol 2.1.7', tag_name: 'v2.1.7' },
    { assets: [], body: 'rascunho', draft: true, tag_name: 'v9.0.0' },
    { assets: [], body: 'android', tag_name: 'android-v1.1' },
    {
        assets: [asset('Criol-2.2.0-win-x64.exe'), asset('Criol-2.2.0-win-arm64.exe'), asset('Criol-2.2.0-mac-arm64.dmg'), asset('Criol-2.2.0-linux-x86_64.AppImage')],
        body: '### Adicionado\n\n- Banner no perfil,\n  com GIF.\n- Equalizador.\n',
        tag_name: 'v2.2.0',
    },
];

describe('atualizações', () => {
    it('compara versões', () => {
        expect(compareVersions('2.1.10', '2.1.9')).toBeGreaterThan(0);
        expect(compareVersions('v2.2.0', '2.2.0')).toBe(0);
        expect(compareVersions('2.1.7', '2.2.0')).toBeLessThan(0);
    });

    it('só as versões do desktop publicadas, da mais nova para a mais antiga', () => {
        const releases = parseReleases(api);
        expect(releases.map((r) => r.version)).toEqual(['2.2.0', '2.1.7']);
        expect(newerReleases(releases, '2.1.7').map((r) => r.version)).toEqual(['2.2.0']);
        expect(newerReleases(releases, '2.2.0')).toEqual([]);
    });

    it('escolhe o instalador certo, ou nenhum', () => {
        const [latest] = parseReleases(api);
        expect(pickAsset(latest, { arch: 'x64', installer: true, platform: 'win32' })?.name).toBe('Criol-2.2.0-win-x64.exe');
        expect(pickAsset(latest, { arch: 'arm64', installer: true, platform: 'win32' })?.name).toBe('Criol-2.2.0-win-arm64.exe');
        expect(pickAsset(latest, { arch: 'x64', installer: false, platform: 'win32' })).toBeNull();
        expect(pickAsset(latest, { arch: 'arm64', installer: false, platform: 'darwin' })?.name).toBe('Criol-2.2.0-mac-arm64.dmg');
        expect(pickAsset(latest, { arch: 'x64', installer: false, platform: 'linux' })).toBeNull();
    });

    it('lê as notas do CHANGELOG', () => {
        expect(parseNotes(parseReleases(api)[0].notes)).toEqual([
            { text: 'Adicionado', type: 'heading' },
            { text: 'Banner no perfil, com GIF.', type: 'item' },
            { text: 'Equalizador.', type: 'item' },
        ]);
    });
});

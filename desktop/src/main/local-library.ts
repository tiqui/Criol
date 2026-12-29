import { app, nativeImage } from 'electron';
import { createReadStream, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { createLocalLibrary, extOf, MEDIA_TYPES } from '../node/local-library';

/**
 * Pastas do computador no app desktop. A leitura em si é a mesma da versão web
 * (`src/node/local-library.ts`); aqui ficam só a pasta de dados do Electron e a capa reduzida.
 */

export { AUDIO_EXTENSIONS } from '../node/local-library';

/** Capa reduzida para no máximo 800 px e gravada em JPEG. */
async function saveArt(target: string, data: Uint8Array) {
    const image = nativeImage.createFromBuffer(Buffer.from(data));
    if (image.isEmpty()) return false;
    const { width, height } = image.getSize();
    const scaled = Math.max(width, height) > 800 ? image.resize(width >= height ? { width: 800 } : { height: 800 }) : image;
    await fs.writeFile(target, scaled.toJPEG(88));
    return true;
}

let library: null | ReturnType<typeof createLocalLibrary> = null;
const lib = () => (library ??= createLocalLibrary({ dataDir: join(app.getPath('userData'), 'library'), saveArt }));

export const artDir = (sourceId: string) => lib().artDir(sourceId);
export const loadLocalLibrary = (sourceId: string, roots: string | string[]) => lib().load(sourceId, roots);
export const scanLocalLibrary = (...args: Parameters<ReturnType<typeof createLocalLibrary>['scan']>) => lib().scan(...args);
export const removeLocalLibrary = (sourceId: string) => lib().remove(sourceId);
export const localSongPath = (sourceId: string, songId: string) => lib().songPath(sourceId, songId);
export const readEmbeddedLyrics = (sourceId: string, songId: string) => lib().embeddedLyrics(sourceId, songId);

/** Resposta HTTP de um arquivo, com suporte a Range (necessário para avançar na música). */
export async function fileResponse(path: string, range: null | string): Promise<Response> {
    let size: number;
    try {
        size = (await fs.stat(path)).size;
    } catch {
        return new Response('Not found', { status: 404 });
    }
    const type = MEDIA_TYPES[extOf(path)] || 'application/octet-stream';
    const match = range?.match(/bytes=(\d*)-(\d*)/);
    if (match) {
        const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
        const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
        if (start >= size) {
            return new Response(null, { headers: { 'Content-Range': `bytes */${size}` }, status: 416 });
        }
        const stream = Readable.toWeb(createReadStream(path, { end, start })) as ReadableStream;
        return new Response(stream, {
            headers: {
                'Accept-Ranges': 'bytes',
                'Content-Length': String(end - start + 1),
                'Access-Control-Allow-Origin': '*',
                'Content-Range': `bytes ${start}-${end}/${size}`,
                'Content-Type': type,
            },
            status: 206,
        });
    }
    const stream = Readable.toWeb(createReadStream(path)) as ReadableStream;
    return new Response(stream, {
        // Liberado para o Web Audio (equalizador e volume igual) ler o som.
        headers: { 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Content-Length': String(size), 'Content-Type': type },
        status: 200,
    });
}

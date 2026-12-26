/**
 * Imagens escolhidas pela pessoa (foto e banner do perfil, capa de playlist).
 *
 * Fotos comuns são recortadas no centro e reduzidas (JPEG). GIFs ficam como vieram, para não
 * perder a animação (redesenhar no canvas guardaria só o primeiro quadro), com um limite de
 * tamanho porque vão inteiros para o armazenamento e para a conta.
 */

export class ImageTooBigError extends Error {
    constructor(readonly maxBytes: number) {
        super('Imagem grande demais');
    }
}

export interface ImageOptions {
    width: number;
    height: number;
    /** Maior GIF aceito, em bytes. */
    maxGifBytes: number;
    quality?: number;
}

export const isGif = (file: Blob) => file.type === 'image/gif';

const readAsDataUrl = (file: Blob) =>
    new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error || new Error('Falha ao ler a imagem'));
        reader.readAsDataURL(file);
    });

/** Transforma o arquivo escolhido em data URL: GIF inteiro, o resto recortado no tamanho pedido. */
export async function imageFileToDataUrl(file: Blob, { height, maxGifBytes, quality = 0.88, width }: ImageOptions): Promise<string> {
    if (isGif(file)) {
        if (file.size > maxGifBytes) throw new ImageTooBigError(maxGifBytes);
        // Confere que é uma imagem de verdade antes de guardar.
        (await createImageBitmap(file)).close();
        return readAsDataUrl(file);
    }
    const bitmap = await createImageBitmap(file);
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    const sw = width / scale;
    const sh = height / scale;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, width, height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', quality);
}

export const MB = 1024 * 1024;

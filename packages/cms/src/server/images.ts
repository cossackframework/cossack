import type { ImageRect } from '../images';

export type ImageFormat = 'avif' | 'webp' | 'jpeg' | 'png';

export interface ImageTransformRequest {
    /** In source pixels. */
    readonly rect: ImageRect;
    readonly source: { readonly width: number; readonly height: number };
    readonly width: number;
    readonly height: number;
    readonly format: ImageFormat;
    readonly quality: number;
}

export interface ImageTransformer {
    transform(input: ReadableStream<Uint8Array>, request: ImageTransformRequest): Promise<Uint8Array>;
}

export const FORMAT_TYPES: { readonly [F in ImageFormat]: string } = Object.freeze({ avif: 'image/avif', webp: 'image/webp', jpeg: 'image/jpeg', png: 'image/png' });

export function negotiateFormat(accept: string | undefined, contentType: string): ImageFormat {
    const header = (accept ?? '').toLowerCase();
    if (header.includes('image/avif')) return 'avif';
    if (header.includes('image/webp')) return 'webp';
    return contentType === 'image/png' ? 'png' : 'jpeg';
}

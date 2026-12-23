export const MEDIA_TYPES = Object.freeze([
    'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml',
    'application/pdf', 'text/plain', 'video/mp4', 'video/webm', 'audio/mpeg',
]);

export const SVG_TYPE = 'image/svg+xml';

export const ARCHIVE_TYPES = Object.freeze(['application/zip', 'application/x-zip-compressed', 'application/gzip', 'application/x-gzip', 'application/x-tar', 'application/x-7z-compressed', 'application/x-rar-compressed', 'application/vnd.rar', 'application/x-bzip2']);

export type MediaKind = 'image' | 'video' | 'audio' | 'archive' | 'document';

export const AVATAR_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);

export function mediaKind(contentType: string): MediaKind {
    if (contentType.startsWith('image/')) return 'image';
    if (contentType.startsWith('video/')) return 'video';
    if (contentType.startsWith('audio/')) return 'audio';
    if (ARCHIVE_TYPES.includes(contentType)) return 'archive';
    return 'document';
}

export const MEDIA_FILTERS: { readonly [K in MediaKind]: readonly string[] } = Object.freeze({
    image: ['image/'], video: ['video/'], audio: ['audio/'], archive: ARCHIVE_TYPES, document: ['application/', 'text/'],
});

export const MEDIA_FILTER_EXCLUDES: { readonly [K in MediaKind]?: readonly string[] } = Object.freeze({ document: ARCHIVE_TYPES });

export function declaredType(contentType: string): string {
    const type = contentType.split(';')[0]!.trim().toLowerCase();
    return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(type) ? type : 'application/octet-stream';
}

export const EXTENSION_TYPES: { readonly [extension: string]: string } = Object.freeze({
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: SVG_TYPE, heic: 'image/heic',
    pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', rtf: 'application/rtf', json: 'application/json', xml: 'application/xml',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
    zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
    html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css',
});

export function fileExtension(name: string): string {
    const match = /\.([A-Za-z0-9]{1,16})$/.exec(name.trim());
    return match ? match[1]!.toLowerCase() : '';
}

export function fileType(name: string, declared: string): string {
    const extension = fileExtension(name);
    return Object.hasOwn(EXTENSION_TYPES, extension) ? EXTENSION_TYPES[extension]! : declaredType(declared);
}

/** Pattern-based, so it can miss script. The media route's CSP is the main protection. */
const BLOCKED = '(?:[\\w.-]+:)?(?:script|foreignObject|iframe|embed|object|set|animate|animateTransform|animateMotion|handler|listener)\\b';
const BLOCKED_ELEMENT = new RegExp(`<(${BLOCKED})[^>]*>[\\s\\S]*?</\\1\\s*>`, 'gi');
const BLOCKED_TAG = new RegExp(`</?${BLOCKED}[^>]*>`, 'gi');

export function sanitizeSvg(text: string): string | null {
    if (!/^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(text)) return null;
    let clean = text.replace(/<!DOCTYPE[^>]*(?:\[[\s\S]*?\])?[^>]*>/gi, '');
    clean = clean.replace(/<\?(?!xml\s)[\s\S]*?\?>/gi, '');
    // Removing one element can join the two halves of another.
    for (let before = ''; before !== clean;) {
        before = clean;
        clean = clean.replace(BLOCKED_ELEMENT, '').replace(BLOCKED_TAG, '');
    }
    clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    clean = clean.replace(/\s+((?:[\w.-]+:)?href|src|action|formaction|data)\s*=\s*("|')\s*(?:javascript|data|vbscript)\s*:[^"']*\2/gi, '');
    clean = clean.replace(/\s+((?:[\w.-]+:)?href)\s*=\s*("|')(?!#)[^"']*\2/gi, '');
    clean = clean.replace(/url\(\s*(?:"|')?\s*(?!#)[^)]*\)/gi, 'none');
    return clean;
}

export function mediaUrl(file: { readonly id: string; readonly name: string }): string {
    return `/media/${file.id}/${encodeURIComponent(file.name)}`;
}

export function formatBytes(size: number): string {
    if (size < 1024) return `${size} B`;
    const units = ['KB', 'MB', 'GB'];
    let value = size / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
    return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

const ascii = (bytes: Uint8Array, offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length));

export function matchesSignature(contentType: string, head: Uint8Array): boolean {
    switch (contentType) {
        case 'image/png': return head.length >= 8 && head[0] === 0x89 && ascii(head, 1, 3) === 'PNG' && head[4] === 0x0d && head[5] === 0x0a;
        case 'image/jpeg': return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
        case 'image/gif': return ['GIF87a', 'GIF89a'].includes(ascii(head, 0, 6));
        case 'image/webp': return ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP';
        case 'image/avif': return ascii(head, 4, 4) === 'ftyp' && ['avif', 'avis'].includes(ascii(head, 8, 4));
        case 'application/pdf': return ascii(head, 0, 5) === '%PDF-';
        case 'video/mp4': return ascii(head, 4, 4) === 'ftyp';
        case 'video/webm': return head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
        case 'audio/mpeg': return ascii(head, 0, 3) === 'ID3' || (head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0);
        case 'text/plain': return !head.includes(0);
        case 'image/svg+xml': return /^\s*(?:<\?xml[\s\S]{0,200}?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[\s\S]{0,500}?>\s*)?<svg[\s>]/i.test(new TextDecoder().decode(head.subarray(0, 2048)));
        default: return true;
    }
}

/** A blurred placeholder would show through transparent pixels, so such images get none. */
export function imageHasAlpha(contentType: string, bytes: Uint8Array): boolean {
    try {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (contentType === 'image/png') {
            if (bytes.length < 29 || ascii(bytes, 12, 4) !== 'IHDR') return false;
            const colorType = bytes[25]!;
            if (colorType === 4 || colorType === 6) return true;
            for (let offset = 8; offset + 8 <= bytes.length;) {
                const type = ascii(bytes, offset + 4, 4);
                if (type === 'tRNS') return true;
                if (type === 'IDAT' || type === 'IEND') return false;
                offset += 12 + view.getUint32(offset);
            }
            return false;
        }
        if (contentType === 'image/webp' && bytes.length >= 30) {
            const chunk = ascii(bytes, 12, 4);
            if (chunk === 'VP8X') return (bytes[20]! & 0x10) !== 0;
            if (chunk === 'VP8L') return ((view.getUint32(21, true) >>> 28) & 1) === 1;
        }
    } catch { }
    return false;
}

export function imageSize(contentType: string, bytes: Uint8Array): { width: number; height: number } | null {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const valid = (width: number, height: number) => width > 0 && height > 0 ? { width, height } : null;
    try {
        if (contentType === 'image/png' && bytes.length >= 24 && ascii(bytes, 12, 4) === 'IHDR') return valid(view.getUint32(16), view.getUint32(20));
        if (contentType === 'image/gif' && bytes.length >= 10) return valid(view.getUint16(6, true), view.getUint16(8, true));
        if (contentType === 'image/webp' && bytes.length >= 30) {
            const chunk = ascii(bytes, 12, 4);
            if (chunk === 'VP8 ') return valid(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
            if (chunk === 'VP8L') {
                const bits = view.getUint32(21, true);
                return valid((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
            }
            if (chunk === 'VP8X') return valid(1 + (bytes[24]! | bytes[25]! << 8 | bytes[26]! << 16), 1 + (bytes[27]! | bytes[28]! << 8 | bytes[29]! << 16));
            return null;
        }
        if (contentType === 'image/jpeg') {
            let offset = 2;
            while (offset + 9 < bytes.length) {
                if (bytes[offset] !== 0xff) return null;
                const marker = bytes[offset + 1]!;
                if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { offset += marker === 0xff ? 1 : 2; continue; }
                const length = view.getUint16(offset + 2);
                if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return valid(view.getUint16(offset + 7), view.getUint16(offset + 5));
                offset += 2 + length;
            }
        }
    } catch { }
    return null;
}

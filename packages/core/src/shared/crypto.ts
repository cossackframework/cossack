export function base64url(bytes: ArrayBuffer | Uint8Array): string {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = '';
    for (let i = 0; i < view.byteLength; i++) {
        binary += String.fromCharCode(view[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function constantTimeEqual(a: string, b: string): boolean {
    const encoder = new TextEncoder();
    const aBytes = encoder.encode(a);
    const bBytes = encoder.encode(b);

    let match = aBytes.byteLength === bBytes.byteLength ? 1 : 0;
    const len = Math.max(aBytes.byteLength, bBytes.byteLength);
    for (let i = 0; i < len; i++) {
        const av = i < aBytes.byteLength ? aBytes[i] : 0;
        const bv = i < bBytes.byteLength ? bBytes[i] : 0;
        match &= av === bv ? 1 : 0;
    }
    return match === 1;
}

export async function signText(message: string, secret: string): Promise<string> {
    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
    );
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
    return base64url(new Uint8Array(sig));
}

export async function signValue<T>(payload: T, secret: string): Promise<string> {
    const json = JSON.stringify(payload);
    const encoded = base64url(new TextEncoder().encode(json));
    const sig = await signText(encoded, secret);
    return `${encoded}.${sig}`;
}

export async function verifyValue<T>(token: string, secret: string): Promise<T | null> {
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return null;
    const encoded = token.slice(0, dot);
    const sig = token.slice(dot + 1);

    const expected = await signText(encoded, secret);
    if (!constantTimeEqual(sig, expected)) return null;

    try {
        const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
        const json = new TextDecoder('utf-8', { fatal: true }).decode(
            Uint8Array.from(binary, char => char.charCodeAt(0)),
        );
        return JSON.parse(json) as T;
    } catch {
        return null;
    }
}

export function generateToken(bytes = 32): string {
    const buf = new Uint8Array(bytes);
    crypto.getRandomValues(buf);
    return base64url(buf);
}

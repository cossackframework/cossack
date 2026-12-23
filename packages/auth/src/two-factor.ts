const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export interface TotpOptions {
    /** Seconds. Default: 30. */
    readonly period?: number;
    readonly digits?: number;
}

export function base32Encode(bytes: Uint8Array): string {
    let bits = 0;
    let value = 0;
    let output = '';
    for (const byte of bytes) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            output += ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
    return output;
}

export function base32Decode(text: string): Uint8Array<ArrayBuffer> {
    const clean = text.toUpperCase().replace(/[\s=-]/g, '');
    const bytes: number[] = [];
    let bits = 0;
    let value = 0;
    for (const character of clean) {
        const index = ALPHABET.indexOf(character);
        if (index < 0) throw new TypeError('Invalid base32 text.');
        value = (value << 5) | index;
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return new Uint8Array(bytes);
}

export function generateTotpSecret(bytes = 20): string {
    return base32Encode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function totpUri(input: { secret: string; issuer: string; account: string } & TotpOptions): string {
    const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.account)}`;
    const params = new URLSearchParams({ secret: input.secret, issuer: input.issuer, algorithm: 'SHA1', digits: String(input.digits ?? 6), period: String(input.period ?? 30) });
    return `otpauth://totp/${label}?${params}`;
}

export function totpStep(now: number, period = 30): number {
    return Math.floor(now / 1000 / period);
}

export async function totpCode(secret: string, step: number, digits = 6): Promise<string> {
    const counter = new Uint8Array(8);
    let remaining = step;
    for (let index = 7; index >= 0; index--) {
        counter[index] = remaining & 255;
        remaining = Math.floor(remaining / 256);
    }
    const key = await crypto.subtle.importKey('raw', base32Decode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
    const offset = mac[mac.length - 1]! & 15;
    const binary = ((mac[offset]! & 127) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
    return String(binary % 10 ** digits).padStart(digits, '0');
}

/** Returns the matching time step. Store it and pass it as `afterStep`, so a code works once. */
export async function verifyTotp(secret: string, code: string, options: TotpOptions & { now?: number; window?: number; afterStep?: number | null } = {}): Promise<number | null> {
    const digits = options.digits ?? 6;
    const clean = String(code ?? '').replace(/\s/g, '');
    if (!new RegExp(`^\\d{${digits}}$`).test(clean)) return null;
    const current = totpStep(options.now ?? Date.now(), options.period ?? 30);
    const window = options.window ?? 1;
    let found: number | null = null;
    for (let step = current - window; step <= current + window; step++) {
        const expected = await totpCode(secret, step, digits);
        if (equal(expected, clean) && (options.afterStep === undefined || options.afterStep === null || step > options.afterStep) && found === null) found = step;
    }
    return found;
}

/** Codes such as `k7f2m-q9x4p`. Store only their hashes. */
export function generateRecoveryCodes(count = 10): string[] {
    const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
    return Array.from({ length: count }, () => {
        const bytes = crypto.getRandomValues(new Uint8Array(10));
        const text = [...bytes].map(byte => letters[byte % letters.length]).join('');
        return `${text.slice(0, 5)}-${text.slice(5)}`;
    });
}

export function normalizeRecoveryCode(code: string): string {
    return String(code ?? '').toLowerCase().replace(/[\s-]/g, '');
}

export async function hashRecoveryCode(code: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`recovery:${normalizeRecoveryCode(code)}`));
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function equal(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let difference = 0;
    for (let index = 0; index < a.length; index++) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
    return difference === 0;
}

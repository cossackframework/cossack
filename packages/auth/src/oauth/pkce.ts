import { base64url } from './state';

export interface PkcePair {
    codeChallenge: string;
    codeVerifier: string;
}

export async function createPkcePair(): Promise<PkcePair> {
    const verifierBytes = new Uint8Array(32);
    crypto.getRandomValues(verifierBytes);
    const codeVerifier = base64url(verifierBytes);

    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
    const codeChallenge = base64url(new Uint8Array(digest));

    return { codeChallenge, codeVerifier };
}

import type {
    AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON,
} from '@simplewebauthn/server';

// This library is large, and most requests do not need it.
const webauthn = () => import('@simplewebauthn/server');

export type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON };

export interface PasskeyConfig {
    readonly rpName: string;
    /** The site's host name, such as `example.com`. Passkeys also work on its subdomains. */
    readonly rpID: string;
    readonly origin: string | readonly string[];
}

export interface StoredPasskey {
    readonly id: string;
    readonly publicKey: string;
    readonly counter: number;
    readonly transports?: readonly string[];
}

export interface RegisteredPasskey extends StoredPasskey {
    readonly deviceType: 'singleDevice' | 'multiDevice';
    readonly backedUp: boolean;
}

export async function passkeyRegistrationOptions(config: PasskeyConfig, user: { id: string; name: string; displayName?: string }, existing: readonly StoredPasskey[] = []): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const { generateRegistrationOptions } = await webauthn();
    return generateRegistrationOptions({
        rpName: config.rpName, rpID: config.rpID, userName: user.name, userDisplayName: user.displayName ?? user.name,
        userID: new TextEncoder().encode(user.id), attestationType: 'none',
        excludeCredentials: existing.map(passkey => ({ id: passkey.id, ...(passkey.transports ? { transports: [...passkey.transports] } : {}) })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
}

export async function verifyPasskeyRegistration(config: PasskeyConfig, response: RegistrationResponseJSON, expectedChallenge: string): Promise<RegisteredPasskey | null> {
    const { verifyRegistrationResponse } = await webauthn();
    try {
        const result = await verifyRegistrationResponse({
            response, expectedChallenge, expectedOrigin: [...[config.origin].flat()], expectedRPID: config.rpID, requireUserVerification: true,
        });
        if (!result.verified) return null;
        const { credential, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
        return {
            id: credential.id, publicKey: base64Url(credential.publicKey), counter: credential.counter,
            ...(credential.transports ? { transports: [...credential.transports] } : {}), deviceType: credentialDeviceType, backedUp: credentialBackedUp,
        };
    } catch {
        return null;
    }
}

export async function passkeyAuthenticationOptions(config: PasskeyConfig, allow: readonly StoredPasskey[] = []): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const { generateAuthenticationOptions } = await webauthn();
    return generateAuthenticationOptions({
        rpID: config.rpID, userVerification: 'required',
        ...(allow.length ? { allowCredentials: allow.map(passkey => ({ id: passkey.id, ...(passkey.transports ? { transports: [...passkey.transports] } : {}) })) } : {}),
    });
}

/** Returns the new signature counter to store, or null when the answer is not valid. */
export async function verifyPasskeyAuthentication(config: PasskeyConfig, response: AuthenticationResponseJSON, expectedChallenge: string, passkey: StoredPasskey): Promise<{ counter: number } | null> {
    if (response?.id !== passkey.id) return null;
    const { verifyAuthenticationResponse } = await webauthn();
    try {
        const result = await verifyAuthenticationResponse({
            response, expectedChallenge, expectedOrigin: [...[config.origin].flat()], expectedRPID: config.rpID, requireUserVerification: true,
            credential: { id: passkey.id, publicKey: fromBase64Url(passkey.publicKey), counter: passkey.counter, ...(passkey.transports ? { transports: [...passkey.transports] } : {}) },
        });
        return result.verified ? { counter: result.authenticationInfo.newCounter } : null;
    } catch {
        return null;
    }
}

export function passkeyUserId(response: AuthenticationResponseJSON): string | null {
    const handle = response?.response?.userHandle;
    if (typeof handle !== 'string' || !handle) return null;
    try { return new TextDecoder().decode(fromBase64Url(handle)); } catch { return null; }
}

function base64Url(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
    const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(text.length / 4) * 4, '='));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
}

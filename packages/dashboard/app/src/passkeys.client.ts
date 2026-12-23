/** The CMS replaces this module. */
export const passkeysSupported = false;

export async function createPasskey(_options: unknown): Promise<unknown> {
    throw new Error('Passkeys are not available on this site.');
}

export async function usePasskey(_options: unknown): Promise<unknown> {
    throw new Error('Passkeys are not available on this site.');
}

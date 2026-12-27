export const FORM_FILE_MAX_MB = 10;
export const FORM_FILE_LIMIT = 10;

export function acceptList(value: unknown): string[] {
    return typeof value === 'string' ? value.split(',').map(token => token.trim().toLowerCase()).filter(Boolean) : [];
}

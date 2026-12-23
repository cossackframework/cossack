/** Without `allowedOrigins`, only the same origin is allowed. A missing `Origin` is always refused. */
export function isOriginAllowed(
    originHeader: string | null | undefined,
    requestUrl: string,
    allowedOrigins?: readonly string[],
): boolean {
    let allowed: string[];
    if (allowedOrigins && allowedOrigins.length > 0) {
        allowed = Array.from(allowedOrigins);
    } else {
        let origin: string;
        try {
            origin = new URL(requestUrl).origin;
        } catch {
            return false;
        }
        allowed = [origin];
    }

    if (!originHeader) return false;
    return allowed.includes(originHeader);
}

export const STATIC_ASSET_DIRECTORY = 'assets';

/** Cloudflare serves `/assets/` directly. Every other request runs the Worker first. */
export const ASSETS_RUN_WORKER_FIRST: readonly string[] = Object.freeze(['/*', `!/${STATIC_ASSET_DIRECTORY}/*`]);

const PATH_EXCLUSION = /^!\/(?!\*)[^\s*]+(?:\/\*)?$/;

/** The framework's pattern, with or without paths that also skip the Worker, such as `!/docs/*`. */
export function isFrameworkAssetPattern(value: unknown): boolean {
    return Array.isArray(value) && ASSETS_RUN_WORKER_FIRST.every((rule, index) => rule === value[index]) &&
        value.slice(ASSETS_RUN_WORKER_FIRST.length).every(rule => typeof rule === 'string' && PATH_EXCLUSION.test(rule));
}

/** A value that names each path that Cloudflare serves without the route guards. */
export function isPolicyPreservingRunWorkerFirst(value: unknown): boolean {
    return value === true || isFrameworkAssetPattern(value);
}

export function isStaticAssetFile(fileName: string): boolean {
    return fileName.replaceAll('\\', '/').replace(/^\/+/, '').startsWith(`${STATIC_ASSET_DIRECTORY}/`);
}

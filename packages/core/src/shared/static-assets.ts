export const STATIC_ASSET_DIRECTORY = 'assets';

/** Cloudflare serves `/assets/` directly. Every other request runs the Worker first. */
export const ASSETS_RUN_WORKER_FIRST: readonly string[] = Object.freeze(['/*', `!/${STATIC_ASSET_DIRECTORY}/*`]);

export function isFrameworkAssetPattern(value: unknown): boolean {
    return Array.isArray(value) && value.length === ASSETS_RUN_WORKER_FIRST.length &&
        value.every((rule, index) => rule === ASSETS_RUN_WORKER_FIRST[index]);
}

/** Other values let Cloudflare serve `public/` files without the route guards. */
export function isPolicyPreservingRunWorkerFirst(value: unknown): boolean {
    return value === true || isFrameworkAssetPattern(value);
}

export function isStaticAssetFile(fileName: string): boolean {
    return fileName.replaceAll('\\', '/').replace(/^\/+/, '').startsWith(`${STATIC_ASSET_DIRECTORY}/`);
}

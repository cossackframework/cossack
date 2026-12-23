export const SSR_MANIFEST_ASSET_PATH = '/cossack-manifest.json';

export function isBuildMetadataPath(pathname: string): boolean {
  return pathname === SSR_MANIFEST_ASSET_PATH || pathname === '/cossack-routes.json' || pathname === '/cossack-ssg-report.json' || pathname === '/.vite' || pathname.startsWith('/.vite/');
}

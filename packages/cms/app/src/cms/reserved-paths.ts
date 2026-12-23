export function reservedRouteSegments(files: readonly string[]): string[] {
    const segments = new Set<string>();
    for (const file of files) {
        const [first, ...rest] = file.replace(/^\/src\/pages\//, '').split('/').filter(part => !/^\([^)]+\)$/.test(part));
        if (!first) continue;
        const segment = rest.length ? first : first.replace(/\.(?:ts|mdx?)$/, '');
        if (segment.startsWith('[') || ['index', '404', 'error', 'layout', 'loading'].includes(segment)) continue;
        segments.add(segment);
    }
    return [...segments].sort();
}

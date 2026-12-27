import { expect, it } from 'vitest';
import { computeRouteIds } from '../src/route-ids';

const pages = ['/src/pages/index.ts', '/src/pages/m/index.ts', '/src/pages/z/index.ts'];

it('keeps the ID of a page when another page is added', () => {
    const before = computeRouteIds(pages, []).routePathToIdMap;
    const after = computeRouteIds([...pages, '/src/pages/lm/index.ts', '/src/pages/a.ts'], ['/src/pages/layout.ts']).routePathToIdMap;
    for (const path of pages) expect(after.get(path)).toBe(before.get(path));
    expect(new Set(after.values()).size).toBe(6);
});

it('gives different IDs to many pages', () => {
    const many = Array.from({ length: 20_000 }, (_, index) => `/src/pages/section-${index % 97}/item-${index}/index.ts`);
    expect(new Set(computeRouteIds(many, []).routePathToIdMap.values()).size).toBe(many.length);
});

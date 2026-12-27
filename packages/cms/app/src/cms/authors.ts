import { getRequestContext } from '@cossackframework/core';
import type { AuthorProfile, CmsHost } from '@cossackframework/cms/server';

const loaded = new WeakMap<object, Map<CmsHost, Map<string, Promise<AuthorProfile | undefined>>>>();

/** The authors of a page. The page and its metadata read them once. */
export async function authorsOf(cms: CmsHost, ids: readonly string[]): Promise<Map<string, AuthorProfile>> {
    const request = getRequestContext();
    if (!request) return cms.users.profiles(ids);
    const hosts = loaded.get(request) ?? new Map<CmsHost, Map<string, Promise<AuthorProfile | undefined>>>();
    loaded.set(request, hosts);
    const known = hosts.get(cms) ?? new Map<string, Promise<AuthorProfile | undefined>>();
    hosts.set(cms, known);
    const wanted = [...new Set(ids)];
    const missing = wanted.filter(id => !known.has(id));
    if (missing.length) {
        const read = cms.users.profiles(missing);
        for (const id of missing) known.set(id, read.then(found => found.get(id)));
    }
    const profiles = await Promise.all(wanted.map(id => known.get(id)!));
    return new Map(profiles.filter(profile => profile !== undefined).map(profile => [profile.id, profile]));
}

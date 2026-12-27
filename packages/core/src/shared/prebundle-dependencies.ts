/** A dependency that Vite finds late reloads the page or loads a second copy of ProseMirror. */
export const CLIENT_DEPENDENCY = /^(?:@cossackframework\/solar-icons\/.+|hono\/[^/]+|@tiptap\/[^/]+(?:\/[^/]+)?|prosemirror-collab|@simplewebauthn\/browser|@cossackframework\/(?:ui(?:\/blocks)?|auth|cms(?:\/internal)?|framework\/plugins|core\/transport-routes))$/;

/** The framework's own packages must keep one copy, so they are not here. */
export const SERVER_DEPENDENCY = /^(?:@cossackframework\/solar-icons\/.+|@tiptap\/[^/]+(?:\/[^/]+)?|prosemirror-collab)$/;

export function runtimeImports(source: string): string[] {
  const found: string[] = [];
  for (const [, typeOnly, specifier] of source.matchAll(/(?:^|\n)\s*(?:import|export)(\s+type\b)?[^;'"]*?\bfrom\s*'([^']+)'/g)) if (!typeOnly) found.push(specifier!);
  for (const [, specifier] of source.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g)) found.push(specifier!);
  return found;
}

export function prebundleDependencies(sources: Iterable<string>): { client: string[]; server: string[] } {
  const found = new Set<string>();
  for (const source of sources) for (const specifier of runtimeImports(source)) if (CLIENT_DEPENDENCY.test(specifier)) found.add(specifier);
  const client = [...found].sort();
  return { client, server: client.filter(name => SERVER_DEPENDENCY.test(name)) };
}

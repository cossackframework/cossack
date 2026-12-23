import { Cossack } from '@cossackframework/core';
import type { CossackElement } from '@cossackframework/renderer';

/** Runs `onNavigateComplete` on the components below `roots`, parents first. A child mounts only after its parent rendered. */
export async function notifyComponents(roots: readonly CossackElement[], pathname: string, isCurrent: () => boolean): Promise<void> {
  const seen = new Set<CossackElement>(roots);
  let level = [...roots];
  while (level.length) {
    await Promise.allSettled(level.map(element => element.updateComplete));
    if (!isCurrent()) return;
    const next: CossackElement[] = [];
    for (const child of level.flatMap(element => [...element._liveChildIds.values()])) {
      if (seen.has(child)) continue;
      seen.add(child);
      next.push(child);
      if (!(child instanceof Cossack)) continue;
      try { child._frameworkNavigateComplete(pathname); }
      catch (error) { console.error(`[Cossack] Error in onNavigateComplete() of ${child.constructor.name}:`, error); }
    }
    level = next;
  }
}

import type { Context } from 'hono';
import { matchedRoutes as honoMatchedRoutes, routePath as honoRoutePath } from 'hono/route';

// `hono/route` throws for a context from another copy of Hono.
export function matchedRoutes(c: Context): ReturnType<typeof honoMatchedRoutes> {
  try { return honoMatchedRoutes(c); } catch { return []; }
}

export function routePath(c: Context): string {
  try { return honoRoutePath(c); } catch { return ''; }
}

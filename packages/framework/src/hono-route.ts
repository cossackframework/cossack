import type { Context } from 'hono';
import { matchedRoutes as honoMatchedRoutes, routePath as honoRoutePath } from 'hono/route';

type Request = { matchedRoutes?: ReturnType<typeof honoMatchedRoutes>; routePath?: string };

// `hono/route` throws for a context from another copy of Hono. Hono 5 removed the properties.
export function matchedRoutes(c: Context): ReturnType<typeof honoMatchedRoutes> {
  try { return (c.req as Request).matchedRoutes ?? honoMatchedRoutes(c); } catch { return []; }
}

export function routePath(c: Context): string {
  try { return (c.req as Request).routePath ?? honoRoutePath(c); } catch { return ''; }
}

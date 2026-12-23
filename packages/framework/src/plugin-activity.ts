import type { Context, MiddlewareHandler } from 'hono';

export const PLUGIN_MIDDLEWARE_OWNER = 'cossackPlugin';

type PluginActivity = (plugin: string, c: Context) => boolean | Promise<boolean>;
let activity: PluginActivity | undefined;

/** Realtime checks in a Durable Object run outside the router, so they read the function from here. */
export function setPluginActivity(predicate: PluginActivity | undefined): void {
  activity = predicate;
}

export function gatePluginMiddlewares(list: readonly MiddlewareHandler[], predicate: () => PluginActivity | undefined = () => activity): MiddlewareHandler[] {
  return list.map(middleware => {
    const plugin = (middleware as unknown as Record<string, unknown>)[PLUGIN_MIDDLEWARE_OWNER];
    if (typeof plugin !== 'string') return middleware;
    return async (c, next) => {
      const isActive = predicate();
      if (isActive && !await isActive(plugin, c)) return next();
      return middleware(c, next);
    };
  });
}

export function pluginActivityGate(plugin: string, predicate: () => PluginActivity | undefined = () => activity): MiddlewareHandler {
  return async (c, next) => {
    const isActive = predicate();
    if (isActive && !await isActive(plugin, c)) return c.notFound();
    return next();
  };
}

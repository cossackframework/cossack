import { config, env, binding } from './config.js';

let installed = false;

export function installConfigGlobals(): void {
    if (installed) return;
    installed = true;
    const g = globalThis as any;
    g.config = config;
    g.env = env;
    g.binding = binding;
}

installConfigGlobals();

// Makes config(), env() and binding() available without an import.
declare global {
    const config: typeof import('./config.js').config;
    const env: typeof import('./config.js').env;
    const binding: typeof import('./config.js').binding;
}

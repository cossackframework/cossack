import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setClientAddress } from '@cossackframework/core';
import { STATIC_ASSET_DIRECTORY } from '@cossackframework/core/static-assets';
import { createStaticAssets, serveStatic } from './static-serve';
import { compress } from './compress';
import { createNodeEmailSender } from './email';
import { installNodeShutdown } from './shutdown';
import type { createNodeAdapter } from './adapter';

type Variables = Record<string, string | undefined>;
type Bindings = Record<string, unknown>;

/** `import.meta.url` has no symbolic links, but `process.argv` can. */
export function isEntry(entry: string, script: string): boolean {
    try { return entry === pathToFileURL(realpathSync(script)).href; }
    catch { return false; }
}

export interface NodeApplicationOptions {
    runtime: ReturnType<typeof createNodeAdapter>;
    fetch(request: Request, env: never): Response | Promise<Response>;
    /** Pass `import.meta.url` of the entry module. */
    entry: string;
    /** Pass `import.meta.env?.DEV` of the entry module. */
    dev?: boolean;
    /** Compress text answers with Brotli or gzip. Default: `true`. Set `false` when a proxy does this. */
    compress?: boolean;
    /** More bindings. They replace the defaults with the same name. */
    bindings?(variables: Variables): Bindings | Promise<Bindings>;
    /** Runs when the production server starts. */
    started?(env: Bindings): void;
}

export interface NodeApplication {
    app: Hono;
    createEnv(variables?: Variables): Promise<Bindings>;
    env: Bindings;
}

/** The Node server of an application. It starts when Node runs the entry module. */
export async function nodeApplication(options: NodeApplicationOptions): Promise<NodeApplication> {
    const app = new Hono();
    if (!options.dev && options.compress !== false) app.use('*', compress);
    app.use(`/${STATIC_ASSET_DIRECTORY}/*`, serveStatic({
        root: fileURLToPath(new URL(`../client/${STATIC_ASSET_DIRECTORY}`, options.entry)),
        prefix: `/${STATIC_ASSET_DIRECTORY}`,
        index: false,
        cacheControl: (_filePath, urlPath) => /\.[a-zA-Z0-9_-]{8,}\.[^/]+$/.test(urlPath)
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=0, must-revalidate',
    }));
    app.all('*', c => options.fetch(c.req.raw, c.env as never));

    const createEnv = async (variables: Variables = process.env): Promise<Bindings> => {
        const bindings: Bindings = {
            ...variables,
            ASSETS: createStaticAssets({ root: fileURLToPath(new URL('../client', options.entry)), index: false, cacheControl: 'public, max-age=0, must-revalidate' }),
        };
        if (variables.SMTP_HOST) {
            const { SMTP_USER: user, SMTP_PASS: pass } = variables;
            if (!user || !pass) throw new Error('SMTP_HOST requires SMTP_USER and SMTP_PASS');
            bindings.EMAIL = createNodeEmailSender({
                host: variables.SMTP_HOST,
                port: Number(variables.SMTP_PORT ?? 587),
                ...(variables.SMTP_SECURE ? { secure: variables.SMTP_SECURE === 'true' } : {}),
                auth: { user, pass },
                from: variables.MAIL_FROM ?? 'no-reply@example.com',
            });
        }
        return { ...bindings, ...await options.bindings?.(variables) };
    };
    const env: Bindings = options.dev ? {} : await createEnv();

    if (process.argv[1] && isEntry(options.entry, process.argv[1])) {
        // Rate limits use the address of the socket, because a client can send any IP header.
        const fetch = (request: Request, node?: { incoming?: { socket?: { remoteAddress?: string } } }) => {
            setClientAddress(request, node?.incoming?.socket?.remoteAddress);
            return app.fetch(request, env);
        };
        const server = serve({ fetch, port: Number(process.env.PORT) || 3000 });
        options.runtime.attach(server, fetch);
        options.started?.(env);
        installNodeShutdown(server, {
            dispose: () => options.runtime.dispose(),
            onComplete: result => process.exit(result.forced || result.cleanupFailed ? 1 : 0),
        });
    }
    return { app, createEnv, env };
}

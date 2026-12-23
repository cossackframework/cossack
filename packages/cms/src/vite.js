/** Vite's config loader gives this file to Node as it is, so it must be JavaScript. */
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { runnerImport } from 'vite';

/** A `<use>` target is parsed as XML, which needs a space between attributes. */
export function xmlSafe(markup) {
    return markup.replace(/"(?=[a-zA-Z][\w:-]*=")/g, '" ');
}

/** @typedef {import('./icons').IconStyleName} IconStyleName */
/** @typedef {Pick<typeof import('./icons'), 'ICON_SPRITE_GROUPS' | 'ICON_SPRITE_VERSION' | 'ICON_STYLES' | 'iconSpriteNames' | 'iconSpriteUrl' | 'isIconStyle'>} IconModule */

/** @type {Promise<IconModule> | undefined} */
let iconModule;
function icons() {
    return iconModule ??= runnerImport(fileURLToPath(new URL('./icons.ts', import.meta.url)), { logLevel: 'silent' })
        .then(result => /** @type {IconModule} */ (result.module));
}

/** @type {Promise<Readonly<Record<string, Partial<Record<IconStyleName, string>>>>> | undefined} */
/** Load only this icon's file, because the package's registry imports 8,700 modules. */
async function artwork(name, style) {
    const file = new URL(`${name}/${style}.js`, artworkRoot());
    const literal = /=\s*("(?:[^"\\]|\\.)*")\s*;/.exec(await readFile(file, 'utf8').catch(() => ''))?.[1];
    if (literal) {
        try { return JSON.parse(literal); } catch { }
    }
    try {
        const markup = Object.values(await import(`@cossackframework/solar-icons/${name}/${style}`))[0];
        return typeof markup === 'string' ? markup : undefined;
    } catch {
        return undefined;
    }
}

let root;
function artworkRoot() {
    return root ??= new URL('./', import.meta.resolve('@cossackframework/solar-icons/registry'));
}

export async function iconSprite(style, group) {
    const names = (await icons()).iconSpriteNames(group);
    if (!names) return undefined;
    const symbols = await Promise.all(names.map(async name => {
        const markup = await artwork(name, style) ?? (style === 'line' ? undefined : await artwork(name, 'line'));
        if (!markup) throw new Error(`@cossackframework/solar-icons has no artwork for ${name}`);
        return `<symbol id="${name}" viewBox="0 0 24 24" fill="none">${xmlSafe(markup)}</symbol>`;
    }));
    return `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join('')}</svg>`;
}

const SPRITE_PATH = /^\/assets\/icons\/([a-z-]+)\/([a-z0-9-]+)\.([a-z0-9]+)\.svg$/;

export function cossackCmsIcons() {
    /** @type {Map<string, Promise<string | undefined>>} */
    const made = new Map();
    /** @param {IconStyleName} style @param {string} group */
    const sprite = (style, group) => {
        const key = `${style}/${group}`;
        let pending = made.get(key);
        if (!pending) {
            pending = iconSprite(style, group);
            made.set(key, pending);
            pending.catch(() => made.delete(key));
        }
        return pending;
    };
    return {
        name: 'cossack:cms-icons',
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                const match = SPRITE_PATH.exec((request.url ?? '').split('?')[0] ?? '');
                if (!match) return next();
                const [, style, group, version] = match;
                icons().then(async module => {
                    if (!module.isIconStyle(style) || version !== module.ICON_SPRITE_VERSION) { response.statusCode = 404; response.end(); return; }
                    const body = await sprite(style, /** @type {string} */ (group));
                    if (!body) { response.statusCode = 404; response.end(); return; }
                    response.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
                    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
                    response.end(body);
                }).catch(error => { response.statusCode = 500; response.end(error instanceof Error ? error.message : String(error)); });
            });
        },
        async generateBundle() {
            if (this.environment?.name !== 'client') return;
            const module = await icons();
            for (const style of module.ICON_STYLES) {
                for (const group of module.ICON_SPRITE_GROUPS) {
                    const source = await sprite(style, group);
                    if (source) this.emitFile({ type: 'asset', fileName: module.iconSpriteUrl(style, group).slice(1), source });
                }
            }
        },
    };
}

const WORKER_ENTRYPOINTS = ['PluginBridge', 'PluginTail'];

/** Without this, each development start loads the Worker twice to find its exports. */
function developmentExports(root, command, workerConfig) {
    if (command !== 'serve' || !workerConfig?.name) return {};
    let entry = '';
    try { entry = readFileSync(workerConfig.main && isAbsolute(workerConfig.main) ? workerConfig.main : join(root, workerConfig.main ?? 'src/index.ts'), 'utf8'); }
    catch { return {}; }
    const declared = new Set((workerConfig.services ?? []).map(service => service.entrypoint));
    const services = WORKER_ENTRYPOINTS
        .filter(name => new RegExp(`\\b${name}\\b`).test(entry) && !declared.has(name))
        .map(name => ({ binding: `COSSACK_DEV_${name.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase()}`, service: workerConfig.name, entrypoint: name }));
    return services.length ? { services } : {};
}

const SERVER_ENTRIES = [
    '@cossackframework/cms', '@cossackframework/cms/server', '@cossackframework/cms/cloudflare',
    '@cossackframework/cms/storage', '@cossackframework/cms/storage/cloudflare',
    '@cossackframework/romedb', '@cossackframework/romedb/cloudflare',
];

export async function cossackVite({ root, runtime, mode, command }) {
    const { romedbDev, romedbDevVars } = await import('@cossackframework/romedb/dev');
    return {
        setup: [romedbDev()],
        plugins: [cossackCmsIcons()],
        pluginPolicy: true,
        pages: { pluginIsolation: { runtime: '@cossackframework/cms/isolate' } },
        cloudflare: { config: workerConfig => ({ ...romedbDevVars(), ...developmentExports(root, command, workerConfig) }) },
        config: runtime === 'node'
            ? { environments: { ssr: { resolve: { external: ['@romedb/client', '@romedb/node'] } } } }
            // Pre-bundle all entries in one pass, because they share state.
            : runtime === 'cloudflare' && command === 'serve'
                ? { environments: { ssr: { optimizeDeps: { include: SERVER_ENTRIES } } } }
                : undefined,
    };
}

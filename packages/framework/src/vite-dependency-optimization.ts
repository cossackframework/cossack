import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, watch, type Dirent, type FSWatcher } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DepOptimizationConfig } from 'vite';

/** List browser dependencies here. When Vite finds one late, the page can break with 504 errors. */
export function clientOptimizedDependencies(frameworkModuleUrl: string): string[] {
    const include = ['@cossackframework/core', '@cossackframework/core/internal', '@cossackframework/core/devtools', '@cossackframework/renderer'];
    if (isInstalledPackage(frameworkModuleUrl)) include.push('@cossackframework/framework/client/devtools');
    return include;
}

/** Vite does not scan node_modules, and a CommonJS package found late stops the dev server. */
export function ssrOptimizedDependencies(): string[] {
    // With pnpm the application cannot resolve css-tree, so name it through the renderer.
    return ['@cossackframework/renderer > css-tree/parser', '@cossackframework/renderer > css-tree/generator', '@cossackframework/renderer > css-tree/walker'];
}

export function isInstalledPackage(moduleUrl: string): boolean {
    return fileURLToPath(moduleUrl).split(/[\\/]/).includes('node_modules');
}

export interface LinkedDependency {
    readonly name: string;
    readonly folder: string;
}

export function linkedDependencyFolders(root: string, specifiers: readonly string[]): LinkedDependency[] {
    const linked = new Map<string, string>();
    const seen = new Set<string>();
    const visit = (from: string, name: string) => {
        if (seen.has(name)) return;
        seen.add(name);
        const directory = packageDirectory(from, name);
        if (!directory || directory.split(/[\\/]/).includes('node_modules')) return;
        linked.set(name, directory);
        for (const dependency of packageDependencies(directory)) visit(directory, dependency);
    };
    for (const specifier of specifiers) visit(root, packageName(specifier));
    return [...linked].flatMap(([name, directory]) => {
        const folder = [join(directory, 'dist'), join(directory, 'src')].find(candidate => existsSync(candidate));
        return folder ? [{ name, folder }] : [];
    });
}

/** Vite's cache key ignores files of linked packages, so add this hash to the config. */
export function linkedDependencyFingerprint(folders: readonly LinkedDependency[]): string {
    const hash = createHash('sha1');
    for (const { name, folder } of [...folders].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        hash.update(`${name}\n`);
        for (const file of listFiles(folder)) {
            const stat = statSync(join(folder, file), { throwIfNoEntry: false });
            if (stat) hash.update(`${file}:${stat.size}:${stat.mtimeMs}\n`);
        }
    }
    return hash.digest('hex').slice(0, 16);
}

export const LINKED_PACKAGES_DEFINE = '__COSSACK_LINKED_PACKAGES__';

export function linkedDependenciesConfig(folders: readonly LinkedDependency[]): Pick<DepOptimizationConfig, 'rolldownOptions'> {
    if (!folders.length) return {};
    return { rolldownOptions: { transform: { define: { [LINKED_PACKAGES_DEFINE]: JSON.stringify(linkedDependencyFingerprint(folders)) } } } };
}

export interface RestartableServer {
    restart(forceOptimize?: boolean): Promise<void>;
    config: { logger: { info(message: string, options?: { timestamp?: boolean }): void; error(message: string, options?: { timestamp?: boolean }): void } };
}

export function restartOnLinkedRebuilds(server: RestartableServer, folders: readonly LinkedDependency[], quietMs = 1000): () => void {
    const changed = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const restart = () => {
        if (stopped) return;
        server.config.logger.info(`[cossack] ${[...changed].join(', ')} changed: restarting to bundle ${changed.size === 1 ? 'it' : 'them'} again.`, { timestamp: true });
        changed.clear();
        server.restart(true).catch(error => server.config.logger.error(`[cossack] The dev server could not restart: ${error instanceof Error ? error.message : String(error)}`, { timestamp: true }));
    };
    const watchers = folders.flatMap(({ name, folder }): FSWatcher[] => {
        try {
            const watcher = watch(folder, { recursive: true }, () => {
                changed.add(name);
                clearTimeout(timer);
                timer = setTimeout(restart, quietMs);
                timer.unref?.();
            });
            watcher.unref();
            return [watcher];
        } catch { return []; }
    });
    return () => {
        stopped = true;
        clearTimeout(timer);
        for (const watcher of watchers) watcher.close();
    };
}

function packageName(specifier: string): string {
    const bare = specifier.split(' > ').pop()!.trim();
    const segments = bare.split('/');
    return bare.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]!;
}

function packageDirectory(root: string, name: string): string | undefined {
    for (let directory = root; ; directory = dirname(directory)) {
        const candidate = join(directory, 'node_modules', name);
        if (existsSync(candidate)) {
            try { return realpathSync(candidate); } catch { return undefined; }
        }
        if (dirname(directory) === directory) return undefined;
    }
}

function packageDependencies(directory: string): string[] {
    try {
        const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Record<'dependencies' | 'peerDependencies' | 'optionalDependencies', Record<string, string> | undefined>;
        return [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {})];
    } catch { return []; }
}

function listFiles(folder: string, prefix = ''): string[] {
    let entries: Dirent[];
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return []; }
    return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).flatMap(entry => {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
        const path = prefix + entry.name;
        return entry.isDirectory() ? listFiles(join(folder, entry.name), `${path}/`) : [path];
    });
}

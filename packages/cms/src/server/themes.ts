import type { Block } from '../blocks';
import { CmsError } from '../errors';
import { PERMISSIONS, systemPrincipal, type Principal } from '../permissions';
import type { SettingsGroup } from '../settings';
import { assembleSiteTheme, entryTemplateChoices, layerPresets, siteThemeProblems, themeArea, type ArchiveView, type EntryView, type SiteTheme, type SiteView, type ThemeData, type ThemeManifest, type ThemePresets } from '../theme';
import type { HostKernel } from './kernel';
import { seedFieldGroups, seedPatterns } from './plugin-seeds';
import { artwork, authorOf, type HostedPlugin, type PluginAuthorView, type PluginCms } from './plugin-types';

export interface ThemeInfo {
    readonly name: string;
    readonly version: string;
    readonly label: string;
    readonly description: string;
    readonly author: PluginAuthorView | null;
    readonly locations: readonly { readonly name: string; readonly label: string }[];
    readonly areas: readonly { readonly name: string; readonly label: string; readonly defaults: readonly Block[] }[];
    readonly parent: string | null;
    readonly logo: string | null;
    readonly cover: string | null;
    readonly options: SettingsGroup | null;
    readonly presets: ThemePresets;
    readonly problems: readonly string[];
}

export interface ThemeLoaderContext {
    readonly cms: PluginCms;
    readonly principal: Principal;
    readonly signal: AbortSignal;
    readonly options: { readonly [name: string]: unknown };
    readonly locale: string;
    readonly template: string;
}

export interface LayoutLoaderContext extends ThemeLoaderContext {
    readonly site: SiteView;
}

export interface EntryLoaderContext extends ThemeLoaderContext {
    readonly entry: EntryView;
}

export interface ArchiveLoaderContext extends ThemeLoaderContext {
    readonly view: ArchiveView;
}

export type ThemeLoaderInput = { readonly site: SiteView } | { readonly entry: EntryView } | { readonly view: ArchiveView };

export type ThemeLoader = { bivarianceHack(context: LayoutLoaderContext | EntryLoaderContext | ArchiveLoaderContext): unknown }['bivarianceHack'];

export type ThemeLoaders = { readonly [template: string]: ThemeLoader };

export class CmsThemes {
    readonly #kernel: HostKernel;
    readonly #loaderTimeout: number;
    readonly #dataLimit: number;

    constructor(kernel: HostKernel, options: { loaderTimeoutMs?: number; dataLimit?: number }) {
        this.#kernel = kernel;
        this.#loaderTimeout = options.loaderTimeoutMs ?? 1500;
        this.#dataLimit = options.dataLimit ?? 65_536;
    }

    all(): ThemeInfo[] {
        return [...this.#kernel.themes.values()].sort((a, b) => Number(a.problems.length > 0) - Number(b.problems.length > 0) || a.label.localeCompare(b.label));
    }

    async available(): Promise<ThemeInfo[]> {
        const hidden = (await this.#kernel.activation.state().catch(() => null))?.policy.hiddenThemes ?? new Set<string>();
        return this.all().filter(theme => !hidden.has(theme.name));
    }

    async active(): Promise<string | null> {
        const chosen = await this.#kernel.host.settings.get('appearance.theme').catch(() => '');
        const usable = (await this.available()).filter(theme => !theme.problems.length).sort((a, b) => a.name.localeCompare(b.name));
        return usable.find(theme => theme.name === chosen)?.name ?? usable[0]?.name ?? null;
    }

    async activate(name: string, principal: Principal): Promise<void> {
        const theme = (await this.available()).find(entry => entry.name === name);
        if (!theme) throw new CmsError('CMS_NOT_FOUND', `Unknown theme ${name}.`);
        if (theme.problems.length) throw new CmsError('CMS_VALIDATION', `${theme.label} cannot be used: ${theme.problems.join(' ')}`);
        await this.#kernel.host.settings.update('appearance', { theme: name }, { principal });
        await seedThemeGroups(this.#kernel, name, { activation: true });
    }

    async entryTemplates(): Promise<string[]> {
        const theme = siteTheme(this.#kernel, await this.active());
        const collections = new Set([...this.#kernel.definitions.collections.keys()].map(collection => `entry-${collection}`));
        return entryTemplateChoices(theme && !siteThemeProblems(theme).length ? theme as SiteTheme : undefined).filter(template => !collections.has(template));
    }

    async data(name: string | null, candidates: readonly string[], input: ThemeLoaderInput,
        context: { principal: Principal; options?: { readonly [name: string]: unknown }; locale?: string }): Promise<ThemeData> {
        const chain = themeChain(this.#kernel, name);
        let plugin: HostedPlugin | undefined;
        let template: string | undefined;
        for (const candidate of candidates) {
            plugin = chain.find(entry => typeof loadersOf(entry)[candidate] === 'function');
            if (plugin) { template = candidate; break; }
        }
        const loaders = plugin ? loadersOf(plugin) : undefined;
        if (!plugin || !template || !loaders || plugin.problems.length || this.#kernel.themes.get(name!)?.problems.length) return {};
        if (!(await this.#kernel.activation.pluginActive(plugin.manifest.name))) return {};
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => { controller.abort(); reject(new Error(`timed out after ${this.#loaderTimeout} ms`)); }, this.#loaderTimeout);
        });
        try {
            const own = 'site' in input ? input.site.locale : 'entry' in input ? input.entry.locale : undefined;
            const result = await Promise.race([Promise.resolve().then(() => loaders![template]!({
                ...input, cms: this.#kernel.host.plugins.for(plugin.manifest.name), principal: context.principal, signal: controller.signal,
                options: context.options ?? {}, locale: context.locale ?? own ?? 'en', template,
            } as LayoutLoaderContext | EntryLoaderContext | ArchiveLoaderContext)), timeout]);
            if (result === undefined || result === null) return {};
            if (typeof result !== 'object' || Array.isArray(result)) throw new Error('it must return an object.');
            const json = JSON.stringify(result);
            if (json.length > this.#dataLimit) throw new Error(`it returned ${json.length} characters, more than ${this.#dataLimit}.`);
            return JSON.parse(json) as ThemeData;
        } catch (error) {
            console.warn(`[cms] theme loader ${plugin.manifest.name}.${template} failed: ${(error as Error).message}`);
            return {};
        } finally {
            clearTimeout(timer);
        }
    }

    async menuLocations(): Promise<{ name: string; label: string; theme: string; active: boolean }[]> {
        const active = await this.active();
        const seen = new Set<string>();
        const locations: { name: string; label: string; theme: string; active: boolean }[] = [];
        for (const theme of [...this.all()].sort((a, b) => Number(b.name === active) - Number(a.name === active))) {
            if (theme.problems.length) continue;
            for (const location of theme.locations) {
                if (seen.has(location.name)) continue;
                seen.add(location.name);
                locations.push({ ...location, theme: theme.name, active: theme.name === active });
            }
        }
        return locations;
    }

    async areas(): Promise<{ name: string; label: string; defaults: readonly Block[]; theme: string; active: boolean }[]> {
        const active = await this.active();
        const seen = new Set<string>();
        const areas: { name: string; label: string; defaults: readonly Block[]; theme: string; active: boolean }[] = [];
        for (const theme of [...this.all()].sort((a, b) => Number(b.name === active) - Number(a.name === active))) {
            if (theme.problems.length) continue;
            for (const area of theme.areas) {
                if (seen.has(area.name)) continue;
                seen.add(area.name);
                areas.push({ ...area, theme: theme.name, active: theme.name === active });
            }
        }
        return areas;
    }
}

export async function seedThemeGroups(kernel: HostKernel, name: string | null, options: { activation?: boolean } = {}): Promise<void> {
    for (const plugin of themeChain(kernel, name)) {
        if (plugin.problems.length) continue;
        if (plugin.manifest.fieldGroups?.length && !kernel.definitions.groups.some(group => group.plugin === plugin.manifest.name)) await seedFieldGroups(kernel, plugin, systemPrincipal('site')).catch(error => console.error(`[cms] could not add the field groups of ${plugin.manifest.name}`, error));
        await seedPatterns(kernel, plugin, systemPrincipal('site'), { onlyIfNone: !options.activation }).catch(error => console.error(`[cms] could not add the patterns of ${plugin.manifest.name}`, error));
    }
}

export function hostTheme(kernel: HostKernel, plugin: HostedPlugin, groups: ReadonlySet<string>): ThemeInfo {
    const manifest = plugin.manifest.theme as ThemeManifest;
    const problems = [...plugin.problems];
    const parent = parentOf(kernel, plugin);
    const parentManifest = parent?.manifest.theme as ThemeManifest | undefined;
    if (!problems.length && manifest?.extends) {
        if (manifest.extends === plugin.manifest.name) problems.push('A theme cannot extend itself.');
        else if (!parent) problems.push(`It extends ${manifest.extends}, which is not an installed theme.`);
        else if (parent.problems.length) problems.push(`Its parent theme ${manifest.extends} is invalid.`);
        else if (parentManifest?.extends) problems.push(`Its parent theme ${manifest.extends} extends another theme; themes extend one level.`);
    }
    if (!problems.length) problems.push(...siteThemeProblems(assembleSiteTheme(plugin.registration, parent?.registration)));
    const inherited = manifest?.extends && parentManifest ? parentManifest : undefined;
    const fields = { ...inherited?.options, ...manifest?.options };
    const options = manifest && Object.keys(fields).length ? { id: plugin.manifest.name, label: manifest.label, permission: PERMISSIONS.manageAppearance, fields } : null;
    if (options && (groups.has(options.id) || ['plugins', 'json', '__proto__', 'constructor', 'prototype'].includes(options.id) || !/^[a-z][a-z0-9-]{0,40}$/.test(options.id))) problems.push(`Its options need a settings group named ${options.id}, which is taken, reserved or too long.`);
    const named = (entries: { readonly [name: string]: string }) => Object.entries(entries).map(([name, label]) => ({ name, label }));
    return Object.freeze({
        name: plugin.registration.name, version: plugin.registration.version, ...authorOf(plugin),
        label: typeof manifest?.label === 'string' ? manifest.label : plugin.registration.name, description: typeof manifest?.description === 'string' ? manifest.description : '',
        locations: named({ ...inherited?.locations, ...manifest?.locations }), areas: Object.entries({ ...inherited?.areas, ...manifest?.areas }).map(([name, entry]) => themeArea(name, entry)),
        parent: inherited ? manifest.extends! : null, ...artwork(plugin), options, presets: layerPresets(inherited?.presets, manifest?.presets), problems,
    });
}

function siteTheme(kernel: HostKernel, name: string | null): SiteTheme | undefined {
    const info = name ? kernel.themes.get(name) : undefined;
    if (!info || info.problems.length) return undefined;
    const [plugin, parent] = themeChain(kernel, name);
    return assembleSiteTheme(plugin!.registration, parent?.registration) as SiteTheme;
}

function themeChain(kernel: HostKernel, name: string | null): HostedPlugin[] {
    const plugin = name ? kernel.runtime.plugins.get(name) : undefined;
    if (!plugin?.manifest.theme) return [];
    const parent = parentOf(kernel, plugin);
    return parent ? [plugin, parent] : [plugin];
}

function parentOf(kernel: HostKernel, plugin: HostedPlugin): HostedPlugin | undefined {
    const name = (plugin.manifest.theme as ThemeManifest | undefined)?.extends;
    const parent = name && name !== plugin.manifest.name ? kernel.runtime.plugins.get(name) : undefined;
    return parent?.manifest.theme ? parent : undefined;
}

function loadersOf(plugin: HostedPlugin): ThemeLoaders {
    const loaders = plugin.registration.module?.loaders;
    return loaders && typeof loaders === 'object' ? Object.fromEntries(Object.entries(loaders).filter(([, loader]) => typeof loader === 'function')) as ThemeLoaders : {};
}

/** Packages an application mounts, from `cossack.packages` in package.json.
An application file at the same path replaces the package's file. */
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { prebundleDependencies } from '@cossackframework/core/prebundle-dependencies';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export class PackageMountError extends Error {
  readonly code: 'COSSACK_PACKAGE_MOUNT_INVALID' | 'COSSACK_PACKAGE_HOST_MISSING' | 'COSSACK_PACKAGE_HOST_OUTDATED';
  constructor(code: PackageMountError['code'], message: string) {
    super(`[Cossack] ${code}: ${message}`);
    this.name = 'PackageMountError';
    this.code = code;
  }
}

export interface MountedPackage {
  name: string;
  version: string;
  alias?: string;
  directory: string;
  root: string;
  linked: boolean;
  pages: string[];
  plugins: string[];
  config: string[];
  middlewares?: string;
  host: string[];
  hostTemplate?: string;
  /** Manual changes for a project, by the template version that needs them. */
  hostSteps?: Record<string, string[]>;
  /** Files that `cossack upgrade` adds when the project lacks them, by template version. */
  hostFiles?: Record<string, string[]>;
  vite?: string;
  exported?: { subpath: string; suffix: string };
}

export function servedSpecifier(mounted: MountedPackage, path: string): string | null {
  if (!mounted.exported) return null;
  if (mounted.exported.suffix && !path.endsWith(mounted.exported.suffix)) return null;
  return `${mounted.name}/${mounted.exported.subpath}${path.slice(0, path.length - mounted.exported.suffix.length)}`;
}

/** Vite pre-bundles such an import, which makes a second copy of the module. */
export function servedSpecifierFile(projectRoot: string, specifier: string): string | null {
  for (const mounted of mountedPackages(projectRoot)) {
    if (!mounted.exported) continue;
    const prefix = `${mounted.name}/${mounted.exported.subpath}`;
    if (!specifier.startsWith(prefix)) continue;
    const [path, query = ''] = specifier.slice(prefix.length).split(/(?=[?#])/, 2) as [string, string?];
    if (!safe(path)) return null;
    for (const candidate of [path + mounted.exported.suffix, path]) {
      const file = join(mounted.root, candidate);
      if (existsSync(file) && statSync(file).isFile()) return file + query;
    }
  }
  return null;
}

function exportedRoot(exports: unknown, root: string): MountedPackage['exported'] {
  if (!exports || typeof exports !== 'object') return undefined;
  for (const [key, value] of Object.entries(exports as Record<string, unknown>)) {
    const target = typeof value === 'string' ? value : value && typeof value === 'object'
      ? (value as Record<string, unknown>).import ?? (value as Record<string, unknown>).default : undefined;
    const prefix = `./${root.replace(/\/+$/, '')}/*`;
    if (!key.startsWith('./') || !key.endsWith('/*') || typeof target !== 'string' || !target.startsWith(prefix)) continue;
    return { subpath: key.slice(2, -1), suffix: target.slice(prefix.length) };
  }
  return undefined;
}

const posix = (path: string) => path.split(sep).join('/');
const safe = (path: unknown): path is string => typeof path === 'string' && path.length > 0 && !isAbsolute(path) &&
  !path.includes('\\') && !path.split('/').some(part => part === '..' || part === '.');

interface Cached { stamp: string; packages: MountedPackage[]; manifests: [string, string][] }
const stampOf = (file: string): string => { try { const stat = statSync(file); return `${stat.mtimeMs}:${stat.size}`; } catch { return ''; } };
const cache = new Map<string, Cached>();

function locate(projectRoot: string, name: string): string | null {
  try { return dirname(createRequire(join(projectRoot, 'package.json')).resolve(`${name}/package.json`)); }
  catch { }
  for (let directory = projectRoot; ; directory = dirname(directory)) {
    const candidate = join(directory, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dirname(directory) === directory) return null;
  }
}

export function mountedPackages(projectRoot: string): MountedPackage[] {
  const manifestPath = join(projectRoot, 'package.json');
  const stamp = stampOf(manifestPath);
  if (!stamp) return [];
  const cached = cache.get(projectRoot);
  if (cached?.stamp === stamp && cached.manifests.every(([file, known]) => stampOf(file) === known)) return cached.packages;
  const invalid = (message: string) => new PackageMountError('COSSACK_PACKAGE_MOUNT_INVALID', message);
  let names: unknown;
  try { names = JSON.parse(readFileSync(manifestPath, 'utf8'))?.cossack?.packages; }
  catch { names = undefined; }
  if (names === undefined) { cache.set(projectRoot, { stamp, packages: [], manifests: [] }); return []; }
  if (!Array.isArray(names) || names.some(name => typeof name !== 'string')) throw invalid('package.json#cossack.packages must be a list of package names.');
  const packages: MountedPackage[] = [];
  for (const name of new Set(names as string[])) {
    const found = locate(projectRoot, name);
    if (!found) throw invalid(`${name} is named in package.json#cossack.packages and is not installed.`);
    const directory = realpathSync(found);
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    const field = manifest.cossack;
    if (!field || typeof field !== 'object' || !safe(field.root)) throw invalid(`${name} serves nothing: its package.json has no cossack.root.`);
    const root = join(directory, field.root);
    if (!existsSync(root)) throw invalid(`${name} names the served root ${field.root}, which does not exist.`);
    const list = (key: string, test: (path: string) => boolean, shape: string): string[] => {
      const value = field[key] ?? [];
      if (!Array.isArray(value) || value.some(path => !safe(path) || !test(path))) throw invalid(`${name}: package.json#cossack.${key} must list ${shape}.`);
      return value;
    };
    if (field.middlewares !== undefined && !safe(field.middlewares)) throw invalid(`${name}: package.json#cossack.middlewares must be a path under the served root.`);
    packages.push({
      name, version: String(manifest.version ?? ''), directory, root,
      ...(typeof field.alias === 'string' ? { alias: field.alias } : {}),
      linked: !posix(directory).split('/').includes('node_modules'),
      pages: list('pages', path => path.startsWith('pages/'), 'paths that begin with pages/'),
      plugins: list('plugins', path => /^plugins\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/$/.test(path), 'plugin directories as plugins/<name>/'),
      config: list('config', path => /^config\/[^/]+\.ts$/.test(path), 'files as config/<name>.ts'),
      ...(field.middlewares !== undefined ? { middlewares: field.middlewares } : {}),
      host: list('host', () => true, 'paths under the application\'s src'),
      ...(typeof field.hostTemplate === 'string' ? { hostTemplate: field.hostTemplate } : {}),
      ...(typeof field.vite === 'string' && safe(field.vite) ? { vite: join(directory, field.vite) } : {}),
      ...(hostStepsOf(field.hostSteps) ? { hostSteps: hostStepsOf(field.hostSteps) } : {}),
      ...(hostStepsOf(field.hostFiles, safe) ? { hostFiles: hostStepsOf(field.hostFiles, safe) } : {}),
      ...(exportedRoot(manifest.exports, field.root) ? { exported: exportedRoot(manifest.exports, field.root) } : {}),
    });
  }
  cache.set(projectRoot, { stamp, packages, manifests: packages.map(mounted => { const file = join(mounted.directory, 'package.json'); return [file, stampOf(file)]; }) });
  return packages;
}

export function servedFile(projectRoot: string, file: string): { package: MountedPackage; path: string } | null {
  const normalized = posix(file);
  for (const mounted of mountedPackages(projectRoot)) {
    const root = posix(mounted.root) + '/';
    if (normalized.startsWith(root)) return { package: mounted, path: normalized.slice(root.length) };
  }
  return null;
}

export function projectPath(projectRoot: string, file: string): string {
  return '/' + posix(relative(projectRoot, file));
}

export function importSpecifier(projectRoot: string, file: string): string {
  const path = posix(relative(projectRoot, file));
  return path.startsWith('../') || isAbsolute(path) ? posix(file) : '/' + path;
}

export interface MapEntry {
  key: string;
  file: string;
}

let mapCounter = 0;

/** import.meta.glob cannot reach the files of a mounted package. */
export function moduleMap(name: string, projectRoot: string, entries: readonly MapEntry[],
  options: { eager?: boolean; query?: string; importDefault?: boolean } = {}): string {
  const sorted = [...entries].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const specifier = (entry: MapEntry) => JSON.stringify(importSpecifier(projectRoot, entry.file) + (options.query ?? ''));
  if (!options.eager) {
    const pick = options.importDefault ? '.then(module => module.default)' : '';
    return `const ${name} = {${sorted.map(entry => `\n  ${JSON.stringify(entry.key)}: () => import(${specifier(entry)})${pick},`).join('')}\n};\n`;
  }
  const prefix = `__cossack_${name}_${mapCounter++}_`;
  const imports = sorted.map((entry, index) => options.importDefault
    ? `import ${prefix}${index} from ${specifier(entry)};`
    : `import * as ${prefix}${index} from ${specifier(entry)};`).join('\n');
  return `${imports}\nconst ${name} = {${sorted.map((entry, index) => `\n  ${JSON.stringify(entry.key)}: ${prefix}${index},`).join('')}\n};\n`;
}

export function versionBelow(version: string | undefined, minimum: string | undefined): boolean {
  const parse = (value: string | undefined) => /^(\d+)\.(\d+)\.(\d+)/.exec(value ?? '')?.slice(1).map(Number);
  const a = parse(version), b = parse(minimum);
  if (!a || !b) return false;
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index]! < b[index]!;
  return false;
}

function hostStepsOf(value: unknown, valid: (entry: unknown) => boolean = entry => typeof entry === 'string'): Record<string, string[]> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const steps: Record<string, string[]> = {};
  for (const [version, list] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(list) && list.every(valid)) steps[version] = list as string[];
  }
  return Object.keys(steps).length ? steps : undefined;
}

export function projectTemplate(projectRoot: string): { version: string | undefined; recorded: 'package' | 'manifest' } {
  const read = (file: string): any => { try { return JSON.parse(readFileSync(join(projectRoot, file), 'utf8')); } catch { return undefined; } };
  const own = read('package.json')?.cossack?.template;
  if (typeof own === 'string') return { version: own, recorded: 'package' };
  const manifest = read('.cossack/scaffold.json')?.templateVersion;
  return { version: typeof manifest === 'string' ? manifest : undefined, recorded: 'manifest' };
}

function entriesSince(byVersion: Record<string, string[]> | undefined, template: string | undefined): string[] {
  return Object.keys(byVersion ?? {})
    .filter(version => versionBelow(template, version))
    .sort((a, b) => versionBelow(a, b) ? -1 : versionBelow(b, a) ? 1 : 0)
    .flatMap(version => byVersion![version]);
}

export function hostStepsSince(mounted: MountedPackage, template: string | undefined): string[] {
  return entriesSince(mounted.hostSteps, template);
}

export function hostFilesSince(mounted: MountedPackage, template: string | undefined): string[] {
  return [...new Set(entriesSince(mounted.hostFiles, template))];
}

export function hostContractProblems(projectRoot: string): PackageMountError[] {
  const problems: PackageMountError[] = [];
  const { version: templateVersion, recorded } = projectTemplate(projectRoot);
  for (const mounted of mountedPackages(projectRoot)) {
    const missing = mounted.host.filter(path => !existsSync(resolve(projectRoot, 'src', path)));
    if (missing.length) problems.push(new PackageMountError('COSSACK_PACKAGE_HOST_MISSING',
      `${mounted.name} needs ${missing.map(path => 'src/' + path).join(', ')} in the application. Run cossack upgrade to write the missing files.`));
    if (!versionBelow(templateVersion, mounted.hostTemplate)) continue;
    const needs = `${mounted.name} ${mounted.version} needs project files from template ${mounted.hostTemplate}, and this project is at ${templateVersion}.`;
    if (recorded === 'manifest') { problems.push(new PackageMountError('COSSACK_PACKAGE_HOST_OUTDATED', `${needs} Run cossack upgrade.`)); continue; }
    const steps = hostStepsSince(mounted, templateVersion);
    problems.push(new PackageMountError('COSSACK_PACKAGE_HOST_OUTDATED', `${needs} ` +
      (steps.length ? `Make these changes:\n${steps.map(step => `  - ${step}`).join('\n')}\n` : `See the release notes of ${mounted.name} ${mounted.hostTemplate} for the changes. `) +
      `Then set cossack.template to "${mounted.hostTemplate}" in package.json.`));
  }
  return problems;
}

const packageOf = (specifier: string) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

const sourceTexts = (root: string): string[] => {
  const sources: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) { if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) visit(join(directory, entry.name)); continue; }
      if (entry.name.endsWith('.ts') && !/\.(?:d|test|spec)\.ts$/.test(entry.name)) sources.push(readFileSync(join(directory, entry.name), 'utf8'));
    }
  };
  if (existsSync(root)) visit(root);
  return sources;
};

/** Vite finds these imports only when a page loads, and each late find reloads the browser. */
export function servedPrebundle(projectRoot: string): { client: string[]; server: string[] } {
  const client = new Set<string>(), server = new Set<string>();
  const own = prebundleDependencies(sourceTexts(join(projectRoot, 'src')));
  for (const specifier of own.client) client.add(specifier);
  for (const specifier of own.server) server.add(specifier);
  let application: Record<string, unknown> = {};
  try {
    const manifest = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
    application = { ...manifest.dependencies, ...manifest.devDependencies };
  } catch { }
  for (const mounted of mountedPackages(projectRoot)) {
    const sources = sourceTexts(mounted.root);
    let declared: Record<string, unknown> = {};
    try { declared = JSON.parse(readFileSync(join(mounted.directory, 'package.json'), 'utf8')).dependencies ?? {}; } catch { }
    const viaPackage = (specifier: string) => packageOf(specifier) !== mounted.name && Object.hasOwn(declared, packageOf(specifier));
    // `resolve.dedupe` can send the import to the application's copy, so list both names.
    const names = (specifier: string) => !viaPackage(specifier) ? [specifier]
      : Object.hasOwn(application, packageOf(specifier)) ? [`${mounted.name} > ${specifier}`, specifier] : [`${mounted.name} > ${specifier}`];
    const found = prebundleDependencies(sources);
    for (const specifier of found.client) for (const name of names(specifier)) client.add(name);
    for (const specifier of found.server) for (const name of names(specifier)) server.add(name);
  }
  return { client: [...client].sort(), server: [...server].sort() };
}

export const SERVED_ALIAS = '#app/';

export function rewriteServedImports(text: string, mounted: MountedPackage, path: string, unit: string = path): string {
  const directory = path.slice(0, path.lastIndexOf('/') + 1);
  const inUnit = (target: string) => unit.endsWith('/') ? target.startsWith(unit) : target === unit;
  return text.replace(/((?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)')(\.{1,2}\/[^']*|#app\/[^']*)(')/g, (all, before: string, specifier: string, after: string) => {
    const aliased = specifier.startsWith(SERVED_ALIAS);
    const [bare, query = ''] = (aliased ? specifier.slice(SERVED_ALIAS.length) : specifier).split(/(?=[?#])/, 2) as [string, string?];
    const parts: string[] = [];
    for (const part of ((aliased ? '' : directory) + bare).split('/')) {
      if (part === '..') { if (!parts.length) return all; parts.pop(); }
      else if (part !== '.' && part !== '') parts.push(part);
    }
    const stem = parts.join('/');
    const target = [stem, `${stem}.ts`, `${stem}/index.ts`].find(candidate => existsSync(join(mounted.root, candidate)) && statSync(join(mounted.root, candidate)).isFile());
    if (!target) return all;
    if (inUnit(target)) {
      if (!aliased) return all;
      const beside = relative(`/${directory}`, `/${target.replace(/\.ts$/, '')}`).split(sep).join('/');
      return `${before}${beside.startsWith('.') ? beside : `./${beside}`}${query}${after}`;
    }
    const named = servedSpecifier(mounted, target) ?? (mounted.exported ? `${mounted.name}/${mounted.exported.subpath}${target}` : null);
    return named ? `${before}${named}${query}${after}` : all;
  });
}

export function servedKind(mounted: MountedPackage, path: string): 'page' | 'config' | 'plugin' | null {
  const plugin = mounted.plugins.find(entry => path === entry.slice(0, -1) || path.startsWith(entry));
  if (plugin) return 'plugin';
  if (mounted.config.includes(path)) return 'config';
  if (mounted.pages.some(entry => entry.endsWith('/') ? path.startsWith(entry) : path === entry)) return 'page';
  return null;
}

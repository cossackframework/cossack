import { describeGuidanceCoverage } from './guidance-coverage.js';
import { readPage, readPages, searchPages } from './docs-library.js';
import { readPackageGuidance } from './package-guidance.js';
import { discoverExports, describeExport } from './export-discovery.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readInstalledPackage, COSSACK_PACKAGES } from './installed-packages.js';
import { commandSpecs } from './command-specs.js';
import { readPackageVersion } from './pkg.js';

function commandCatalog() {
  return Object.values(commandSpecs).map(spec => ({
    name: spec.name, aliases: spec.aliases, positionals: spec.positionals,
    minPositionals: spec.minPositionals, forwardsArgs: spec.forwardsArgs,
    options: spec.definitions([]), subcommands: spec.subcommands ?? {},
  }));
}

export async function readDocumentation(root, { package: selected, symbols = false, symbol } = {}) {
  if (selected !== undefined && !COSSACK_PACKAGES.includes(selected)) {
    throw Object.assign(new Error('Select a supported Cossack package.'), { code: 'COSSACK_DOCS_PACKAGE_UNKNOWN' });
  }
  if (symbols && !selected) throw Object.assign(new Error('Select one package when requesting symbols.'), { code: 'COSSACK_DOCS_PACKAGE_REQUIRED' });
  if (symbol !== undefined && (!symbols || typeof symbol !== 'string' || !symbol.trim() || symbol.length > 256)) {
    throw Object.assign(new Error('symbol requires symbols and a nonempty name of at most 256 characters.'), { code: 'COSSACK_DOCS_SYMBOL_INVALID' });
  }
  const packages = [], diagnostics = [], installedFolders = new Map();
  for (const name of selected ? [selected] : COSSACK_PACKAGES) {
    let installed;
    try { installed = await readInstalledPackage(root, name); }
    catch (error) {
      diagnostics.push({ code: error.code, severity: 'error', message: 'Installed package metadata could not be read.', package: name });
      continue;
    }
    if (!installed) { packages.push({ name, installed: false }); continue; }
    const { folder, manifest, source } = installed;
    installedFolders.set(name, folder);
    const exports = manifest.exports;
    const map = exports && typeof exports === 'object' && !Array.isArray(exports) && Object.keys(exports).some(key => key.startsWith('.'))
      ? exports : exports === undefined ? {} : { '.': exports };
    const discovered = await discoverExports(folder, name, map);
    let implicitEntry = null;
    if (exports === undefined) {
      const relative = value => value.startsWith('./') ? value : './' + value;
      const targets = {};
      if (typeof manifest.types === 'string') targets.types = relative(manifest.types);
      targets.default = relative(typeof manifest.main === 'string' ? manifest.main : 'index.js');
      implicitEntry = { import: name, origin: 'legacy-manifest', ...await describeExport(folder, '.', targets) };
    }
    if (discovered.discovery.status === 'partial') diagnostics.push({ code: 'COSSACK_DOCS_EXPORTS_INCOMPLETE', severity: 'warning', package: name,
      message: 'Some export patterns cannot be enumerated completely. See exportDiscovery reasons.' });
    const guidance = await readPackageGuidance(folder, name, manifest.version, [...discovered.entries, ...(implicitEntry ? [implicitEntry] : [])]);
    if (['invalid', 'partial'].includes(guidance.status)) diagnostics.push({
      code: 'COSSACK_DOCS_GUIDANCE_INCOMPLETE', severity: 'warning', package: name,
      message: 'Installed usage guidance is invalid or references unavailable imports.',
    });
    packages.push({ guidance, guidanceCoverage: describeGuidanceCoverage(name, guidance), name, version: manifest.version, installed: true,
      manifestHash: createHash('sha256').update(source).digest('hex'),
      exports: discovered.entries, exportDiscovery: discovered.discovery,
      implicitEntry,
      legacyEntries: exports === undefined ? { main: manifest.main ?? null, types: manifest.types ?? null } : null,
    });
  }
  if (symbols) {
    const { indexDeclarations } = await import('./declaration-index.js');
    for (const pkg of packages.filter(pkg => pkg.installed)) {
      const folder = installedFolders.get(pkg.name);
      const entries = [...pkg.exports];
      if (pkg.implicitEntry) entries.push(pkg.implicitEntry);
      pkg.declarations = await indexDeclarations(folder, entries, { symbol });
      if (symbol !== undefined) {
        const matched = pkg.declarations.entries.some(entry => entry.symbols.some(item => item.name === symbol));
        pkg.declarations.selection = { name: symbol, matched };
        if (!matched) diagnostics.push({ code: 'COSSACK_DOCS_SYMBOL_NOT_FOUND', severity: 'warning', package: pkg.name,
          message: 'The requested public declaration was not found. See availableSymbols in declaration entries.' });
      }
      if (pkg.declarations.status !== 'indexed') diagnostics.push({
        code: 'COSSACK_DOCS_DECLARATIONS_INCOMPLETE', severity: 'warning', package: pkg.name,
        message: 'Some installed declarations are unavailable, unresolved or have compiler diagnostics. Runtime imports remain unverified.',
      });
    }
  }
  const guide = await fs.readFile(new URL('./agent-guide.md', import.meta.url), 'utf8');
  return { ok: !diagnostics.some(diagnostic => diagnostic.severity === 'error'), diagnostics, data: {
    schemaVersion: 1, cliVersion: readPackageVersion(), packages,
    commands: commandCatalog(), guide: { version: readPackageVersion(), markdown: guide },
    coverage: { exportTargets: 'installed-manifests', symbols: symbols ? 'installed-declarations-and-typescript-source' : 'not-requested', runtimeSupport: 'not-verified', examples: 'package-owned-when-available', guidance: 'installed-package-files' },
  } };
}

const tidyType = type => type?.replace(/import\("[^"]+"\)\./g, '');
const compactMembers = members => (members ?? []).filter(item => !item.name.startsWith('__')).map(item => ({
  name: item.name, type: tidyType(item.callSignatures?.length ? item.callSignatures.join(' | ') : item.type), ...(item.optional ? { optional: true } : {}),
  ...(item.documentation ? { documentation: item.documentation } : {}),
}));

/** Attributes, ARIA names and events of the HTML element come without a source in the package. */
function compactProps(contract) {
  const own = (contract.members ?? []).filter(item => item.source?.file);
  return {
    props: compactMembers(own),
    ...(own.length < (contract.members?.length ?? 0) ? { alsoAccepts: 'the native attributes and events of the element, aria-* and data-*' } : {}),
    ...(contract.variants?.length ? { variants: contract.variants.map(compactProps) } : {}),
  };
}

function compactDeclaration({ name, declarationKind, type, documentation, tags, callSignatures, members, propsContract }) {
  return {
    name, kind: declarationKind, ...(documentation ? { documentation } : {}), ...(tags?.length ? { tags } : {}),
    ...(propsContract ? compactProps(propsContract) : {
      ...(callSignatures?.length ? { signatures: callSignatures.map(tidyType) } : type !== name ? { type: tidyType(type) } : {}),
      ...(members?.length ? { members: compactMembers(members) } : {}),
    }),
  };
}

function compactPackage(pkg, { symbols, symbol }) {
  const entries = pkg.declarations?.entries ?? [];
  const importsOf = entry => entry.imports ?? [...new Set(pkg.declarations.resolutions.filter(item => item.file === entry.file).map(item => item.import))];
  const compact = {
    name: pkg.name, version: pkg.version,
    exports: [...(pkg.implicitEntry ? [pkg.implicitEntry] : []), ...pkg.exports].filter(entry => entry.targets.some(target => target.status === 'present')).map(entry => entry.import),
    guides: pkg.guidance.guides.map(guide => ({ page: `${pkg.name.replace('@cossackframework/', '')}/${guide.id}`, title: guide.title, summary: guide.summary })),
  };
  if (symbols && symbol === undefined) {
    compact.symbols = Object.fromEntries(entries.map(entry => [importsOf(entry)[0] ?? entry.file, entry.symbols.map(item => item.name)]));
  }
  if (symbol !== undefined) {
    const found = new Map();
    for (const entry of entries) for (const item of entry.symbols) {
      if (item.name !== symbol) continue;
      const compacted = compactDeclaration(item), key = JSON.stringify(compacted);
      if (found.has(key)) found.get(key).imports.push(...importsOf(entry));
      else found.set(key, { imports: importsOf(entry), ...compacted });
    }
    delete compact.exports;
    compact.guides = compact.guides.filter((_, index) => new RegExp(`\\b${symbol.replace(/[^\w$]/g, '')}\\b`).test(JSON.stringify(pkg.guidance.guides[index])));
    compact.declarations = [...found.values()];
  }
  return compact;
}

/** Documentation in the size that a reader or an agent can use. `full` returns every detail. */
export async function documentation(root, { page, search, full, ...options } = {}) {
  if (full) return readDocumentation(root, options);
  if (search !== undefined) return { ok: true, diagnostics: [], data: { query: search, results: searchPages(await readPages(root), search) } };
  if (page !== undefined) return { ok: true, diagnostics: [], data: await readPage(root, page) };
  if (options.package || options.symbols || options.symbol !== undefined) {
    const { ok, data, diagnostics } = await readDocumentation(root, options);
    const [pkg] = data.packages;
    if (!pkg?.installed) {
      return { ok: false, data: { package: null }, diagnostics: diagnostics.length ? diagnostics : [{ code: 'COSSACK_DOCS_PACKAGE_MISSING', severity: 'error', message: `${options.package} is not installed in this project.` }] };
    }
    return { ok, diagnostics, data: { package: compactPackage(pkg, options) } };
  }
  const packages = [];
  for (const name of COSSACK_PACKAGES) {
    const installed = root && await readInstalledPackage(root, name).catch(() => null);
    if (installed) packages.push({ name, version: installed.manifest.version });
  }
  return { ok: true, diagnostics: [], data: {
    guide: (await fs.readFile(new URL('./agent-guide.md', import.meta.url), 'utf8')).trim(), packages,
    pages: (await readPages(root)).map(item => ({ page: item.page, title: item.title, description: item.description })),
    commands: Object.values(commandSpecs).map(spec => ({ name: spec.name, ...(spec.subcommands ? { subcommands: Object.keys(spec.subcommands) } : {}) })),
  } };
}

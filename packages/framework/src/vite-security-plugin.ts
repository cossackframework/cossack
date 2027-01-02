import type { Plugin } from 'vite';
import { lineSourceMap } from './server-source-map.js';
import { parseSync, transformWithOxc } from 'vite';
import { findRemovedImports } from './removed-exports.js';
import { readFileSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, isAbsolute, join, posix, resolve as resolvePath } from 'node:path';
import { removedMethodMessage } from '@cossackframework/core/removed-methods';
import { findEndpointMistake, isHttpHandlerProgram } from './page-inspection.js';
import { servedFile } from './package-mounts.js';
import type { HotModule, HotModuleApi } from './vite-hot-updates.js';

export interface CossackSecurityPluginOptions {
  devWarning?: boolean;
}

/** init() is not in this list because it runs only on the server. */
export const BUILTIN_METHODS: ReadonlySet<string> = new Set([
  'render',
  'head',
  'onMount',
  'onCleanup',
  'escapeHtml',
  'toString',
  'valueOf',
  'onNavigateComplete',
  'startViewTransition',
]);

/** Replaces server-only method bodies in the browser build with stubs. */
export function cossackSecurityPlugin(options: CossackSecurityPluginOptions = {}): Plugin {
  const {
    devWarning = true,
  } = options;
  // Both builds need the same root, so the generated method names match.
  let projectRoot: string | undefined;
  let aliases: readonly SecurityResolveAlias[] = [];
  let serving = false;
  let logInfo: ((message: string) => void) | undefined;
  const discoveryOptions = (id: string): ClassDiscoveryOptions => ({
    file: id.split(/[?#]/)[0], root: projectRoot, aliases,
  });
  const servedOf = (file: string) => {
    if (!projectRoot) return null;
    try { return servedFile(projectRoot, file.split(/[?#]/)[0]); } catch { return null; }
  };
  const applicationPath = (cleanId: string): string => {
    const served = servedOf(cleanId);
    return served ? `${projectRoot!.replace(/\\/g, '/').replace(/\/+$/, '')}/src/${served.path}` : cleanId;
  };
  const moduleKey = (id: string): string => {
    const served = servedOf(id);
    return served ? `${served.package.name}/${served.path}` : resourceModuleKey(id, projectRoot);
  };
  const loadedPrograms = new Map<string, { source: string; program: any }>();

  function isProjectModule(cleanId: string): boolean {
    if (servedOf(cleanId)) return true;
    if (!projectRoot || cleanId.includes('/node_modules/')) return false;
    const root = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '');
    return cleanId.replace(/\\/g, '/').startsWith(`${root}/`);
  }

  function shouldProcessFile(id: string): boolean {
    if (id.includes('node_modules') && !servedOf(id)) return false;
    if (/(^|\/)vite-security-plugin\.m?ts(?:$|[?#])/.test(id)) return false;

    const fwkPrefixes = ['core', 'renderer', 'auth', 'database'];
    if (fwkPrefixes.some((pkg) => {
      const needle = `@cossackframework/${pkg}`;
      return id.includes(`/${needle}/`) || id.includes(`\\${needle}\\`);
    })) return false;

    const cleanId = id.split(/[?#]/)[0];
    return cleanId.endsWith('.ts') || cleanId.endsWith('.mts');
  }

  /** Vite reads no tsconfig for files in node_modules, so compile served files here. */
  let compilerOptions: Record<string, unknown> | undefined;
  const applicationCompilerOptions = (): Record<string, unknown> => {
    if (compilerOptions) return compilerOptions;
    const read = (file: string, depth = 0): Record<string, unknown> => {
      let config: { extends?: unknown; compilerOptions?: Record<string, unknown> };
      try { config = JSON.parse(readFileSync(file, 'utf8').replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_match, text) => text ?? '').replace(/,(\s*[}\]])/g, '$1')); }
      catch { return {}; }
      const parent = typeof config.extends === 'string' && config.extends.startsWith('.') && depth < 8
        ? read(resolvePath(dirname(file), config.extends.endsWith('.json') ? config.extends : `${config.extends}.json`), depth + 1) : {};
      return { ...parent, ...config.compilerOptions };
    };
    const all = projectRoot ? read(join(projectRoot, 'tsconfig.json')) : {};
    const picked: Record<string, unknown> = { experimentalDecorators: true };
    for (const key of ['experimentalDecorators', 'emitDecoratorMetadata', 'useDefineForClassFields', 'target', 'verbatimModuleSyntax',
      'jsx', 'jsxFactory', 'jsxFragmentFactory', 'jsxImportSource']) if (all[key] !== undefined) picked[key] = all[key];
    return compilerOptions = picked;
  };
  const compileServed = async (id: string, result: { code: string; map: unknown }) => {
    const compiled = await transformWithOxc(result.code, id.split(/[?#]/)[0], { lang: 'ts', sourcemap: true,
      tsconfig: { compilerOptions: applicationCompilerOptions() } } as Parameters<typeof transformWithOxc>[2], (result.map ?? undefined) as object | undefined);
    return { code: compiled.code, map: compiled.map };
  };

  const plugin: Plugin = {
    name: 'cossack-security',
    enforce: 'pre',
    api: { inspectHotModule: (code, id) => shouldProcessFile(id) ? inspectHotModule(code, id, discoveryOptions(id)) : null } satisfies HotModuleApi,

    configResolved(config) {
      projectRoot = config.root;
      serving = config.command === 'serve';
      logInfo = message => config.logger.info(message, { timestamp: true });
      aliases = (config.resolve?.alias ?? [])
        .filter((alias: any) => typeof alias?.replacement === 'string' && (typeof alias.find === 'string' || alias.find instanceof RegExp))
        .map((alias: any) => ({ find: alias.find, replacement: alias.replacement }));
    },

    async load(id) {
      const isClientEnvironment = this.environment?.name === 'client';
      if (id.startsWith('\0')) return;
      if (id.includes('node_modules') && !servedOf(id)) return;

      const cleanId = id.split('?')[0].split('#')[0];
      // Ignore the query, or `server.ts?raw` puts server source in the browser bundle.
      if (!isScriptModulePath(cleanId)) {
        if (isClientEnvironment && /(^|\/)src\/(?:plugins\/[^/]+\/)?server\//.test(applicationPath(cleanId))) {
          throw new Error(`[Cossack Security] ${cleanId}: browser code imports a file from src/server/. Import it only in server code, or move it.`);
        }
        return;
      }
      if (/(^|\/)vite-security-plugin\.m?ts$/.test(cleanId)) return;

      if (isClientOnlyModuleId(cleanId)) {
        if (isClientEnvironment) return;
        return generateClientOnlyServerStub(cleanId, moduleLabelFromId(cleanId));
      }

      if (!isClientEnvironment) return;

      let source: string | null | undefined;
      let program: any | null | undefined;
      const parsedModule = (): any | null => {
        if (program !== undefined) return program;
        if (source === undefined) {
          try { source = readFileSync(cleanId, 'utf8'); } catch { source = null; }
        }
        program = source === null ? null : parseProgram(source);
        return program;
      };

      const shaped = applicationPath(cleanId);
      if (isPageModulePath(shaped)) {
        source = readFileSync(cleanId, 'utf8');
        const pageProgram = parsedModule();
        if (pageProgram) refuseEndpointMistake(pageProgram, source, cleanId, shaped);
        if (pageProgram && isHttpHandlerProgram(pageProgram)) {
          const shape = clientOnlyExportsOf(pageProgram, cleanId, 'Server-only HTTP route');
          const label = JSON.stringify(moduleLabelFromId(cleanId));
          const lines = [`const __httpOnly = name => () => { throw new Error('HTTP route export ' + name + ' from ' + ${label} + ' is server-only. Call its URL or use a @Server method.'); };`];
          shape.named.forEach((name, index) => lines.push(
            `const __httpExport${index} = __httpOnly(${JSON.stringify(name)}); export { __httpExport${index} as ${JSON.stringify(name)} };`,
          ));
          if (shape.hasDefault) lines.push(`export default __httpOnly('default');`);
          return lines.join('\n');
        }
      }

      // Pages import route middleware for `@Page({ middlewares })`, so the browser gets a stub.
      if (isMiddlewareModulePath(shaped)) {
        const program = parsedModule() ?? { body: [] };
        return middlewareClientStub(namedExportsOf(program), moduleLabelFromId(cleanId), hasDefaultExport(program));
      }
      if (isServerModulePath(shaped)) {
        const program = parsedModule() ?? { body: [] };
        const label = moduleLabelFromId(cleanId);
        return serverOnlyStub(namedExportsOf(program), label) +
          (hasDefaultExport(program) ? `export default stub('default');\n` : '');
      }

      if (/(^|\/)src\/(?:plugins\/[^/]+\/)?config\/[^/]+\.(?:[cm]?[jt]s|[jt]sx)$/.test(shaped)) {
        return `export default {};\n`;
      }

      if (/(^|\/)src\/auth\.(?:[cm]?[jt]s|[jt]sx)$/.test(shaped)) {
        const authProgram = parsedModule();
        if (authProgram?.body.some((statement: any) => statement.type === 'ExportAllDeclaration' && statement.exportKind !== 'type')) {
          throw new Error(`[Cossack Security] ${cleanId}: replace \`export *\` with named exports. The browser build replaces each export of this module.`);
        }
        return authClientStub(authProgram ? namedExportsOf(authProgram) : []);
      }

      const moduleProgram = parsedModule();
      if (moduleProgram && isServerOnlyProgram(moduleProgram)) {
        // transform() removes the server code first. A stub here deletes the component.
        let component = false;
        try {
          component = frameworkClasses(moduleProgram, importedBasesOf(moduleProgram, discoveryOptions(cleanId))).size > 0;
        } catch { }
        if (!component) return serverOnlyStub(namedExportsOf(moduleProgram), moduleLabelFromId(cleanId));
      }
      // transform() handles only `.ts` and `.mts`, so fail the build for other files.
      if (moduleProgram && !shouldProcessFile(id) && isProjectModule(cleanId)) {
        let classes: Set<any> | undefined;
        try { classes = frameworkClasses(moduleProgram, importedBasesOf(moduleProgram, discoveryOptions(cleanId))); }
        catch { }
        if (classes?.size) {
          throw new Error(`[Cossack Security] ${cleanId}: framework classes must be written in .ts or .mts modules. ` +
            'The client build strips server code from those files only. Rename the module.');
        }
      }
      if (moduleProgram && source && shouldProcessFile(id)) loadedPrograms.set(id, { source, program: moduleProgram });
    },

    transform(code, id) {
      const isClientEnvironment = this.environment?.name === 'client';
      if (!shouldProcessFile(id)) {
        return { code, map: null };
      }
      const original = code;
      const loaded = isClientEnvironment ? loadedPrograms.get(id) : undefined;
      if (loaded) loadedPrograms.delete(id);
      let module = new ParsedModule(code, loaded?.source === code ? loaded.program : undefined)
        .discover(discoveryOptions(id));

      if (!isClientEnvironment && module.program) refuseEndpointMistake(module.program, code, id.split(/[?#]/)[0]!, applicationPath(id.split(/[?#]/)[0]!));
      refuseRemovedMethods(module, id);
      refuseUndecoratedHandlers(module, id);

      const resources: ResourceSource[] = [];
      if (code.includes('server$')) {
        module = module.with(expandServerResources(module.code, module.program, id, resources, projectRoot, module.imported, moduleKey(id)));
      }

      if (!isClientEnvironment) {
        if (module.code === original) return { code: original, map: null };
        return { code: module.code, map: lineSourceMap(id, original, module.code, resources) };
      }

      // A page is loaded with import(), so the bundler keeps all its exports.
      const onExport = isPageModulePath(applicationPath(id.split('?')[0])) ? (name: string) => this.warn(
        `[Cossack Security] ${id}: only server code uses the export ${name}, but the browser gets it because it is exported. ` +
        `Remove \`export\`, or move ${name} to src/server/.`) : undefined;
      const stripped = stripClientClasses(module, id, isClientSafeMethod, BUILTIN_METHODS, devWarning, onExport);
      const transformed = module.program.body.some(isRuntimeServerOnlyImport)
        ? stripServerOnlyImports(stripped, id)
        : stripped.code;
      // With `map: null` the bundler puts the original server source in the `.map` files.
      if (transformed !== original) return { code: transformed, map: strippedSourceMap(id, transformed) };

      return { code: module.code, map: null };
    },
  };
  const secure = plugin.transform as (this: unknown, code: string, id: string) => { code: string; map: unknown };
  plugin.transform = function (code, id) {
    if (shouldProcessFile(id)) refuseRemovedImports(code, id);
    if (this.environment?.name !== 'client') code = dropClientModuleImports(code, id);
    const result = secure.call(this, code, id);
    return (servedOf(id) && shouldProcessFile(id) ? compileServed(id, result) : result) as ReturnType<typeof compileServed>;
  };
  return plugin;
}

export function strippedSourceMap(id: string, code: string) {
  const lines = code.split('\n').length;
  return {
    version: 3 as const,
    file: id.split('?')[0],
    sources: [id.split('?')[0]],
    sourcesContent: [code],
    names: [] as string[],
    mappings: 'AAAA' + ';AACA'.repeat(lines - 1),
  };
}

function isRuntimeServerOnlyImport(statement: any): boolean {
  return statement.type === 'ImportDeclaration' && statement.importKind !== 'type' &&
    isServerOnlyImportSource(String(statement.source?.value ?? ''));
}

function isServerOnlyImportSource(source: string): boolean {
  return isServerOnlyModuleSource(source);
}

const CMS_SERVER_ENTRIES: ReadonlySet<string> = new Set(['server', 'node', 'cloudflare', 'isolate', 'vite'].map(entry => `@cossackframework/cms/${entry}`));

const TYPE_ONLY_KEYS: ReadonlySet<string> = new Set([
  'typeAnnotation', 'typeArguments', 'typeParameters', 'returnType',
  'superTypeArguments', 'superTypeParameters', 'implements',
]);

const RUNTIME_TS_NODES: ReadonlySet<string> = new Set([
  'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSInstantiationExpression',
  'TSTypeAssertion', 'TSEnumDeclaration', 'TSEnumBody', 'TSEnumMember', 'TSModuleDeclaration',
  'TSModuleBlock', 'TSParameterProperty', 'TSExportAssignment', 'TSImportEqualsDeclaration',
  'TSExternalModuleReference',
]);

/** Fails the build when browser code still uses a server-only import. */
export function stripClientServerOnlyImports(code: string, id: string): string {
  return stripServerOnlyImports(new ParsedModule(code), id);
}

function stripServerOnlyImports(module: ParsedModule, id: string): string {
  const { code, program } = module;
  if (!program) throw new Error(`[Cossack Security] Could not validate server-only imports in ${id}.`);

  const candidates: Array<{ node: any; source: string; bindings: string[]; replacement: string }> = [];
  for (const statement of program.body ?? []) {
    if (!isRuntimeServerOnlyImport(statement)) continue;
    const source = String(statement.source.value);
    // Page decorators call createAuthorizer() in the browser too.
    const safeSpecifiers = (statement.specifiers ?? []).filter((specifier: any) =>
      source === '@cossackframework/auth' &&
      specifier.type === 'ImportSpecifier' &&
      (specifier.imported?.name ?? specifier.imported?.value) === 'createAuthorizer',
    );
    candidates.push({
      node: statement,
      source,
      bindings: (statement.specifiers ?? [])
        .filter((specifier: any) => !safeSpecifiers.includes(specifier) && specifier.importKind !== 'type')
        .map((specifier: any) => specifier.local?.name).filter(Boolean),
      replacement: safeSpecifiers.length
        ? `import { ${safeSpecifiers.map((specifier: any) => code.slice(specifier.start, specifier.end)).join(', ')} } from ${JSON.stringify(source)};`
        : '',
    });
  }
  if (!candidates.length) return code;

  const referenced = new Set<string>();
  const visit = (node: any, parent?: any, parentKey?: string) => {
    if (!node || typeof node.type !== 'string' || node.type === 'ImportDeclaration') return;
    if (node.type.startsWith('TS') && !RUNTIME_TS_NODES.has(node.type)) return;
    if (node.type === 'Identifier') {
      const isStaticKey =
        ((parent?.type === 'MethodDefinition' || parent?.type === 'PropertyDefinition') && parentKey === 'key' && !parent.computed) ||
        (parent?.type === 'MemberExpression' && parentKey === 'property' && !parent.computed) ||
        (parent?.type === 'Property' && parentKey === 'key' && !parent.computed && !parent.shorthand);
      if (!isStaticKey) referenced.add(node.name);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (TYPE_ONLY_KEYS.has(key)) continue;
      if (Array.isArray(value)) value.forEach((child) => visit(child, node, key));
      else if (value && typeof (value as any).type === 'string') visit(value, node, key);
    }
  };
  for (const statement of program.body ?? []) visit(statement);

  for (const candidate of candidates) {
    const leaked = candidate.bindings.filter((binding) => referenced.has(binding));
    if (leaked.length) {
      throw new Error(
        `[Cossack Security] ${id} references server-only import ${JSON.stringify(candidate.source)} ` +
        `from client-safe code (${leaked.join(', ')}). Move the reference into a server$ loader or @Server() method.`,
      );
    }
  }

  let result = code;
  for (const candidate of [...candidates].sort((a, b) => b.node.start - a.node.start)) {
    result = result.slice(0, candidate.node.start) + candidate.replacement + result.slice(candidate.node.end);
  }
  return result;
}

type MacroReplacement = { start: number; end: number; replacement: string };

function stableResourceHash(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

interface ResourceSource {
  className: string;
  method: string;
  resource: string;
  offset: number;
  end: number;
  marker: string;
}

function resourceModuleKey(id: string, root?: string): string {
  const clean = id.split(/[?#]/)[0].replace(/\\/g, '/');
  const absolute = /^(?:[A-Za-z]:)?\//.test(clean);
  if (root && absolute) {
    const base = root.replace(/\\/g, '/').replace(/\/+$/, '');
    return posix.relative(base || '/', clean);
  }
  const src = clean.lastIndexOf('/src/');
  return src >= 0 ? clean.slice(src + 1) : clean.replace(/^\.?\//, '');
}

export function transformServerResources(code: string, id: string, sources?: ResourceSource[], root?: string): string {
  return expandServerResources(code, parseProgram(code), id, sources, root);
}

function expandServerResources(
  code: string,
  program: any | null,
  id: string,
  sources?: ResourceSource[],
  root?: string,
  imported: ImportedBases = NO_IMPORTED_BASES,
  key: string = resourceModuleKey(id, root),
): string {
  if (!program) throw new Error(`[Cossack server$] Could not parse ${id}.`);
  const bindings = new Set<string>();
  for (const statement of program.body ?? []) {
    if (statement.type !== 'ImportDeclaration' || statement.source?.value !== '@cossackframework/core') continue;
    for (const specifier of statement.specifiers ?? []) {
      if (specifier.type === 'ImportSpecifier' && (specifier.imported?.name ?? specifier.imported?.value) === 'server$') {
        bindings.add(specifier.local?.name ?? 'server$');
      }
    }
  }
  if (!bindings.size) return code;

  const replacements: MacroReplacement[] = [];
  let hasGeneratedResources = false;
  const allowedCalls = new Set<number>();
  const selected = frameworkClasses(program, imported);
  for (const cls of findClasses(program)) {
    if (!selected.has(cls)) continue;
    const className = classNameOf(program, cls) ?? 'Anonymous';
    let inlineOrdinal = 0;
    const generated: string[] = [];
    const fields: string[] = [];

    const compileCall = (call: any, name: string): string => {
      if (call.arguments?.length < 1 || call.arguments.length > 2) {
        throw new Error(`[Cossack server$] ${id}: ${name} expects a loader and one optional options object.`);
      }
      const loader = call.arguments[0];
      allowedCalls.add(call.start);
      if (loader.type !== 'ArrowFunctionExpression' && loader.type !== 'FunctionExpression') {
        throw new Error(`[Cossack server$] ${id}: ${name} loader must be an inline function.`);
      }
      if (loader.generator) throw new Error(`[Cossack server$] ${id}: ${name} loader must return data; use @Server for generators.`);
      const options = call.arguments[1] ? sourceSlice(code, call.arguments[1]) : '{}';
      const method = `__cossack_server_resource_${stableResourceHash(`${key}:${className}:${name}`)}`;
      const args = (loader.params ?? []).map((p: any) => sourceSlice(code, p)).join(', ');
      const body = loader.body.type === 'BlockStatement'
        ? sourceSlice(code, loader.body)
        : `{ return ${sourceSlice(code, loader.body)}; }`;
      const head = `async ${method}(${args}) { return this.__serverResourceResult(${JSON.stringify(name)}, await (async () => `;
      generated.push(`\n    @__CossackServerResource({ serverResource: true })\n    ${head}${body})()); }\n`);
      sources?.push({ className, method, resource: name, offset: loader.body.start, end: loader.body.end,
        marker: loader.body.type === 'BlockStatement' ? head : `${head}{ return ` });
      hasGeneratedResources = true;
      return `this.__serverResource(${JSON.stringify(name)}, this.${method}.bind(this), ${options})`;
    };

    for (const member of cls.body?.body ?? []) {
      if (member.type === 'PropertyDefinition' && member.value?.type === 'CallExpression' &&
          member.value.callee?.type === 'Identifier' && bindings.has(member.value.callee.name)) {
        const name = memberKeyName(member.key);
        if (!name) throw new Error(`[Cossack server$] ${id}: resource fields require a static name.`);
        const optionsNode = member.value.arguments?.[1];
        const hasInitial = optionsNode?.type === 'ObjectExpression' && (optionsNode.properties ?? []).some((p: any) =>
          !p.computed && (p.key?.name ?? p.key?.value) === 'initial');
        if (!hasInitial) throw new Error(`[Cossack server$] ${id}: class field "${name}" requires { initial }.`);
        fields.push(name);
        const expression = compileCall(member.value, name);
        const type = member.typeAnnotation ? sourceSlice(code, member.typeAnnotation) : '';
        replacements.push({ start: member.start, end: member.end, replacement: `get ${sourceSlice(code, member.key)}()${type} { return ${expression}; }` });
      }
    }

    const render = (cls.body?.body ?? []).find((m: any) => m.type === 'MethodDefinition' && memberKeyName(m.key) === 'render');
    const visitRender = (node: any) => {
      if (!node || typeof node.type !== 'string') return;
      if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && bindings.has(node.callee.name)) {
        const name = `render:${inlineOrdinal++}`;
        replacements.push({ start: node.start, end: node.end, replacement: compileCall(node, name) });
        return;
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(visitRender);
        else if (value && typeof (value as any).type === 'string') visitRender(value);
      }
    };
    if (render) visitRender(render.value.body);

    if (fields.length) {
      if ((cls.body?.body ?? []).some((member: any) => memberKeyName(member.key) === '__cossackResourceFields')) {
        throw new Error(`[Cossack server$] ${id}: __cossackResourceFields is reserved for the resource compiler.`);
      }
      generated.push(`\n    static readonly __cossackResourceFields = ${JSON.stringify(fields)};\n`);
    }
    if (generated.length) replacements.push({ start: cls.body.end - 1, end: cls.body.end - 1, replacement: generated.join('') });
  }
  // A macro call left here sends its loader to the browser.
  const scan = (node: any) => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && bindings.has(node.callee.name) && !allowedCalls.has(node.start)) {
      throw new Error(`[Cossack server$] ${id}: server$ is only valid as a class-field initializer or a direct call inside render() of a component class.`);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(scan);
      else if (value && typeof (value as any).type === 'string') scan(value);
    }
  };
  for (const statement of program.body ?? []) {
    if (statement.type !== 'ImportDeclaration') scan(statement);
  }
  let result = code;
  for (const item of replacements.sort((a, b) => b.start - a.start)) result = result.slice(0, item.start) + item.replacement + result.slice(item.end);
  if (hasGeneratedResources) {
    result = `import { Server as __CossackServerResource } from '@cossackframework/core';\n${result}`;
  }
  return result;
}

function parseProgram(code: string): any | null {
  try {
    const result = parseSync('cossack-security.ts', code, { lang: 'ts' });
    if (result.errors && result.errors.length > 0) return null;
    return result.program;
  } catch {
    return null;
  }
}

class ParsedModule {
  #program: any | null | undefined;

  constructor(readonly code: string, program?: any | null, readonly imported: ImportedBases = NO_IMPORTED_BASES) {
    this.#program = program;
  }

  get program(): any | null {
    if (this.#program === undefined) this.#program = parseProgram(this.code);
    return this.#program;
  }

  with(code: string): ParsedModule {
    return code === this.code ? this : new ParsedModule(code, undefined, this.imported);
  }

  discover(options: ClassDiscoveryOptions): ParsedModule {
    const program = this.program;
    return program ? new ParsedModule(this.code, program, importedBasesOf(program, options)) : this;
  }
}

const SCRIPT_MODULE_PATH = /\.(?:[cm]?[jt]s|[jt]sx)$/;

function isScriptModulePath(cleanId: string): boolean {
  return SCRIPT_MODULE_PATH.test(cleanId);
}

export function isClientOnlyModuleId(id: string): boolean {
  const cleanId = id.split('?')[0].split('#')[0];
  return /(?:^|[/\\])[^/\\]+\.client\.m?ts$/.test(cleanId);
}

function isPageModulePath(path: string): boolean {
  return /(?:^|[/\\])src[/\\](?:plugins[/\\][^/\\]+[/\\])?pages[/\\].+\.m?ts$/.test(path);
}

export function isMiddlewareModulePath(path: string): boolean {
  return /(?:^|\/)src\/(?:plugins\/[^/]+\/)?middlewares(?:\/.+)?\.(?:[cm]?[jt]s|[jt]sx)$/.test(path.replace(/\\/g, '/'));
}

export function isServerModulePath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  return /(?:^|\/)src\/(?:plugins\/[^/]+\/)?(?:server|jobs|schedules|notifications)\/.+\.(?:[cm]?[jt]s|[jt]sx)$/.test(normalized) ||
    /(?:^|\/)src\/(?:.+\/)?[^/]+\.server\.(?:[cm]?[jt]s|[jt]sx)$/.test(normalized);
}

export function middlewareClientStub(namedExports: string[], moduleName: string, hasDefault = false): string {
  const header =
    `// [cossack-security] ${commentText(moduleName)} is middleware: it runs on the server only — stubbed on the client.\n` +
    `const inert = (name) => new Proxy(function () {}, {\n` +
    `  apply: () => inert(name + '()'),\n` +
    `  get: (_, key) => key === 'then' ? undefined : key === Symbol.toPrimitive || key === 'toString' ? () => '[server middleware ' + name + ']' : inert(name + '.' + String(key)),\n` +
    `});\n`;
  return header + namedExports.map((name, index) => stubExport(name, `inert(${jsString(`${moduleName}.${name}`)})`, index)).join('') +
    (hasDefault ? `export default inert(${jsString(`${moduleName}.default`)});\n` : '');
}

function hasDefaultExport(program: any): boolean {
  return (program.body ?? []).some((statement: any) => statement.type === 'ExportDefaultDeclaration' ||
    (statement.type === 'ExportNamedDeclaration' && statement.exportKind !== 'type' && (statement.specifiers ?? []).some((specifier: any) =>
      (specifier.exported?.name ?? specifier.exported?.value) === 'default')));
}

const CLIENT_MODULE_SPECIFIER = /\.client(?:\.m?[jt]s)?$/;

/** A server build must not contain `.client` modules, so their dynamic imports reject. */
export function dropClientModuleImports(code: string, id: string): string {
  const cleanId = id.split('?')[0].split('#')[0];
  if (id.startsWith('\0') || !isScriptModulePath(cleanId) || !code.includes('.client') || !/\bimport\s*\(/.test(code)) return code;
  const program = parseProgram(code);
  if (!program) return code;
  const ranges: Array<{ start: number; end: number; specifier: string }> = [];
  const visit = (node: any): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node.type === 'ImportExpression') {
      const source = node.source;
      const specifier = source?.type === 'Literal' && typeof source.value === 'string' ? source.value
        : source?.type === 'TemplateLiteral' && source.expressions.length === 0 ? source.quasis[0]?.value?.cooked : undefined;
      if (typeof specifier === 'string' && CLIENT_MODULE_SPECIFIER.test(specifier)) {
        ranges.push({ start: node.start, end: node.end, specifier });
        return;
      }
    }
    for (const key in node) {
      if (key !== 'parent' && key !== 'loc' && key !== 'range') visit(node[key]);
    }
  };
  visit(program.body);
  if (!ranges.length) return code;
  let out = code;
  for (const range of ranges.sort((a, b) => b.start - a.start)) {
    const message = `[Cossack] ${range.specifier} is a browser-only module (.client) and does not load on the server.`;
    out = `${out.slice(0, range.start)}Promise.reject(new Error(${JSON.stringify(message)}))${out.slice(range.end)}`;
  }
  return out;
}

type ClientOnlyExports = { named: string[]; hasDefault: boolean };

function jsString(value: string): string {
  const inner = JSON.stringify(value).slice(1, -1)
    .replace(/\\(.)|'/g, (match, escaped: string | undefined) =>
      escaped === undefined ? "\\'" : escaped === '"' ? '"' : match);
  return `'${inner}'`;
}

function commentText(text: string): string {
  return text.replace(/[\r\n\u2028\u2029]/g, ' ');
}

const IDENTIFIER_NAME = /^[A-Za-z_$][\w$]*$/;

function stubExport(name: string, value: string, index: number): string {
  if (IDENTIFIER_NAME.test(name)) return `export const ${name} = ${value};\n`;
  const local = `__cossack_stub_${index}`;
  return `const ${local} = ${value};\nexport { ${local} as ${jsString(name)} };\n`;
}

export function generateClientOnlyServerStub(id: string, moduleName = moduleLabelFromId(id)): string {
  const cleanId = id.split('?')[0].split('#')[0];
  let source: string;
  try {
    source = readFileSync(cleanId, 'utf8');
  } catch {
    throw new Error(`[Cossack Security] Could not read client-only module ${cleanId}.`);
  }
  const exports = readClientOnlyExports(source, cleanId);
  const label = JSON.stringify(moduleName);
  const prelude =
    `// [cossack-security] ${commentText(moduleName)} is client-only — stubbed during SSR.\n` +
    `const __clientOnly = (name) => {\n` +
    `  const fail = () => { throw new Error('[Cossack] Client-only export "' + name + '" from "' + ${label} + '" was accessed during SSR. Use it only in onMount() or an @Client() method.'); };\n` +
    `  return new Proxy(function () {}, { get: fail, set: fail, apply: fail, construct: fail });\n` +
    `};\n`;
  const lines = exports.named.map((name, index) => stubExport(name, `__clientOnly(${JSON.stringify(name)})`, index));
  if (exports.hasDefault) lines.push(`export default __clientOnly('default');\n`);
  return prelude + lines.join('');
}

function readClientOnlyExports(source: string, id: string, kind = 'Client-only module'): ClientOnlyExports {
  const program = parseProgram(source);
  if (!program) throw new Error(`[Cossack Security] Could not parse ${kind.toLowerCase()} ${id}.`);
  return clientOnlyExportsOf(program, id, kind);
}

function clientOnlyExportsOf(program: any, id: string, kind: string): ClientOnlyExports {
  const named = new Set<string>();
  let hasDefault = false;
  for (const stmt of program.body ?? []) {
    if (stmt.type === 'ExportAllDeclaration') {
      if (stmt.exportKind !== 'type') {
        throw new Error(
          `[Cossack Security] ${kind} ${id} uses runtime "export *", ` +
          `whose stub interface cannot be determined locally. Replace it with explicit named exports.`,
        );
      }
      continue;
    }
    if (stmt.type === 'ExportDefaultDeclaration') {
      hasDefault = true;
      continue;
    }
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.exportKind === 'type') continue;
    if (stmt.declaration) collectDeclarationNames(stmt.declaration, named);
    for (const specifier of stmt.specifiers ?? []) {
      if (specifier.exportKind === 'type') continue;
      const exported = specifier.exported;
      const name = exported?.name ?? exported?.value;
      if (name === 'default') hasDefault = true;
      else if (typeof name === 'string') named.add(name);
    }
  }
  return { named: [...named], hasDefault };
}

export function generateServerOnlyStub(id: string, moduleName: string): string {
  return serverOnlyStub(readNamedExports(id), moduleName);
}

function serverOnlyStub(namedExports: string[], moduleName: string): string {
  const header =
    `// [cossack-security] ${commentText(moduleName)} is server-only — stubbed on the client.\n` +
    `const stub = (name) => () => { throw new Error(${jsString(`${moduleName}.`)} + name + ' is server-only and was called on the client. Move the call into a @Server method.'); };\n`;

  if (namedExports.length === 0) {
    return (
      header +
      `// [cossack-security] Could not parse ${commentText(moduleName)} exports — using a throwing Proxy fallback.\n` +
      `export default new Proxy({}, { get: (_, name) => stub(String(name)) });\n`
    );
  }

  const lines = namedExports.map((name, index) => stubExport(name, `stub(${jsString(name)})`, index));
  return header + lines.join('');
}

function authClientStub(namedExports: string[]): string {
  const header =
    `// [cossack-security] src/auth.ts is server-only — stubbed on the client.\n` +
    `const stub = (name) => () => { throw new Error('auth.' + name + ' is server-only and was called on the client. Move the call into a @Server method.'); };\n`;

  if (namedExports.length === 0) {
    const fallbackExports = [
      'auth', 'hashPassword', 'verifyPassword',
      'loginUser', 'registerUser',
      'requestPasswordReset', 'resetPassword',
      'oauth', 'handleOAuthUser',
    ];
    const lines: string[] = [];
    for (const name of fallbackExports) {
      if (name === 'auth') {
        lines.push(`export const auth = { middleware: stub('middleware') };\n`);
      } else {
        lines.push(stubExport(name, `stub(${jsString(name)})`, lines.length));
      }
    }
    return (
      header +
      `// [cossack-security] Could not parse src/auth.ts exports — using a conservative fallback.\n` +
      lines.join('') +
      `export default new Proxy({}, { get: (_, name) => stub(String(name)) });\n`
    );
  }

  const lines: string[] = [];
  for (const [index, name] of namedExports.entries()) {
    if (name === 'auth') {
      lines.push(`export const auth = { middleware: stub('middleware') };\n`);
    } else {
      lines.push(stubExport(name, `stub(${jsString(name)})`, index));
    }
  }
  return header + lines.join('');
}

/** These packages use Node modules or secrets, so the browser gets stubs. */
const SERVER_ONLY_IMPORT_SOURCES = new Set([
  '@cossackframework/database',
  '@cossackframework/framework/session',
  '@cossackframework/auth',
  '@cossackframework/romedb',
  '@romedb/client',
  '@romedb/node',
  ...CMS_SERVER_ENTRIES,
]);

const CLIENT_SAFE_IMPORT_SOURCES = new Set([
  '@cossackframework/romedb/values',
  '@romedb/client/values',
  '@romedb/node/values',
]);

export function readImportSources(id: string): string[] {
  const cleanId = id.split('?')[0].split('#')[0];
  let source: string;
  try {
    source = readFileSync(cleanId, 'utf-8');
  } catch {
    return [];
  }
  const program = parseProgram(source);
  return program ? importSourcesOf(program) : [];
}

function importSourcesOf(program: any): string[] {
  const sources = new Set<string>();
  for (const stmt of program.body ?? []) {
    if (stmt.type === 'ImportDeclaration' && stmt.source?.value) {
      // Type imports disappear when compiled.
      if (stmt.importKind === 'type') continue;
      sources.add(stmt.source.value);
    } else if (stmt.type === 'ExportNamedDeclaration' && stmt.source?.value) {
      if (stmt.exportKind === 'type') continue;
      sources.add(stmt.source.value);
    } else if (stmt.type === 'ExportAllDeclaration' && stmt.source?.value) {
      if (stmt.exportKind === 'type') continue;
      sources.add(stmt.source.value);
    }
  }
  return [...sources];
}

export function isServerOnlyModule(id: string): boolean {
  const cleanId = id.split('?')[0].split('#')[0];
  let source: string;
  try { source = readFileSync(cleanId, 'utf-8'); } catch { return false; }
  const program = parseProgram(source);
  return program ? isServerOnlyProgram(program) : false;
}

function isServerOnlyProgram(program: any): boolean {
  return (program.body ?? []).some((statement: any) => {
    const source = statement.source?.value;
    if (typeof source !== 'string' || !isServerOnlyModuleSource(source)) return false;
    if (statement.type === 'ImportDeclaration') return statement.importKind !== 'type' && !isClientSafeImport(statement);
    if (statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportAllDeclaration') return statement.exportKind !== 'type';
    return false;
  });
}

function isClientSafeImport(statement: any): boolean {
  const values = (statement.specifiers ?? []).filter((specifier: any) => specifier.importKind !== 'type');
  return statement.source?.value === '@cossackframework/auth' && values.length > 0 && values.every((specifier: any) =>
    specifier.type === 'ImportSpecifier' && (specifier.imported?.name ?? specifier.imported?.value) === 'createAuthorizer');
}

// Without `node:`, names such as `events` and `buffer` can be npm packages that run in the browser.
const NODE_ONLY_MODULES: ReadonlySet<string> = new Set(['fs', 'fs/promises', 'child_process', 'cluster', 'crypto', 'dgram', 'dns', 'net', 'tls', 'http2', 'worker_threads']);

function isServerOnlyModuleSource(spec: string): boolean {
  if (NODE_ONLY_MODULES.has(spec)) return true;
  if (spec.startsWith('node:')) return true;
  if (CLIENT_SAFE_IMPORT_SOURCES.has(spec)) return false;
  return [...SERVER_ONLY_IMPORT_SOURCES].some((source) =>
    spec === source || spec.startsWith(`${source}/`),
  );
}

export function moduleLabelFromId(id: string): string {
  const cleanId = id.split('?')[0].split('#')[0];
  const parts = cleanId.replace(/\\/g, '/').split('/src/').pop() || cleanId;
  return parts.replace(/\.m?ts$/, '');
}

function readNamedExports(id: string): string[] {
  const cleanId = id.split('?')[0].split('#')[0];
  let source: string;
  try {
    source = readFileSync(cleanId, 'utf-8');
  } catch {
    return [];
  }
  const program = parseProgram(source);
  return program ? namedExportsOf(program) : [];
}

function namedExportsOf(program: any): string[] {
  const names = new Set<string>();
  for (const stmt of program.body ?? []) {
    switch (stmt.type) {
      case 'ExportNamedDeclaration': {
        if (stmt.exportKind === 'type') break;
        if (stmt.declaration) {
          collectDeclarationNames(stmt.declaration, names);
        }
        for (const spec of stmt.specifiers ?? []) {
          if (spec.exportKind === 'type') continue;
          const exported = spec.exported?.type === 'Identifier' ? spec.exported.name
            : typeof spec.exported?.value === 'string' ? spec.exported.value : undefined;
          if (exported !== undefined && exported !== 'default') names.add(exported);
        }
        break;
      }
      case 'ExportAllDeclaration': {
        break;
      }
      default:
        break;
    }
  }
  return [...names];
}

function collectDeclarationNames(decl: any, names: Set<string>): void {
  if (!decl) return;
  switch (decl.type) {
    case 'VariableDeclaration':
      for (const d of decl.declarations ?? []) {
        addBindingName(d.id, names);
      }
      break;
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
    case 'TSEnumDeclaration':
      if (decl.id?.type === 'Identifier') names.add(decl.id.name);
      break;
    default:
      break;
  }
}

function addBindingName(pattern: any, names: Set<string>): void {
  if (!pattern) return;
  if (pattern.type === 'Identifier') {
    names.add(pattern.name);
  } else if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties ?? []) {
      if (prop.type === 'Property') addBindingName(prop.value, names);
      else if (prop.type === 'RestElement') addBindingName(prop.argument, names);
    }
  } else if (pattern.type === 'ArrayPattern') {
    for (const el of pattern.elements ?? []) addBindingName(el, names);
  } else if (pattern.type === 'RestElement') {
    addBindingName(pattern.argument, names);
  }
}

function isClassNode(node: any): boolean {
  return node?.type === 'ClassDeclaration' || node?.type === 'ClassExpression';
}

interface ClassIndex {
  outer: any[];
  nested: any[];
  bindingNames: WeakMap<any, string>;
  localBases: Set<any>;
}

const classIndexes = new WeakMap<any, ClassIndex>();

function isFunctionNode(node: any): boolean {
  return ['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(node?.type);
}

function localBindingNames(fn: any, outer: ReadonlySet<string>): Set<string> {
  const names = new Set(outer);
  for (const parameter of fn.params ?? []) addBindingName(parameter, names);
  for (const statement of fn.body?.type === 'BlockStatement' ? fn.body.body : []) {
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        if (!isClassNode(unwrapExpression(declarator.init))) addBindingName(declarator.id, names);
      }
    }
  }
  return names;
}

function classIndex(program: any): ClassIndex {
  const cached = classIndexes.get(program);
  if (cached) return cached;
  const index: ClassIndex = { outer: [], nested: [], bindingNames: new WeakMap(), localBases: new Set() };
  const visit = (node: any, insideClass: boolean, locals: ReadonlySet<string>): void => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
      const init = unwrapExpression(node.init);
      if (isClassNode(init) && !init.id) index.bindingNames.set(init, node.id.name);
    }
    if (isFunctionNode(node)) locals = localBindingNames(node, locals);
    const isClass = isClassNode(node);
    const base = isClass ? unwrapExpression(node.superClass) : undefined;
    if (base?.type === 'Identifier' && locals.has(base.name)) index.localBases.add(node);
    if (isClass) (insideClass ? index.nested : index.outer).push(node);
    for (const key of Object.keys(node)) {
      if (key === 'parent') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const child of value) visit(child, insideClass || isClass, locals);
      } else if (value && typeof value.type === 'string') {
        visit(value, insideClass || isClass, locals);
      }
    }
  };
  for (const statement of program?.body ?? []) visit(statement, false, new Set());
  classIndexes.set(program, index);
  return index;
}

function classNameOf(program: any, cls: any): string | undefined {
  return cls.id?.name ?? classIndex(program).bindingNames.get(cls);
}

function* findClasses(program: any): Generator<any> {
  yield* classIndex(program).outer;
}

const TYPED_DECORATOR_NAMES = new Set(['Server', 'State']);

function unwrapExpression(node: any): any {
  while (node && ['ParenthesizedExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'TSInstantiationExpression'].includes(node.type)) node = node.expression;
  return node;
}

function decoratorCallee(decorator: any): any {
  const expression = unwrapExpression(decorator?.expression);
  return unwrapExpression(expression?.type === 'CallExpression' ? expression.callee : expression);
}

function memberPropertyName(node: any): string | null {
  if (node?.type !== 'MemberExpression') return null;
  if (!node.computed) return node.property?.type === 'Identifier' ? node.property.name : null;
  return node.property?.type === 'Literal' && typeof node.property.value === 'string' ? node.property.value : null;
}

/** Any `x.Server` counts, because a missed one sends server code to the browser. */
function typedMemberDecorator(callee: any): string | null {
  const name = memberPropertyName(unwrapExpression(callee));
  return name && TYPED_DECORATOR_NAMES.has(name) ? name : null;
}

function typedDecoratorBindings(program: any): { aliases: ReadonlyMap<string, string>; namespaces: ReadonlySet<string> } {
  const cached = typedDecoratorBindingSets.get(program);
  if (cached) return cached;
  const factories = new Set<string>(), coreNamespaces = new Set<string>();
  const aliases = new Map<string, string>(), namespaces = new Set<string>();
  for (const node of program.body ?? []) {
    if (node.type !== 'ImportDeclaration' || node.importKind === 'type') continue;
    const fromCore = node.source?.value === '@cossackframework/core';
    for (const specifier of node.specifiers ?? []) {
      if (specifier.importKind === 'type') continue;
      const imported = specifier.imported?.name ?? specifier.imported?.value;
      if (TYPED_DECORATOR_NAMES.has(imported)) aliases.set(specifier.local.name, imported);
      if (!fromCore) continue;
      if (imported === 'createTypedDecorators') factories.add(specifier.local.name);
      if (specifier.type === 'ImportNamespaceSpecifier') coreNamespaces.add(specifier.local.name);
    }
  }
  const factoryCall = (node: any) => node?.type === 'CallExpression' && (
    node.callee?.type === 'Identifier' && factories.has(node.callee.name) ||
    node.callee?.type === 'MemberExpression' && !node.callee.computed &&
      coreNamespaces.has(node.callee.object?.name) && node.callee.property?.name === 'createTypedDecorators'
  );
  for (const statement of program.body ?? []) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration') continue;
    for (const binding of declaration.declarations) {
      const init = unwrapExpression(binding.init);
      if (factoryCall(init) && binding.id.type === 'Identifier') namespaces.add(binding.id.name);
      if (binding.id.type === 'ObjectPattern' && init) {
        for (const property of binding.id.properties) {
          const name = !property.computed && memberKeyName(property.key);
          const value = property.value?.type === 'AssignmentPattern' ? property.value.left : property.value;
          if (property.type === 'Property' && typeof name === 'string' && TYPED_DECORATOR_NAMES.has(name) && value?.type === 'Identifier') aliases.set(value.name, name);
        }
      } else if (binding.id.type === 'Identifier') {
        const name = typedMemberDecorator(init);
        if (name) aliases.set(binding.id.name, name);
      }
    }
  }
  const result = { aliases, namespaces };
  typedDecoratorBindingSets.set(program, result);
  return result;
}

const typedDecoratorBindingSets = new WeakMap<any, { aliases: ReadonlyMap<string, string>; namespaces: ReadonlySet<string> }>();

const FRAMEWORK_BASE_NAMES: ReadonlySet<string> = new Set(['Cossack', 'CossackElement', 'CossackService']);
const FRAMEWORK_CLASS_DECORATOR_NAMES: ReadonlySet<string> = new Set(['Page', 'Component', 'Service']);

export interface SecurityResolveAlias {
  find: string | RegExp;
  replacement: string;
}

export interface ClassDiscoveryOptions {
  file?: string;
  root?: string;
  aliases?: readonly SecurityResolveAlias[];
}

interface ImportedBases {
  framework: ReadonlySet<string>;
  unknown: ReadonlyMap<string, string>;
}

const NO_IMPORTED_BASES: ImportedBases = Object.freeze({ framework: new Set<string>(), unknown: new Map<string, string>() });

interface FrameworkClassSelection {
  selected: Set<any>;
  hidden?: any;
  unknown: Map<any, string>;
}

const frameworkClassSets = new WeakMap<any, { imported: ImportedBases; selection: FrameworkClassSelection }>();

function frameworkClasses(program: any, imported: ImportedBases = NO_IMPORTED_BASES): Set<any> {
  return frameworkClassSelection(program, imported).selected;
}

/** The browser build cannot strip a framework class inside a member of another class. */
function assertNoHiddenFrameworkClass(program: any, imported: ImportedBases): void {
  const { hidden } = frameworkClassSelection(program, imported);
  if (hidden) {
    throw new Error(`[Cossack Security] Framework class ${classNameOf(program, hidden) ?? '(anonymous)'} is declared inside another class. Move it to module scope so its server-only members can be stripped.`);
  }
}

function expressionReferences(node: any, names = new Set<string>()): Set<string> {
  node = unwrapExpression(node);
  if (!node || typeof node.type !== 'string' || node.type.startsWith('TS')) return names;
  if (node.type === 'Identifier') {
    names.add(node.name);
    return names;
  }
  if (node.type === 'MemberExpression') {
    const object = unwrapExpression(node.object);
    const property = memberPropertyName(node);
    if (object?.type === 'Identifier' && property) names.add(`${object.name}.${property}`);
    expressionReferences(node.object, names);
    if (node.computed) expressionReferences(node.property, names);
    return names;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent' || key === 'typeAnnotation' || key === 'typeArguments' || key === 'typeParameters') continue;
    if (Array.isArray(value)) value.forEach(child => expressionReferences(child, names));
    else if (value && typeof (value as any).type === 'string') expressionReferences(value, names);
  }
  return names;
}

function frameworkClassSelection(program: any, imported: ImportedBases = NO_IMPORTED_BASES): FrameworkClassSelection {
  const cached = frameworkClassSets.get(program);
  if (cached?.imported === imported) return cached.selection;
  const bases = new Set(FRAMEWORK_BASE_NAMES);
  const decorators = new Set(FRAMEWORK_CLASS_DECORATOR_NAMES);
  const serverDecorators = new Set(['Server']);
  const namespaces = new Set<string>();
  for (const node of program.body ?? []) {
    if (node.type !== 'ImportDeclaration' || node.importKind === 'type') continue;
    const fromFramework = String(node.source?.value).startsWith('@cossackframework/');
    for (const specifier of node.specifiers ?? []) {
      if (specifier.importKind === 'type') continue;
      const importedName = specifier.imported?.name ?? specifier.imported?.value;
      if (FRAMEWORK_CLASS_DECORATOR_NAMES.has(importedName)) decorators.add(specifier.local.name);
      if (!fromFramework) continue;
      if (specifier.type === 'ImportNamespaceSpecifier') namespaces.add(specifier.local.name);
      if (FRAMEWORK_BASE_NAMES.has(importedName)) bases.add(specifier.local.name);
      if (serverDecorators.has(importedName)) serverDecorators.add(specifier.local.name);
    }
  }
  const typed = typedDecoratorBindings(program);
  for (const [alias, name] of typed.aliases) if (name === 'Server') serverDecorators.add(alias);
  typed.namespaces.forEach(name => namespaces.add(name));
  imported.framework.forEach(name => bases.add(name));
  const matches = (node: any, names: Set<string>) =>
    node?.type === 'Identifier' ? names.has(node.name) :
    node?.type === 'MemberExpression' && !node.computed &&
      namespaces.has(node.object?.name) && names.has(node.property?.name);
  const isServerDecorator = (decorator: any) => {
    const callee = decoratorCallee(decorator);
    return matches(callee, serverDecorators) || typedMemberDecorator(callee) === 'Server';
  };
  const isFrameworkDecorator = (decorator: any) => {
    const callee = decoratorCallee(decorator);
    const member = memberPropertyName(callee);
    return matches(callee, decorators) || (member !== null && FRAMEWORK_CLASS_DECORATOR_NAMES.has(member));
  };
  const extendsFramework = (cls: any) => {
    for (const reference of expressionReferences(cls.superClass)) {
      if (bases.has(reference)) return true;
      const [namespace, member] = reference.split('.');
      if (member && namespaces.has(namespace) && bases.has(member)) return true;
    }
    return false;
  };
  const isFramework = (cls: any) =>
    extendsFramework(cls) ||
    (cls.decorators ?? []).some(isFrameworkDecorator) ||
    (cls.body?.body ?? []).some((member: any) => (member.decorators ?? []).some(isServerDecorator));
  const selected = new Set<any>();
  const { outer, nested } = classIndex(program);
  let changed = true;
  while (changed) {
    changed = false;
    for (const cls of outer) {
      if (selected.has(cls) || !isFramework(cls)) continue;
      selected.add(cls);
      const name = classNameOf(program, cls);
      if (name) bases.add(name);
      changed = true;
    }
  }

  const outerByName = new Map<string, any>();
  for (const cls of outer) {
    const name = classNameOf(program, cls);
    if (name) outerByName.set(name, cls);
  }
  const computedBindings = new Set<string>();
  for (const statement of program.body ?? []) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration') continue;
    for (const declarator of declaration.declarations) {
      const init = unwrapExpression(declarator.init);
      if (init && !isClassNode(init)) addBindingName(declarator.id, computedBindings);
    }
  }
  const importsFramework = (program.body ?? []).some((node: any) => node.type === 'ImportDeclaration' &&
    String(node.source?.value).startsWith('@cossackframework/'));
  const { localBases } = classIndex(program);
  const unknown = new Map<any, string>();
  changed = true;
  while (changed) {
    changed = false;
    for (const cls of outer) {
      if (selected.has(cls) || unknown.has(cls) || !cls.superClass) continue;
      const superClass = unwrapExpression(cls.superClass);
      let reason: string | undefined;
      for (const reference of expressionReferences(superClass)) {
        reason = imported.unknown.get(reference);
        if (!reason && unknown.has(outerByName.get(reference))) reason = `${reference} extends a base that cannot be classified`;
        if (!reason && computedBindings.has(reference)) reason = `${reference} is a value computed at runtime`;
        if (reason) break;
      }
      if (localBases.has(cls) && importsFramework) reason ??= `${superClass.name} is a parameter or a local variable of a function`;
      if (!reason && superClass.type !== 'Identifier' && superClass.type !== 'MemberExpression') {
        reason = 'the base class is computed by an expression';
      }
      if (reason) {
        unknown.set(cls, reason);
        changed = true;
      }
    }
  }
  const selection = { selected, hidden: nested.find(isFramework), unknown };
  frameworkClassSets.set(program, { imported, selection });
  return selection;
}

function superclassReferences(program: any): Set<string> {
  const references = new Set<string>();
  const { outer, nested } = classIndex(program);
  for (const cls of [...outer, ...nested]) expressionReferences(cls.superClass, references);
  return references;
}

function runtimeImportBindings(program: any): Map<string, { source: string; imported: string }> {
  const bindings = new Map<string, { source: string; imported: string }>();
  for (const node of program.body ?? []) {
    if (node.type !== 'ImportDeclaration' || node.importKind === 'type') continue;
    const source = String(node.source?.value);
    for (const specifier of node.specifiers ?? []) {
      if (specifier.importKind === 'type' || !specifier.local?.name) continue;
      const importedName = specifier.type === 'ImportNamespaceSpecifier' ? '*'
        : specifier.type === 'ImportDefaultSpecifier' ? 'default'
          : specifier.imported?.name ?? specifier.imported?.value;
      if (importedName) bindings.set(specifier.local.name, { source, imported: importedName });
    }
  }
  return bindings;
}

type BaseKind = 'framework' | 'plain' | 'unknown';
const IMPORTED_BASE_DEPTH = 8;
const SCRIPT_EXTENSIONS = ['.ts', '.mts', '.tsx', '.js', '.mjs', '.jsx'];
const parsedBaseModules = new Map<string, { source: string; program: any | null }>();

function readBaseModule(file: string): any | null {
  let source: string;
  try { source = readFileSync(file, 'utf8'); } catch { return null; }
  const cached = parsedBaseModules.get(file);
  if (cached?.source === source) return cached.program;
  const program = parseProgram(source);
  parsedBaseModules.set(file, { source, program });
  return program;
}

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

function installedPackage(specifier: string, options: ClassDiscoveryOptions): 'package' | 'framework-package' | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(specifier) || isBuiltin(specifier)) return 'package';
  const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
  let directory = options.file && isAbsolute(options.file) ? dirname(options.file) : options.root;
  while (directory) {
    const manifest = join(directory, 'node_modules', name, 'package.json');
    if (isFile(manifest)) {
      let dependencies: Record<string, string> = {};
      try {
        const { dependencies: direct, peerDependencies: peer } = JSON.parse(readFileSync(manifest, 'utf8'));
        dependencies = { ...direct, ...peer };
      } catch { }
      return '@cossackframework/core' in dependencies ? 'framework-package' : 'package';
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
}

function packageImport(specifier: string, options: ClassDiscoveryOptions): string | null {
  let directory = options.file && isAbsolute(options.file) ? dirname(options.file) : options.root;
  while (directory) {
    if (isFile(join(directory, 'package.json'))) {
      let imports: unknown;
      try { imports = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).imports; } catch { return null; }
      if (!imports || typeof imports !== 'object') return null;
      for (const [key, value] of Object.entries(imports as Record<string, unknown>)) {
        if (typeof value !== 'string') continue;
        if (key === specifier) return join(directory, value);
        const [head, tail, ...more] = key.split('*');
        if (tail === undefined || more.length || !specifier.startsWith(head!) || !specifier.endsWith(tail) || specifier.length < key.length) continue;
        return join(directory, value.replace('*', specifier.slice(head!.length, specifier.length - tail.length)));
      }
      return null;
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
}

function resolveBaseModule(specifier: string, options: ClassDiscoveryOptions): string | 'package' | null {
  let target = specifier;
  for (const alias of options.aliases ?? []) {
    if (typeof alias.find === 'string') {
      if (target !== alias.find && !target.startsWith(`${alias.find}/`)) continue;
      target = alias.replacement + target.slice(alias.find.length);
    } else {
      if (!alias.find.test(target)) continue;
      target = target.replace(alias.find, alias.replacement);
    }
    break;
  }
  if (target.startsWith('#')) target = packageImport(target, options) ?? target;
  const relative = target.startsWith('./') || target.startsWith('../');
  if (!relative && !isAbsolute(target)) return installedPackage(target, options);
  if (relative && (!options.file || !isAbsolute(options.file))) return null;
  const roots = relative ? [resolvePath(dirname(options.file!), target)]
    : options.root && !target.startsWith(options.root) ? [target, join(options.root, target)] : [target];
  for (const base of roots) {
    const candidates = [base];
    const extension = SCRIPT_EXTENSIONS.find(ext => base.endsWith(ext));
    if (extension === '.js') candidates.push(`${base.slice(0, -3)}.ts`);
    if (extension === '.jsx') candidates.push(`${base.slice(0, -4)}.tsx`);
    if (extension === '.mjs') candidates.push(`${base.slice(0, -4)}.mts`);
    if (!extension) {
      for (const ext of SCRIPT_EXTENSIONS) candidates.push(base + ext);
      for (const ext of SCRIPT_EXTENSIONS) candidates.push(join(base, `index${ext}`));
    }
    const found = candidates.find(isFile);
    if (found) return found;
  }
  return null;
}

function classifyImportedBase(
  source: string,
  importedName: string,
  options: ClassDiscoveryOptions,
  depth: number,
  seen: Set<string>,
): BaseKind {
  if (source === '@cossackframework/ui' || source.startsWith('@cossackframework/ui/')) return 'framework';
  if (source.startsWith('@cossackframework/')) return FRAMEWORK_BASE_NAMES.has(importedName) ? 'framework' : 'plain';
  const file = resolveBaseModule(source, options);
  if (file === 'package') return 'plain';
  if (file === 'framework-package') return 'unknown';
  if (!file || importedName === '*') return 'unknown';
  return classifyModuleExport(file, importedName, options, depth + 1, seen) ?? 'unknown';
}

function classifyModuleExport(
  file: string,
  name: string,
  options: ClassDiscoveryOptions,
  depth: number,
  seen: Set<string>,
): BaseKind | null {
  const key = `${file}#${name}`;
  if (depth > IMPORTED_BASE_DEPTH || seen.has(key)) return 'unknown';
  seen.add(key);
  const program = readBaseModule(file);
  if (!program) return 'unknown';
  const moduleOptions: ClassDiscoveryOptions = { ...options, file };
  const classKind = (cls: any): BaseKind => {
    const selection = frameworkClassSelection(program, importedBasesOf(program, moduleOptions, depth, seen));
    return selection.selected.has(cls) ? 'framework' : selection.unknown.has(cls) ? 'unknown' : 'plain';
  };
  const localKind = (local: string): BaseKind => {
    const cls = classIndex(program).outer.find((candidate: any) => classNameOf(program, candidate) === local);
    if (cls) return classKind(cls);
    const binding = runtimeImportBindings(program).get(local);
    if (binding) return classifyImportedBase(binding.source, binding.imported, moduleOptions, depth, seen);
    return 'unknown';
  };
  const stars: string[] = [];
  for (const statement of program.body ?? []) {
    if (statement.type === 'ExportDefaultDeclaration') {
      if (name !== 'default') continue;
      const declaration = unwrapExpression(statement.declaration);
      if (isClassNode(declaration)) return classKind(declaration);
      if (declaration?.type === 'Identifier') return localKind(declaration.name);
      return 'unknown';
    }
    if (statement.type === 'ExportAllDeclaration') {
      if (!statement.exported) stars.push(String(statement.source?.value));
      else if ((statement.exported.name ?? statement.exported.value) === name) return 'unknown';
      continue;
    }
    if (statement.type !== 'ExportNamedDeclaration' || statement.exportKind === 'type') continue;
    const declaration = statement.declaration;
    if (declaration?.type === 'ClassDeclaration' && declaration.id?.name === name) return classKind(declaration);
    if (declaration?.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) {
        if (declarator.id?.type !== 'Identifier' || declarator.id.name !== name) continue;
        const init = unwrapExpression(declarator.init);
        return isClassNode(init) ? classKind(init) : 'unknown';
      }
    }
    if (declaration?.id?.name === name) return 'unknown';
    for (const specifier of statement.specifiers ?? []) {
      if (specifier.exportKind === 'type' || (specifier.exported?.name ?? specifier.exported?.value) !== name) continue;
      const local = specifier.local?.name ?? specifier.local?.value;
      return statement.source
        ? classifyImportedBase(String(statement.source.value), local, moduleOptions, depth, seen)
        : localKind(local);
    }
  }
  for (const star of stars) {
    const target = resolveBaseModule(star, moduleOptions);
    if (target === 'package' || target === 'framework-package' || !target) continue;
    const kind = classifyModuleExport(target, name, options, depth + 1, seen);
    if (kind) return kind;
  }
  return null;
}

function importedBasesOf(
  program: any,
  options: ClassDiscoveryOptions = {},
  depth = 0,
  seen = new Set<string>(),
): ImportedBases {
  const imports = runtimeImportBindings(program);
  const framework = new Set<string>();
  const unknown = new Map<string, string>();
  for (const reference of superclassReferences(program)) {
    const [local, member] = reference.split('.');
    const binding = imports.get(local);
    if (!binding) continue;
    if (member === undefined && binding.imported === '*') continue;
    if (member !== undefined && binding.imported !== '*') {
      unknown.set(reference, `${reference} reads a property of a binding imported from '${binding.source}'`);
      continue;
    }
    const kind = classifyImportedBase(binding.source, member ?? binding.imported, options, depth, new Set(seen));
    if (kind === 'framework') framework.add(reference);
    else if (kind === 'unknown') unknown.set(reference, `${reference} is imported from '${binding.source}', which the build cannot read as a module that exports a class`);
  }
  return framework.size || unknown.size ? { framework, unknown } : NO_IMPORTED_BASES;
}

/** Fails the build: we cannot tell if this class holds server code. */
function assertClassifiableClasses(
  module: ParsedModule,
  id: string,
  isClientSafeMethodFn: typeof isClientSafeMethod,
  builtinMethods: ReadonlySet<string>,
): void {
  const { code, program } = module;
  for (const [cls, reason] of frameworkClassSelection(program, module.imported).unknown) {
    const { methods, preserved } = analyzeClassMethods(cls, code, program, isClientSafeMethodFn, builtinMethods);
    const exposed = methods
      .filter(method => !preserved.has(method.name) && !(method.fieldKind && !method.hasServerDecorator))
      .map(method => method.name);
    if (!exposed.length) continue;
    const name = classNameOf(program, cls) ?? '(anonymous)';
    let base = sourceSlice(code, unwrapExpression(cls.superClass)).replace(/\s+/g, ' ');
    if (base.length > 60) base = `${base.slice(0, 57)}...`;
    throw new Error(
      `[Cossack Security] ${id}: cannot classify class ${name} (extends ${base}): ${reason}. The client build cannot ` +
      `tell whether ${name} is a component, so its methods (${exposed.join(', ')}) would reach the browser unchanged. ` +
      `Decorate ${name} with @Page() or @Component() if it is a component, or mark the methods that run in the ` +
      'browser with @Client(). See docs/client-bundle.md#build-failures-and-class-discovery.',
    );
  }
}

function memberKeyName(key: any): string | null {
  if (!key) return null;
  if (key.type === 'Identifier') return key.name;
  // `#load` and `load` are different members.
  if (key.type === 'PrivateIdentifier') return `#${key.name}`;
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  return null;
}

function sourceSlice(code: string, node: any): string {
  return code.slice(node.start, node.end);
}

const NO_BUILTIN_METHODS: ReadonlySet<string> = new Set();
const SERVER_MEMBER_DECORATOR = /^@(?:Server|__CossackServerResource)\b/;

interface AstMethod {
  member: any;
  isStatic: boolean;
  fieldValueEnd?: number;
  name: string;
  decorators: string[];
  hasServerDecorator: boolean;
  bodyStart: number;
  bodyEnd: number;
  fieldValueStart?: number;
  fieldKind?: 'arrow' | 'function';
  fieldIsAsync?: boolean;
  returnTypeText?: string;
  returnTypeNode?: any;
  returnTypeStart?: number;
  returnTypeEnd?: number;
  isGenerator?: boolean;
  modifierStart?: number;
  modifierEnd?: number;
}

const memberDecoratorNameSets = new WeakMap<any, { aliases: ReadonlyMap<string, string>; namespaces: ReadonlySet<string> }>();

function memberDecoratorNames(program: any): { aliases: ReadonlyMap<string, string>; namespaces: ReadonlySet<string> } {
  const cached = memberDecoratorNameSets.get(program);
  if (cached) return cached;
  const aliases = new Map<string, string>();
  const namespaces = new Set<string>();
  for (const statement of program.body ?? []) {
    if (statement.type !== 'ImportDeclaration' || !String(statement.source?.value).startsWith('@cossackframework/')) continue;
    for (const specifier of statement.specifiers ?? []) {
      if (specifier.imported?.name) aliases.set(specifier.local.name, specifier.imported.name);
      if (specifier.type === 'ImportNamespaceSpecifier') namespaces.add(specifier.local.name);
    }
  }
  const typed = typedDecoratorBindings(program);
  typed.aliases.forEach((name, alias) => aliases.set(alias, name));
  typed.namespaces.forEach(name => namespaces.add(name));
  const result = { aliases, namespaces };
  memberDecoratorNameSets.set(program, result);
  return result;
}

/** Skips getters and setters. render() reads them, and the search for calls does not see that. */
const BROWSER_LIFECYCLE: ReadonlySet<string> = new Set(['render', 'head', 'onMount', 'onCleanup', 'onNavigateComplete']);
const lineAt = (code: string, offset: number) => code.slice(0, offset).split('\n').length;

/** The name that the decorator has in core, also when the file imports it under another name. */
function canonicalDecorator(program: any, decorator: any): string | undefined {
  const { aliases, namespaces } = memberDecoratorNames(program);
  const callee = decoratorCallee(decorator);
  let canonical: string | undefined;
  if (callee?.type === 'Identifier') canonical = aliases.get(callee.name);
  if (callee?.type === 'MemberExpression' && namespaces.has(callee.object?.name)) {
    canonical = !callee.computed && callee.property?.type === 'Identifier'
      ? callee.property.name
      : undefined;
  }
  return canonical ?? typedMemberDecorator(callee) ?? (callee?.type === 'Identifier' ? callee.name : undefined);
}

function collectAstMethods(cls: any, code: string, program: any): AstMethod[] {
  const methods: AstMethod[] = [];
  const decoratorSources = (member: any): string[] => (member.decorators ?? []).map((d: any) => {
    const canonical = canonicalDecorator(program, d);
    return canonical ? `@${canonical}${code.slice(decoratorCallee(d).end, d.end)}` : sourceSlice(code, d);
  });
  const isService = cls?.superClass?.name === 'CossackService' || (cls?.decorators ?? []).some((decorator: any) => ['Service', 'Injectable'].includes(decoratorCallee(decorator)?.name));
  for (const member of cls?.body?.body ?? []) {
    const decorators = decoratorSources(member);
    const serverOnly = decorators.some((d) => SERVER_MEMBER_DECORATOR.test(d));
    if (serverOnly && (member.type === 'AccessorProperty' || (member.computed && member.key?.type !== 'Literal') || member.kind === 'get' || member.kind === 'set')) {
      throw new Error('[Cossack Security] @Server requires a method or function field with a static name.');
    }
    if (member.type === 'MethodDefinition') {
      if (member.kind === 'get' || member.kind === 'set') continue;
      if (member.kind === 'constructor') continue;
      const name = memberKeyName(member.key);
      if (name === null) continue;
      if (serverOnly && !isService && BROWSER_LIFECYCLE.has(name)) {
        throw new Error(`[Cossack Security] ${name}() runs in the browser, so it cannot have @Server(). Remove the decorator. Line ${lineAt(code, member.key.start)}.`);
      }
      const fn = member.value;
      const body = fn?.body;
      if (!body || body.type !== 'BlockStatement') continue;
      methods.push({
        member,
        isStatic: !!member.static,
        name,
        decorators,
        hasServerDecorator: decorators.some((d: string) => SERVER_MEMBER_DECORATOR.test(d)),
        bodyStart: body.start,
        bodyEnd: body.end,
        returnTypeText: fn.returnType ? typeAnnotationText(code, fn.returnType) : undefined,
        returnTypeNode: fn.returnType?.typeAnnotation,
        returnTypeStart: fn.returnType?.start,
        returnTypeEnd: fn.returnType?.end,
        isGenerator: !!fn.generator,
        modifierStart: member.decorators?.at(-1)?.end ?? member.start,
        modifierEnd: member.key.start,
      });
    } else if (member.type === 'PropertyDefinition') {
      const name = memberKeyName(member.key);
      if (name === null) continue;
      const value = member.value;
      if (!value) continue;
      // `@Server() save = withLog(async () => {})` is stripped too, so any value counts as a function.
      const kind = value.type === 'ArrowFunctionExpression' ? 'arrow'
        : value.type === 'FunctionExpression' ? 'function'
        : serverOnly ? 'arrow' : null;
      if (!kind) continue;
      const body = value.body ?? value;
      methods.push({
        member,
        isStatic: !!member.static,
        name,
        decorators,
        hasServerDecorator: decorators.some((d: string) => SERVER_MEMBER_DECORATOR.test(d)),
        bodyStart: body.type === 'BlockStatement' ? body.start : value.start,
        bodyEnd: body.type === 'BlockStatement' ? body.end : value.end,
        fieldValueStart: value.start,
        fieldValueEnd: value.end,
        fieldKind: kind,
        fieldIsAsync: !!value.async || !value.body,
        returnTypeText: value.returnType ? typeAnnotationText(code, value.returnType) : undefined,
        returnTypeNode: value.returnType?.typeAnnotation,
        returnTypeStart: value.returnType?.start,
        returnTypeEnd: value.returnType?.end,
        isGenerator: !!value.generator,
      });
    }
  }
  return methods;
}

function thisMemberName(node: any): string | null {
  if (node?.type !== 'MemberExpression' || node.object?.type !== 'ThisExpression' || node.computed) return null;
  if (node.property?.type === 'Identifier') return node.property.name;
  if (node.property?.type === 'PrivateIdentifier') return `#${node.property.name}`;
  return null;
}

/** A call in an event handler goes to the server, so it does not keep the method body. */
function collectThisCallsByPosition(node: any, handlerProperties: boolean): { calls: string[]; handlerCalls: string[]; reads: string[] } {
  const calls: string[] = [];
  const reads: string[] = [];
  const handlerCalls: string[] = [];
  const visit = (n: any, handlerPosition: boolean, inHandler: boolean) => {
    if (!n || typeof n.type !== 'string') return;
    if (handlerPosition && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression')) {
      visit(n.body, false, true);
      return;
    }
    const read = thisMemberName(n);
    if (read) reads.push(read);
    if (n.type === 'CallExpression') {
      const name = thisMemberName(n.callee);
      if (name) (inHandler ? handlerCalls : calls).push(name);
    }
    if (n.type === 'TaggedTemplateExpression' && n.quasi?.type === 'TemplateLiteral') {
      visit(n.tag, false, inHandler);
      n.quasi.expressions.forEach((expression: any, index: number) =>
        visit(expression, isTemplateEventBinding(n.quasi.quasis[index]), inHandler));
      return;
    }
    if (n.type === 'Property') {
      if (n.computed) visit(n.key, false, inHandler);
      visit(n.value, handlerProperties && isHandlerProperty(n.key), inHandler);
      return;
    }
    for (const k of Object.keys(n)) {
      const v = n[k];
      if (Array.isArray(v)) {
        for (const c of v) visit(c, handlerPosition, inHandler);
      } else if (v && typeof v.type === 'string') {
        visit(v, handlerPosition, inHandler);
      }
    }
  };
  visit(node, false, false);
  return { calls, handlerCalls, reads };
}

function propertyName(node: any): string | null {
  if (node?.type === 'Identifier' || node?.type === 'PrivateIdentifier') return node.name;
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  return null;
}

function isHandlerProperty(node: any): boolean {
  const name = propertyName(node);
  return name !== null && (name.startsWith('@') || /^on[A-Z]/.test(name));
}

function isTemplateEventBinding(quasi: any): boolean {
  const raw = quasi?.value?.raw;
  return typeof raw === 'string' && /@[A-Za-z0-9_.:-]+\s*=\s*["']?$/.test(raw);
}

function collectRenderHandlerReferences(node: any): string[] {
  const names: string[] = [];
  const visit = (n: any, parent?: any, handlerPosition = false) => {
    if (!n || typeof n.type !== 'string') return;
    if (
      handlerPosition &&
      n.type === 'MemberExpression' &&
      n.object?.type === 'ThisExpression' &&
      !n.computed &&
      n.property?.type === 'Identifier'
    ) {
      const isDirectCall = parent?.type === 'CallExpression' && parent.callee === n;
      if (!isDirectCall) names.push(n.property.name);
    }

    if (n.type === 'TaggedTemplateExpression' && n.quasi?.type === 'TemplateLiteral') {
      visit(n.tag, n, false);
      for (let index = 0; index < n.quasi.expressions.length; index++) {
        visit(
          n.quasi.expressions[index],
          n.quasi,
          isTemplateEventBinding(n.quasi.quasis[index]),
        );
      }
      return;
    }

    if (n.type === 'Property') {
      if (n.computed) visit(n.key, n, false);
      visit(n.value, n, isHandlerProperty(n.key));
      return;
    }

    for (const k of Object.keys(n)) {
      const v = n[k];
      if (Array.isArray(v)) {
        for (const c of v) visit(c, n, handlerPosition);
      } else if (v && typeof v.type === 'string') {
        visit(v, n, handlerPosition);
      }
    }
  };
  visit(node);
  return names;
}

function computeUndecoratedHandlers(
  cls: any,
  methods: AstMethod[],
  preserved: Set<string>,
  handlerCalls: Iterable<string> = [],
): Set<string> {
  const byName = new Map(methods.map((method) => [method.name, method]));
  const found = new Set<string>();
  const register = (reference: string) => {
    const target = byName.get(reference);
    if (target && !reference.startsWith('#') && !preserved.has(reference) && !target.hasServerDecorator) {
      found.add(reference);
    }
  };
  for (const reference of handlerCalls) register(reference);

  for (const member of cls?.body?.body ?? []) {
    const name = memberKeyName(member.key);
    if (name !== 'render' || !preserved.has(name)) continue;
    const body = member.type === 'MethodDefinition'
      ? member.value?.body
      : member.type === 'PropertyDefinition'
        ? member.value?.body ?? member.value
        : undefined;
    if (!body) continue;

    for (const reference of collectRenderHandlerReferences(body)) register(reference);
  }

  return found;
}

function computePreservedSet(
  cls: any,
  methods: AstMethod[],
  isClientSafeMethodFn: (decorators: string[], methodName: string, builtinMethods: ReadonlySet<string>) => boolean,
  builtinMethods: ReadonlySet<string>,
): { preserved: Set<string>; handlerCalls: Set<string> } {
  const byName = new Map<string, AstMethod>();
  for (const m of methods) {
    if (!byName.has(m.name)) byName.set(m.name, m);
  }

  const preserved = new Set<string>();
  for (const m of methods) {
    if (isClientSafeMethodFn(m.decorators, m.name, builtinMethods)) {
      preserved.add(m.name);
    }
  }

  const bodyByName = new Map<string, any>();
  const accessors = new Map<string, any[]>();
  const keptAccessors = new Set<string>();
  for (const member of cls?.body?.body ?? []) {
    if (member.type === 'MethodDefinition') {
      const name = memberKeyName(member.key);
      if (name === null || !member.value?.body) continue;
      if (member.kind === 'get' || member.kind === 'set') {
        accessors.set(name, [...accessors.get(name) ?? [], member.value.body]);
        if ((member.decorators ?? []).some((decorator: any) => {
          const callee = decoratorCallee(decorator);
          return (callee?.name ?? memberPropertyName(callee)) === 'Shared';
        })) keptAccessors.add(name);
      } else bodyByName.set(name, member.value.body);
      continue;
    }
    if (member.type === 'PropertyDefinition') {
      const name = memberKeyName(member.key);
      const value = member.value;
      if (
        name !== null &&
        value &&
        (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression')
      ) {
        bodyByName.set(name, value.body ?? value);
      }
    }
  }

  const handlerCalls = new Set<string>();
  const pending = [...preserved];
  const pendingAccessors = [...keptAccessors];
  const reach = ({ calls, reads }: { calls: string[]; reads: string[] }) => {
    for (const callee of calls) {
      const target = byName.get(callee);
      if (target && !target.hasServerDecorator && !preserved.has(callee)) {
        preserved.add(callee);
        pending.push(callee);
      }
    }
    for (const name of reads) {
      if (!accessors.has(name) || keptAccessors.has(name)) continue;
      keptAccessors.add(name);
      pendingAccessors.push(name);
    }
  };
  while (pending.length || pendingAccessors.length) {
    const name = pending.shift();
    if (name === undefined) {
      // An accessor reaches the browser, but its event handlers register no RPC.
      for (const body of accessors.get(pendingAccessors.shift()!)!) reach(collectThisCallsByPosition(body, true));
      continue;
    }
    const body = bodyByName.get(name);
    if (!body) continue;
    // Outside render(), an `onX` property is usually a library callback that runs in the browser.
    const reached = collectThisCallsByPosition(body, name === 'render');
    reached.handlerCalls.forEach(call => handlerCalls.add(call));
    reach(reached);
  }

  return { preserved, handlerCalls };
}

/** Finds methods passed as values that the browser build removes. They fail when called. */
function strippedMethodValues(cls: any, methods: AstMethod[], preserved: Set<string>): Array<{ method: string; from: string; start: number }> {
  const stripped = new Set(methods.filter(method => !preserved.has(method.name) && !method.hasServerDecorator && method.fieldValueStart === undefined).map(method => method.name));
  if (!stripped.size) return [];
  const found: Array<{ method: string; from: string; start: number }> = [];
  for (const member of cls?.body?.body ?? []) {
    if (member.type !== 'MethodDefinition' || !member.value?.body) continue;
    const from = member.key?.type === 'PrivateIdentifier' ? `#${member.key.name}` : memberKeyName(member.key);
    if (from === null || !preserved.has(from)) continue;
    const render = from === 'render';
    const visit = (node: any, parent: any, handler: boolean) => {
      if (!node || typeof node.type !== 'string' || node.type.startsWith('TS')) return;
      if (handler) return;
      const name = thisMemberName(node);
      if (name && stripped.has(name) && !(parent?.type === 'CallExpression' && parent.callee === node) &&
          !(parent?.type === 'AssignmentExpression' && parent.left === node)) {
        found.push({ method: name, from, start: node.start });
      }
      if (node.type === 'TaggedTemplateExpression' && node.quasi?.type === 'TemplateLiteral') {
        visit(node.tag, node, false);
        node.quasi.expressions.forEach((expression: any, index: number) => visit(expression, node.quasi, isTemplateEventBinding(node.quasi.quasis[index])));
        return;
      }
      if (node.type === 'Property') {
        if (node.computed) visit(node.key, node, false);
        visit(node.value, node, render && isHandlerProperty(node.key));
        return;
      }
      for (const key of Object.keys(node)) {
        if (key === 'parent' || TYPE_ONLY_KEYS.has(key)) continue;
        const value = node[key];
        if (Array.isArray(value)) value.forEach(child => visit(child, node, false));
        else if (value && typeof value.type === 'string') visit(value, node, false);
      }
    };
    visit(member.value.body, member.value, false);
  }
  return found;
}

function analyzeClassMethods(
  cls: any,
  code: string,
  program: any,
  policy: typeof isClientSafeMethod,
  builtins: ReadonlySet<string>,
) {
  const methods = collectAstMethods(cls, code, program);
  const { preserved, handlerCalls } = computePreservedSet(cls, methods, policy, builtins);
  return { methods, preserved, handlers: computeUndecoratedHandlers(cls, methods, preserved, handlerCalls) };
}

/** Null when the browser cannot replace the classes of this module while the page is open. */
function inspectHotModule(code: string, id: string, options: ClassDiscoveryOptions): HotModule | null {
  const { program, imported } = new ParsedModule(code).discover(options);
  if (!program) return null;
  const classes = new Map([...frameworkClasses(program, imported)].map(cls => [cls, classNameOf(program, cls)]));
  if (!classes.size) return null;
  const names = new Set(classes.values());
  const removed: Array<[number, number]> = [];
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') { removed.push([statement.start, statement.end]); continue; }
    if (!statement.type.startsWith('Export') || statement.exportKind === 'type') continue;
    const { declaration, specifiers } = statement;
    const exportsClasses = statement.type !== 'ExportAllDeclaration' && !statement.source && (declaration
      ? /^TS(?:Interface|TypeAlias)/.test(declaration.type) || (classes.has(declaration) && declaration.id) || (declaration.type === 'Identifier' && names.has(declaration.name))
      : specifiers.every((specifier: any) => specifier.exportKind === 'type' || names.has(specifier.local.name)));
    if (!exportsClasses) return null;
  }
  try {
    for (const [cls, name] of classes) {
      if (!name || cls.body.body.some((member: any) => member.key?.type === 'PrivateIdentifier' || member.type === 'StaticBlock')) return null;
      const { methods, preserved } = analyzeClassMethods(cls, code, program, isClientSafeMethod, BUILTIN_METHODS);
      for (const method of methods) {
        if (method.member.type === 'MethodDefinition' && !method.isStatic && !method.hasServerDecorator && preserved.has(method.name) && (!BROWSER_LIFECYCLE.has(method.name) || method.name === 'render')) {
          removed.push([method.bodyStart, method.bodyEnd]);
        }
      }
    }
  } catch { return null; }
  let signature = code;
  for (const [start, end] of removed.sort((a, b) => b[0] - a[0])) signature = signature.slice(0, start) + signature.slice(end);
  return { signature: signature.replace(/\s+/g, ' ').trim(), classes: [...names] as string[] };
}

export interface CompilerMethodFact {
  name: string;
  resource?: string;
  clientBody: 'retained' | 'stripped';
  rpc: 'explicit' | null;
  reason: string;
  source: { file: string; line: number; column: number };
}

export interface CompilerMemberFact {
  name: string | null;
  kind: 'method' | 'field' | 'get' | 'set';
  static: boolean;
  private: boolean;
}

export interface CompilerClassFacts {
  name: string;
  inheritance: { status: 'resolved' | 'unresolved'; bases: string[] };
  members: CompilerMemberFact[];
  membersComplete: boolean;
  methods: CompilerMethodFact[];
}

export function inspectCompilerMethods(code: string, id: string, root?: string): {
  classes: CompilerClassFacts[];
  diagnostics: Array<{ code: string; file: string; message: string }>;
} {
  const unknown = (message: string) => ({
    classes: [],
    diagnostics: [{ code: 'COSSACK_COMPILER_INSPECTION_UNKNOWN', file: id, message }],
  });
  const authored = code;
  const original = new ParsedModule(code).discover({ file: id, root });
  const originalProgram = original.program;
  if (!originalProgram) return unknown('Source could not be parsed.');
  const resources: ResourceSource[] = [];
  let expanded: ParsedModule;
  try { expanded = original.with(expandServerResources(code, originalProgram, id, resources, root, original.imported)); }
  catch { return unknown('Unsupported server resource declaration.'); }
  code = expanded.code;
  const program = expanded.program;
  if (!program) return unknown('Expanded source could not be parsed.');
  const originalClasses = [...frameworkClasses(originalProgram, original.imported)];
  const roots = new Set(['Cossack', 'CossackElement']);
  const namespaces = new Set<string>();
  for (const statement of originalProgram.body ?? []) {
    if (statement.type !== 'ImportDeclaration' || !String(statement.source?.value).startsWith('@cossackframework/')) continue;
    for (const specifier of statement.specifiers ?? []) {
      if (['Cossack', 'CossackElement'].includes(specifier.imported?.name)) roots.add(specifier.local.name);
      if (specifier.type === 'ImportNamespaceSpecifier') namespaces.add(specifier.local.name);
    }
  }
  const inheritanceFor = (cls: any): CompilerClassFacts['inheritance'] => {
    const bases: string[] = [];
    const seen = new Set<any>([cls]);
    let current = cls;
    while (current?.superClass) {
      const base = current.superClass;
      if (base.type === 'MemberExpression' && !base.computed && namespaces.has(base.object?.name) &&
          ['Cossack', 'CossackElement'].includes(base.property?.name)) return { status: 'resolved', bases };
      if (base.type !== 'Identifier') return { status: 'unresolved', bases };
      const local = originalClasses.find(candidate => classNameOf(originalProgram, candidate) === base.name);
      if (!local) {
        return { status: roots.has(base.name) ? 'resolved' : 'unresolved', bases: roots.has(base.name) ? bases : [...bases, base.name] };
      }
      bases.push(base.name);
      if (seen.has(local)) return { status: 'unresolved', bases };
      seen.add(local);
      current = local;
    }
    return { status: 'resolved', bases };
  };
  const classes: CompilerClassFacts[] = [];
  try {
    for (const cls of frameworkClasses(program, expanded.imported)) {
      const { methods, preserved, handlers } = analyzeClassMethods(
        cls, code, program, isClientSafeMethod, BUILTIN_METHODS,
      );
      const className = classNameOf(program, cls) ?? 'Anonymous';
      const originalClass = originalClasses.find(candidate => (classNameOf(originalProgram, candidate) ?? 'Anonymous') === className);
      const originals = originalClass ? collectAstMethods(originalClass, authored, originalProgram) : [];
      classes.push({
        name: className,
        inheritance: inheritanceFor(originalClass),
        membersComplete: !(cls.body?.body ?? []).some((member: any) => member.kind === 'constructor' && member.value?.params?.some((parameter: any) => parameter.type === 'TSParameterProperty')),
        members: (cls.body?.body ?? [])
          .filter((member: any) => ['MethodDefinition', 'PropertyDefinition'].includes(member.type) && member.kind !== 'constructor' && !member.declare)
          .map((member: any): CompilerMemberFact => ({
            name: member.computed && member.key?.type !== 'Literal' ? null
              : member.key?.type === 'PrivateIdentifier' ? member.key.name : memberKeyName(member.key),
            kind: member.type === 'PropertyDefinition' ? 'field' : member.kind === 'get' ? 'get' : member.kind === 'set' ? 'set' : 'method',
            static: Boolean(member.static),
            private: member.key?.type === 'PrivateIdentifier',
          })),
        methods: methods.map((method) => {
          const kept = preserved.has(method.name);
          const retainedField = Boolean(method.fieldKind && !method.hasServerDecorator && !handlers.has(method.name));
          const resource = resources.find(item => item.className === className && item.method === method.name);
          const original = originals.find(item => item.name === method.name);
          const offset = resource?.offset ?? original?.bodyStart;
          if (offset === undefined) throw new Error('Missing authored source mapping');
          const prefix = authored.slice(0, offset);
          return {
            name: method.name,
            ...(resource ? { resource: resource.resource } : {}),
            clientBody: kept || retainedField ? 'retained' : 'stripped',
            rpc: kept ? null : method.hasServerDecorator ? 'explicit' : null,
            reason: kept
              ? isClientSafeMethod(method.decorators, method.name, BUILTIN_METHODS)
                ? 'Client decorator or built-in method.' : 'Reachable from a preserved client method.'
              : retainedField ? 'Undecorated function fields retain their client implementation.'
                : method.hasServerDecorator ? 'Explicit server decorator.'
                  : handlers.has(method.name) ? 'Event handler without @Client() or @Server(). The build fails.'
                    : 'Unreachable method stripped without RPC registration.',
            source: {
              file: id,
              line: prefix.split('\n').length,
              column: prefix.length - prefix.lastIndexOf('\n'),
            },
          };
        }),
      });
    }
  } catch {
    return unknown('Unsupported framework method declaration.');
  }
  return { classes, diagnostics: [] };
}

/** The stub calls the RPC proxy when there is one, and throws otherwise. */
function createStub(
  methodName: string,
  className: string,
  devWarning: boolean
): string {
  const name = jsString(methodName);
  const renderGuard = `this.__cossackAssertNotRendering?.(${name});`;
  if (devWarning) {
    const message = jsString(
      `[Cossack] ${className}.${methodName} was stripped from the client bundle ` +
      'because it has no client-safe decorator and is not reachable from a ' +
      'client-safe method. Add @Client, @On, @OnWindow, @OnDocument, ' +
      '@Shared, @Task, or @VisibleTask; ensure it is called (directly or ' +
      'transitively) from a preserved method; or avoid calling it from client code.',
    );
    return `{
      ${renderGuard}
      // Check if a proxy has been set up for this server-only method
      const proxy = this.__cossack_proxies?.get(${name});
      if (proxy) {
        return proxy.apply(this, arguments);
      }
      // No proxy - this method was stripped because it has no client-safe
      // decorator and is not reachable from a client-safe method.
      throw new Error(${message});
    }`;
  }
  return `{
    ${renderGuard}
    const proxy = this.__cossack_proxies?.get(${name});
    if (proxy) return proxy.apply(this, arguments);
    throw new Error(${jsString(`[Cossack] ${className}.${methodName} was stripped from the client bundle.`)});
  }`;
}

/** Class fields cannot use `arguments`, so this stub takes `...args`. */
function createFieldStub(
  methodName: string,
  className: string,
  devWarning: boolean,
  isAsync: boolean,
  isFunction: boolean,
): string {
  const asyncPrefix = isAsync ? 'async ' : '';
  const sig = isFunction
    ? `${asyncPrefix}function (...args)`
    : `${asyncPrefix}(...args) =>`;
  const name = jsString(methodName);
  const message = jsString(`[Cossack] ${className}.${methodName} was stripped from the client bundle.`);
  const renderGuard = `this.__cossackAssertNotRendering?.(${name});`;
  if (devWarning) {
    return `${sig} {
      ${renderGuard}
      const proxy = this.__cossack_proxies?.get(${name});
      if (proxy) {
        return proxy.apply(this, args);
      }
      throw new Error(${message});
    }`;
  }
  return `${sig} {
    ${renderGuard}
    const proxy = this.__cossack_proxies?.get(${name});
    if (proxy) return proxy.apply(this, args);
    throw new Error(${message});
  }`;
}

function extractServerOnlyMethodNames(
  methods: AstMethod[],
  preserved: Set<string>,
): Array<{ name: string; registerForRpc: boolean }> {
  const result: Array<{ name: string; registerForRpc: boolean }> = [];
  for (const m of methods) {
    if (!preserved.has(m.name)) {
      result.push({
        name: m.name,
        registerForRpc: !m.name.startsWith('#') && m.hasServerDecorator,
      });
    }
  }
  return result;
}

function createMetadataInjection(
  methods: Array<{ name: string; registerForRpc: boolean }>,
): string {
  const serverMethodNames = methods
    .filter((m) => m.registerForRpc)
    .map((m) => m.name);
  if (serverMethodNames.length === 0) return '';

  const methodList = JSON.stringify(serverMethodNames);
  return `
    // Register server-only methods for RPC proxying
    static __registerServerOnlyMethods() {
      if (typeof Reflect === 'undefined' || !Reflect.hasMetadata) return;
      super.__registerServerOnlyMethods?.();
      const serverMethods = Reflect.getOwnMetadata('cossack:server-methods', this) || {};
      const methods = ${methodList};
      for (const name of methods) {
        if (!serverMethods[name]) {
          let parent = Object.getPrototypeOf(this);
          let inherited;
          while (parent && parent !== Function.prototype) {
            const own = Reflect.getOwnMetadata('cossack:server-methods', parent);
            if (own && Object.prototype.hasOwnProperty.call(own, name)) {
              inherited = own[name];
              break;
            }
            parent = Object.getPrototypeOf(parent);
          }
          serverMethods[name] = inherited ? { ...inherited } : { channel: 'global', __serverOnly: true };
        }
      }
      Reflect.defineMetadata('cossack:server-methods', serverMethods, this);
    }
`;
}

/** Call this before super(), because the base constructor needs the list. */
const REGISTER_SERVER_METHODS_CALL =
  '      (new.target as any).__registerServerOnlyMethods?.();\n';

function appendMetadataRegistration(
  cls: any,
  metadataInjection: string,
): Array<{ start: number; end: number; replacement: string }> {
  if (!metadataInjection) return [];
  const closeBrace = cls.body.end - 1;
  const ctor = findConstructor(cls);
  if (ctor) {
    const openBrace = ctor.value.body.start;
    return [
      { start: openBrace + 1, end: openBrace + 1, replacement: '\n' + REGISTER_SERVER_METHODS_CALL },
      { start: closeBrace, end: closeBrace, replacement: metadataInjection },
    ];
  }

  const superCall = cls.superClass != null ? '      super(...args);\n' : '';
  return [{
    start: closeBrace,
    end: closeBrace,
    replacement: metadataInjection + `    constructor(...args: any[]) {
${REGISTER_SERVER_METHODS_CALL}${superCall}    }
`,
  }];
}

export interface MethodPlace {
  className: string;
  method: string;
  offset: number;
}

function undecoratedHandlers({ code, program, imported }: ParsedModule): MethodPlace[] {
  if (!program) return [];
  return [...frameworkClasses(program, imported)].flatMap(cls => {
    const { methods, handlers } = analyzeClassMethods(cls, code, program, isClientSafeMethod, BUILTIN_METHODS);
    return methods.filter(method => handlers.has(method.name)).map(({ name, member }) => ({
      className: classNameOf(program, cls) ?? 'Anonymous', method: name,
      offset: Math.min(member.start, ...(member.decorators ?? []).map((decorator: any) => decorator.start)),
    }));
  });
}

/** Methods without a decorator that a template uses as event handlers. */
export function findUndecoratedHandlers(code: string, id: string, discovery: ClassDiscoveryOptions = { file: id }): MethodPlace[] {
  return undecoratedHandlers(new ParsedModule(code).discover(discovery));
}

/** TypeScript refuses to use an `unknown` value before the method has checked it. */
function isUnknownParameter(parameter: any): boolean {
  const target = parameter.type === 'AssignmentPattern' ? parameter.left : parameter;
  const type = target?.typeAnnotation?.typeAnnotation;
  return type?.type === 'TSUnknownKeyword' || target?.type === 'RestElement' && type?.type === 'TSArrayType' && type.elementType?.type === 'TSUnknownKeyword';
}

/** `@Server` methods that take arguments and have no `input` schema. Options that are not a plain literal are left out. */
export function findUncheckedServerMethods(code: string, id: string, discovery: ClassDiscoveryOptions = { file: id }): MethodPlace[] {
  const { program, imported } = new ParsedModule(code).discover(discovery);
  if (!program) return [];
  return [...frameworkClasses(program, imported)].flatMap(cls => collectAstMethods(cls, code, program).filter(({ member, decorators }) => {
    const index = decorators.findIndex(decorator => /^@Server\b/.test(decorator));
    if (index < 0) return false;
    const fn = member.type === 'MethodDefinition' ? member.value : unwrapExpression(member.value);
    if (!(fn?.params ?? []).some((parameter: any) => parameter.name !== 'this' && !isUnknownParameter(parameter))) return false;
    const options = unwrapExpression(unwrapExpression(member.decorators[index].expression)?.arguments?.[0]);
    if (!options) return true;
    if (options.type !== 'ObjectExpression' || options.properties.some((property: any) => property.type !== 'Property' || property.computed)) return false;
    const names = options.properties.map((property: any) => memberKeyName(property.key));
    return !names.includes('input') && !names.includes('rpc');
  }).map(({ name, member }) => ({ className: classNameOf(program, cls) ?? 'Anonymous', method: name, offset: member.key.start })));
}

export interface ComponentMistake {
  code: 'COSSACK_ENV_IN_BROWSER_CODE' | 'COSSACK_BROWSER_GLOBAL_ON_SERVER' | 'COSSACK_FIELD_NOT_STATE' | 'COSSACK_STATE_MUTATED_IN_PLACE' | 'COSSACK_INIT_LOADS_DATA'
    | 'COSSACK_OPTIMISTIC_ACTION_UNKNOWN' | 'COSSACK_TASK_FIELD_UNKNOWN';
  /** Default: warning. */
  severity?: 'error';
  message: string;
  offset: number;
}

const BROWSER_GLOBALS: ReadonlySet<string> = new Set(['window', 'document', 'localStorage', 'sessionStorage']);
const FUNCTION_NODES: ReadonlySet<string> = new Set(['FunctionExpression', 'FunctionDeclaration', 'ArrowFunctionExpression', 'ClassExpression', 'ClassDeclaration']);

function visitNodes(node: any, visit: (node: any, parent?: any) => boolean | void, parent?: any): void {
  if (!node || typeof node.type !== 'string' || visit(node, parent) === false) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent' || TYPE_ONLY_KEYS.has(key)) continue;
    for (const child of Array.isArray(value) ? value : [value]) visitNodes(child, visit, node);
  }
}

const MUTATING_CALLS: ReadonlySet<string> = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'set', 'add', 'delete', 'clear']);
const INIT_REQUEST_FIELDS: ReadonlySet<string> = new Set(['c', 'user', 'env']);
const INIT_DOES_MORE = /redirect|require|guard|authori[sz]e|allowed|notFound|assert|flash|cookie|session|\bheader\(|\bstatus\(|\bset\(/i;

/** The state that `init()` only reads from the server: nothing else changes it, and `init()` does nothing else. */
function dataOfInit(cls: any, code: string, methods: readonly AstMethod[]): { fields: string[]; offset: number } | null {
  const init = methods.find(method => method.name === 'init' && !method.isStatic)?.member;
  const head = (cls.decorators ?? []).map((decorator: any) => code.slice(decorator.start, decorator.end)).join('\n');
  if (!init?.value?.body || /\bstateful\s*:\s*true|['"]sse['"]/.test(head) || INIT_DOES_MORE.test(code.slice(init.value.body.start, init.value.body.end))) return null;
  const members: any[] = cls.body?.body ?? [];
  const state = new Set(members.filter(member => member.type === 'PropertyDefinition' && member.key?.type === 'Identifier'
    && member.decorators?.some((decorator: any) => /^@(?:\w+\.)?State\(\s*\)$/.test(code.slice(decorator.start, decorator.end)))).map(member => member.key.name as string));
  const changed = (node: any): string | null => {
    let target = node.type === 'AssignmentExpression' ? node.left : node.type === 'UpdateExpression' || (node.type === 'UnaryExpression' && node.operator === 'delete') ? node.argument
      : node.type === 'CallExpression' && MUTATING_CALLS.has(memberPropertyName(node.callee) ?? '') ? node.callee.object : null;
    while (target) {
      const field = fieldOfThis(target);
      if (field) return field;
      target = target.type === 'MemberExpression' ? target.object : ['TSNonNullExpression', 'TSAsExpression', 'ParenthesizedExpression', 'ChainExpression'].includes(target.type) ? target.expression : null;
    }
    return null;
  };

  const fields = new Set<string>();
  let more = false;
  visitNodes(init.value.body, (node, parent) => {
    if (node.type === 'ThrowStatement' || (node.type === 'ReturnStatement' && parent?.type !== 'BlockStatement') || node.type === 'WhileStatement') more = true;
    if (node.type === 'AssignmentExpression' && fieldOfThis(node.left)) fields.add(fieldOfThis(node.left)!);
    else if (node.type === 'ThisExpression') {
      const field = fieldOfThis(parent);
      if (!field || (!INIT_REQUEST_FIELDS.has(field) && !fields.has(field))) more = true;
    }
  });
  for (const statement of init.value.body.body) if (statement.type === 'ReturnStatement') more = true;
  if (more || !fields.size || [...fields].some(field => !state.has(field))) return null;

  for (const member of members) {
    if (member === init) continue;
    const called = member.decorators?.some((decorator: any) => /^@(?!(?:\w+\.)?State\b)/.test(code.slice(decorator.start, decorator.end)));
    visitNodes(member.value, node => {
      const field = changed(node) ?? (called ? fieldOfThis(node) : node.type === 'Literal' && typeof node.value === 'string' ? node.value : null);
      const any = node.type === 'MemberExpression' && node.computed && node.object?.type === 'ThisExpression'
        || node.type === 'CallExpression' && memberPropertyName(node.callee) === 'assign' && node.arguments[0]?.type === 'ThisExpression';
      if (any || (field && fields.has(field))) more = true;
    });
  }
  return more ? null : { fields: [...fields], offset: init.key.start };
}

const fieldOfThis = (node: any): string | null => node?.type === 'MemberExpression' && !node.computed && node.object?.type === 'ThisExpression' && node.property?.type === 'Identifier' ? node.property.name : null;

const decoratorArgument = (decorator: any): any => unwrapExpression(unwrapExpression(decorator.expression)?.arguments?.[0]);
const optionValue = (options: any, name: string): any => options?.type !== 'ObjectExpression' ? undefined
  : unwrapExpression(options.properties.find((property: any) => property.type === 'Property' && memberKeyName(property.key) === name)?.value);
const textOf = (node: any): string | undefined => node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;

const CORE_METHOD_DECORATORS: ReadonlySet<string> = new Set(['Client', 'Shared', 'Optimistic', 'Task', 'ServerTask', 'ClientTask', 'VisibleTask', 'On', 'OnEvent', 'OnDocument', 'OnWindow', 'Debounce', 'Throttle']);

/** Names in `@Optimistic()` and `track` that match nothing. A class with a base class of the project can inherit the name, so only the runtime checks it. */
function unknownNames(cls: any, program: any, className: string, methods: AstMethod[]): ComponentMistake[] {
  if (cls.superClass && !['Cossack', 'CossackService'].includes(cls.superClass.name)) return [];
  const mistakes: ComponentMistake[] = [];
  const actions = methods.filter(method => method.hasServerDecorator).map(({ name }) => name);
  // A decorator of the project can contain @Server().
  const possible = new Set(methods.filter(({ member }) => (member.decorators ?? []).some((decorator: any) => !CORE_METHOD_DECORATORS.has(canonicalDecorator(program, decorator) ?? ''))).map(({ name }) => name));
  const fields = (cls.body?.body ?? []).filter((member: any) => ['PropertyDefinition', 'AccessorProperty'].includes(member.type) && member.decorators?.length).map((member: any) => memberKeyName(member.key));
  const listed = (names: string[], text: string) => names.length ? ` ${text}: ${names.join(', ')}.` : '';
  for (const { name, member } of methods) for (const decorator of member.decorators ?? []) {
    const kind = canonicalDecorator(program, decorator);
    if (kind === 'Optimistic') {
      const argument = decoratorArgument(decorator), action = textOf(argument);
      if (action !== undefined && !possible.has(action)) mistakes.push({ code: 'COSSACK_OPTIMISTIC_ACTION_UNKNOWN', severity: 'error', offset: argument.start,
        message: `@Optimistic('${action}') on ${className}.${name}() names no @Server() method, so it never runs.${listed(actions, 'Write one of these names')}` });
    }
    if (!['Task', 'ServerTask', 'ClientTask', 'VisibleTask'].includes(kind ?? '')) continue;
    const track = optionValue(decoratorArgument(decorator), 'track');
    for (const item of track?.type === 'ArrayExpression' ? track.elements : []) {
      const path = textOf(item);
      if (path !== undefined && !fields.includes(path)) mistakes.push({ code: 'COSSACK_TASK_FIELD_UNKNOWN', severity: 'error', offset: item.start,
        message: `The task ${className}.${name}() tracks '${path}', which is not a state field, so no change of it starts the task.${listed(fields, 'Write one of these fields, or add @State() to the field')}` });
    }
  }
  return mistakes;
}

const LIST_CHANGES: ReadonlySet<string> = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
const COLLECTION_CHANGES: ReadonlySet<string> = new Set(['add', 'set', 'delete', 'clear']);

/** What a state field holds, when its declaration says it. */
function plainValueKind(field: any): 'list' | 'object' | 'Map' | 'Set' | undefined {
  const value = unwrapExpression(field.value);
  if (value?.type === 'ArrayExpression') return 'list';
  if (value?.type === 'ObjectExpression') return 'object';
  const type = field.typeAnnotation?.typeAnnotation;
  if (type?.type === 'TSArrayType') return 'list';
  if (type?.type === 'TSTypeLiteral') return 'object';
  const name = value?.type === 'NewExpression' ? value.callee?.name : type?.type === 'TSTypeReference' ? type.typeName?.name : undefined;
  return name === 'Array' ? 'list' : name === 'Record' ? 'object' : name === 'Map' || name === 'Set' ? name : undefined;
}

/** Changes inside a `@State()` or `@ClientState()` value, which do not render. */
function changesInPlace(cls: any, code: string, program: any, className: string, methods: AstMethod[], preserved: ReadonlySet<string>): ComponentMistake[] {
  const kinds = new Map<string, 'list' | 'object' | 'Map' | 'Set'>();
  for (const member of cls.body?.body ?? []) {
    if (member.type !== 'PropertyDefinition' || !(member.decorators ?? []).some((decorator: any) => ['State', 'ClientState'].includes(canonicalDecorator(program, decorator) ?? ''))) continue;
    const name = memberKeyName(member.key), kind = plainValueKind(member);
    if (name && kind) kinds.set(name, kind);
  }
  if (!kinds.size) return [];

  const inside = (node: any): string | null => {
    let current = unwrapExpression(node), depth = 0;
    for (; current?.type === 'MemberExpression'; current = unwrapExpression(current.object)) {
      const field = fieldOfThis(current);
      if (field) return depth ? field : null;
      depth++;
    }
    return null;
  };
  const assigned = (root: any, seen = new Set<string>()): Set<string> => {
    const names = new Set<string>();
    visitNodes(root, node => {
      const field = node.type === 'AssignmentExpression' ? fieldOfThis(node.left) : null;
      if (field && fieldOfThis(unwrapExpression(node.right)) !== field) names.add(field);
      const called = node.type === 'CallExpression' ? fieldOfThis(node.callee) : null;
      if (!called || seen.has(called)) return;
      seen.add(called);
      const helper = methods.find(method => method.name === called);
      if (helper && !helper.hasServerDecorator) for (const name of assigned(helper.member.value, seen)) names.add(name);
    });
    return names;
  };

  const live = (cls.decorators ?? []).some((decorator: any) => ['Page', 'Component'].includes(decoratorCallee(decorator)?.name) && textOf(optionValue(decoratorArgument(decorator), 'transport')) === 'websocket');
  const beforeRender = new Set(['Optimistic', 'Task', 'ServerTask', 'ClientTask']);
  const places: { name: string; root: any; server?: boolean }[] = [];
  for (const { name, member, decorators, hasServerDecorator } of methods) {
    if (name === 'render') visitNodes(member.value, (node, parent) => {
      if (!parent || !FUNCTION_NODES.has(node.type) || parent.type === 'CallExpression' || /\bhtml\s*`/.test(code.slice(node.start, node.end))) return;
      places.push({ name, root: node });
      return false;
    });
    else if (hasServerDecorator) { if (live && name !== 'init') places.push({ name, root: member.value, server: true }); }
    else if (preserved.has(name) && (decorators.length || name === 'onMount') && !(member.decorators ?? []).some((decorator: any) => beforeRender.has(canonicalDecorator(program, decorator) ?? ''))) places.push({ name, root: member.value });
  }

  const mistakes: ComponentMistake[] = [];
  for (const { name, root, server } of places) {
    if (/\brequestUpdate\b|\bsetProperty\b|\bObject\s*\.\s*assign\s*\(\s*this\b/.test(code.slice(root.start, root.end))) continue;
    const replaced = assigned(root), reported = new Set<string>();
    visitNodes(root, node => {
      const callee = node.type === 'CallExpression' ? unwrapExpression(node.callee) : undefined;
      const method = callee?.type === 'MemberExpression' ? memberPropertyName(callee) ?? '' : '';
      const target = node.type === 'AssignmentExpression' ? node.left : node.type === 'UpdateExpression' || node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : undefined;
      const field = target ? inside(target) : callee ? inside(callee) : null;
      const kind = field ? kinds.get(field) : undefined;
      if (!field || !kind || replaced.has(field) || reported.has(field)) return;
      if (callee && !(kind === 'Map' || kind === 'Set' ? COLLECTION_CHANGES : LIST_CHANGES).has(method)) return;
      reported.add(field);
      const fix = { list: `[...this.${field}, item]`, object: `{ ...this.${field}, name: value }`, Map: `new Map(this.${field}).set(key, value)`, Set: `new Set(this.${field}).add(item)` }[kind];
      mistakes.push({ code: 'COSSACK_STATE_MUTATED_IN_PLACE', offset: node.start,
        message: `${className}.${name}() changes ${field} in place, so ${server ? 'the other browsers do not get the change' : 'the page does not render the change'}. Assign a new value, for example this.${field} = ${fix}.` });
    });
  }
  return mistakes;
}

/** Mistakes that compile, and then fail or do nothing at run time. */
export function findComponentMistakes(code: string, id: string, discovery: ClassDiscoveryOptions = { file: id }): ComponentMistake[] {
  const { program, imported } = new ParsedModule(code).discover(discovery);
  if (!program) return [];
  const mistakes: ComponentMistake[] = [];
  const declared = new Set<string>();
  visitNodes(program, node => {
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') declared.add(node.id.name);
    if (node.type === 'ImportSpecifier' || node.type === 'ImportDefaultSpecifier') declared.add(node.local.name);
    if (FUNCTION_NODES.has(node.type)) for (const parameter of node.params ?? []) if (parameter.type === 'Identifier') declared.add(parameter.name);
  });
  for (const cls of frameworkClasses(program, imported)) {
    const className = classNameOf(program, cls) ?? 'Anonymous';
    const { methods, preserved } = analyzeClassMethods(cls, code, program, isClientSafeMethod, BUILTIN_METHODS);
    mistakes.push(...unknownNames(cls, program, className, methods), ...changesInPlace(cls, code, program, className, methods, preserved));
    const inBrowser = methods.filter(method => preserved.has(method.name) && !method.hasServerDecorator);
    for (const { name, member } of inBrowser) visitNodes(member.value, node => {
      const env = node.type === 'MemberExpression' && node.object?.type === 'MemberExpression' && node.object.object?.name === 'process' && memberPropertyName(node.object) === 'env' ? memberPropertyName(node) : null;
      if (env && env !== 'NODE_ENV') mistakes.push({ code: 'COSSACK_ENV_IN_BROWSER_CODE', offset: node.start,
        message: `${className}.${name} reads process.env.${env}. The browser runs this method too: it has no process, and the value would be in the page. Read it in init() and keep only what the page may show.` });
    });

    const data = dataOfInit(cls, code, methods);
    if (data) mistakes.push({ code: 'COSSACK_INIT_LOADS_DATA', offset: data.offset,
      message: `${className}.init() only loads ${data.fields.join(', ')}, and nothing else changes ${data.fields.length > 1 ? 'these fields' : 'this field'}. Read the data with server$: ${data.fields[0]} = server$(async () => …, { initial: … }). Visitors can call the loader without init(), so it checks the access itself.` });

    const fields = (cls.body?.body ?? []).filter((member: any) => member.type === 'PropertyDefinition' && !member.static && !member.declare && member.key?.type === 'Identifier' && !member.computed);
    const renders = methods.filter(method => method.name === 'render' && !method.isStatic);
    const onServer = [...fields.map((field: any) => ({ name: field.key.name, node: field.value })), ...renders.map(method => ({ name: 'render', node: method.member.value.body }))];
    for (const { name, node } of onServer) {
      if (!node || /\btypeof\s+(?:window|document)\b|\bisServer\b|\bisClient\b|import\.meta\.env\.SSR/.test(code.slice(node.start, node.end))) continue;
      let found = false;
      visitNodes(node, child => {
        if (found || FUNCTION_NODES.has(child.type)) return false;
        if (child.type !== 'MemberExpression' || child.object?.type !== 'Identifier' || !BROWSER_GLOBALS.has(child.object.name) || declared.has(child.object.name)) return;
        found = true;
        mistakes.push({ code: 'COSSACK_BROWSER_GLOBAL_ON_SERVER', offset: child.start,
          message: `${className}.${name} uses ${child.object.name}, which does not exist on the server, so the page fails. Read it in onMount().` });
      });
    }

    const plain = new Map<string, any>(fields.filter((field: any) => !field.decorators?.length && !FUNCTION_NODES.has(field.value?.type) && !/^server\$/.test(code.slice(field.value?.start ?? 0, field.value?.end ?? 0)))
      .map((field: any) => [field.key.name, field]));
    const shown = new Set<string>();
    for (const { member } of renders) visitNodes(member.value, (node, parent) => {
      // An event handler reads a field without showing it. Only a callback such as map(), and a function with a template, draw.
      if (parent && FUNCTION_NODES.has(node.type) && parent.type !== 'CallExpression' && !/\bhtml\s*`/.test(code.slice(node.start, node.end))) return false;
      const field = fieldOfThis(node);
      if (field) shown.add(field);
    });
    const reported = new Set<string>();
    for (const { name, member, decorators } of methods) {
      if (!decorators.length || /\bthis\s*\.\s*requestUpdate\b/.test(code.slice(member.start, member.end))) continue;
      const changed: Array<[string, number]> = [];
      visitNodes(member.value, node => {
        const target = node.type === 'AssignmentExpression' ? node.left : node.type === 'UpdateExpression' ? node.argument : null;
        const field = fieldOfThis(target);
        if (field) changed.push([field, node.start]);
      });
      if (!changed.length || !changed.every(([field]) => plain.has(field))) continue;
      for (const [field, offset] of changed) {
        if (!shown.has(field) || reported.has(field)) continue;
        reported.add(field);
        mistakes.push({ code: 'COSSACK_FIELD_NOT_STATE', offset,
          message: `${className}.${name} changes ${field}, and render() shows it, but ${field} is not state, so the page keeps the old value. Add @State() to ${field}.` });
      }
    }
  }
  return mistakes;
}

/** A page file that exports a function is an HTTP endpoint, which must return a Response. */
export function findTemplateEndpoint(code: string): number | null {
  const program = parseProgram(code);
  const main = program?.body.find((statement: any) => statement.type === 'ExportDefaultDeclaration')?.declaration;
  if (!main || !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(main.type)) return null;
  let offset: number | null = null;
  const returned = (node: any) => {
    const value = unwrapExpression(node);
    if (offset === null && value?.type === 'TaggedTemplateExpression' && value.tag?.name === 'html') offset = value.start;
  };
  visitNodes(main, node => {
    if (node.type === 'ReturnStatement') returned(node.argument);
    if (node.type === 'ArrowFunctionExpression' && node.expression) returned(node.body);
  });
  return offset;
}

function refuseEndpointMistake(program: any, code: string, file: string, path: string): void {
  if (!isPageModulePath(path) || /[/\\](?:layout|loading)\.m?ts$/.test(path)) return;
  const mistake = findEndpointMistake(program);
  if (mistake) throw new Error(`[Cossack] COSSACK_ENDPOINT_FORM: ${file}:${lineAt(code, mistake.offset)} ${mistake.message}`);
}

function refuseRemovedMethods(module: ParsedModule, id: string): void {
  if (!module.program) return;
  for (const cls of frameworkClasses(module.program, module.imported)) {
    for (const member of cls.body?.body ?? []) {
      if (member.type !== 'MethodDefinition' || member.static || member.computed) continue;
      const message = removedMethodMessage(classNameOf(module.program, cls) ?? 'Anonymous', memberKeyName(member.key) ?? '');
      if (message) throw new Error(`[Cossack] ${id.split(/[?#]/)[0]}:${lineAt(module.code, member.key.start)} ${message}`);
    }
  }
}

function refuseUndecoratedHandlers(module: ParsedModule, id: string): void {
  const found = undecoratedHandlers(module);
  if (!found.length) return;
  const places = found.map(({ className, method, offset }) => `  ${id.split(/[?#]/)[0]}:${module.code.slice(0, offset).split('\n').length} ${className}.${method}`);
  throw new Error(`[Cossack] COSSACK_HANDLER_UNDECORATED: an event handler needs a decorator. Add @Client() to run it in the browser, or @Server() to run it on the server, where every visitor can call it.\n${places.join('\n')}`);
}

function refuseRemovedImports(code: string, id: string): void {
  const found = findRemovedImports(code);
  if (!found.length) return;
  const places = found.map(({ message, offset }) => `  ${id.split(/[?#]/)[0]}:${code.slice(0, offset).split('\n').length} ${message}`);
  throw new Error(`[Cossack] COSSACK_EXPORT_REMOVED: the code uses a name that has another name or path now.\n${places.join('\n')}`);
}

function typeAnnotationText(code: string, returnType: any): string | undefined {
  const annotation = returnType?.typeAnnotation;
  if (!annotation || annotation.start === undefined || annotation.end === undefined) return undefined;
  return code.slice(annotation.start, annotation.end);
}

export function clientCallType(method: {
  returnTypeText?: string;
  returnTypeNode?: any;
  isGenerator?: boolean;
}): string | undefined {
  const text = method.returnTypeText?.trim();
  if (!text) return undefined;
  const type = method.returnTypeNode ?? parseProgram(`type __Result = ${text};`)?.body[0]?.typeAnnotation;
  if (type?.type !== 'TSTypeReference' || type.typeName?.type !== 'Identifier') return undefined;
  const args = type.typeArguments?.params ?? [];
  const clientType = () => `RpcCall<import('@cossackframework/core').RpcResult<${text}>, import('@cossackframework/core').RpcYield<${text}>>`;
  if (type.typeName.name === 'AsyncGenerator' && args.length >= 1 && args.length <= 3) {
    return clientType();
  }
  if (type.typeName.name === 'AsyncIterableIterator' && args.length === 1) return clientType();
  if (type.typeName.name === 'Promise' && args.length === 1) return clientType();
  return undefined;
}

function inputBindingNames(node:any, scope=new Set<string>()): Set<string> {
  const bindings = (node:any) => {
    if (!node) return;
    if (node.type === 'Identifier') scope.add(node.name);
    else if (node.type === 'RestElement') bindings(node.argument);
    else if (node.type === 'AssignmentPattern') bindings(node.left);
    else if (node.type === 'ArrayPattern') node.elements.forEach(bindings);
    else if (node.type === 'ObjectPattern') node.properties.forEach((part:any)=>bindings(part.value ?? part.argument));
  };
  bindings(node); return scope;
}

function inputRuntimeReferences(root: any): Set<string> {
  const names = new Set<string>();
  const bindings=inputBindingNames;
  const visit = (node: any, parent?: any, key?: string, scope=new Set<string>()) => {
    if (!node || typeof node.type !== 'string' || node.type === 'ImportDeclaration') return;
    if (['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSInstantiationExpression'].includes(node.type)) {
      visit(node.expression, node, 'expression', scope); return;
    }
    if (node.type.startsWith('TS')) return;
    if (node.type === 'Identifier') {
      const definition = key === 'id' || key === 'params';
      const staticKey = (key === 'key' && !parent?.computed && !parent?.shorthand)
        || (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed);
      if (!definition && !staticKey && !scope.has(node.name)) names.add(node.name);
      return;
    }
    if (['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression','CatchClause','BlockStatement','ForStatement','ForOfStatement','ForInStatement'].includes(node.type)) {
      scope=new Set(scope);
      bindings(node.id,scope); bindings(node.param,scope);
      node.params?.forEach((param:any)=>bindings(param,scope));
      const declarations=node.type==='BlockStatement'?node.body:[node.init,node.left];
      for(const declaration of declarations) {
        if(declaration?.type==='VariableDeclaration') declaration.declarations.forEach((part:any)=>bindings(part.id,scope));
        else if(['FunctionDeclaration','ClassDeclaration'].includes(declaration?.type)) bindings(declaration.id,scope);
      }
    }
    for (const [childKey, value] of Object.entries(node)) {
      if (childKey === 'typeAnnotation' || childKey === 'typeArguments' || childKey === 'typeParameters') continue;
      if (Array.isArray(value)) value.forEach(child => visit(child, node, childKey, scope));
      else if (value && typeof (value as any).type === 'string') visit(value, node, childKey, scope);
    }
  };
  visit(root); return names;
}

/** Their code is public, so a page can use a part of them in `input` and another part in the browser. */
const VALIDATOR_PACKAGE = /^(?:@cossackframework\/core(?:\/input)?|@standard-schema\/spec|zod|valibot|arktype)(?:\/.*)?$/;

/** `authorizeRoots` never stay. A schema in `input` stays when browser code, such as a form, uses it. */
function stripInputDependencies(module: ParsedModule, roots: Set<string>, privateRoots = roots, authorizeRoots = new Set<string>(), onExport?: (name: string) => void): ParsedModule {
  if (!roots.size) return module;
  let { code } = module;
  const { program } = module;
  if (!program) throw new Error('[Cossack Security] Could not validate server input dependencies.');
  type Definition = {node:any; statement:any; exported:boolean; importSource?:string; typeOnly?:boolean; unsupported?:boolean; group?:Set<string>; dependencies:Set<string>};
  const definitions = new Map<string, Definition>();
  for (const statement of program.body) {
    const exported = statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration';
    const declaration = exported ? statement.declaration : statement;
    if (declaration?.type === 'VariableDeclaration') {
      for (const node of declaration.declarations) {
        const group=inputBindingNames(node.id);
        const references=inputRuntimeReferences(node.init);
        const dependencies=new Set([...references, ...group]);
        for (const name of group) definitions.set(name, {node,statement,exported,dependencies,group});
      }
    } else if (['FunctionDeclaration', 'ClassDeclaration'].includes(declaration?.type) && declaration.id) {
      definitions.set(declaration.id.name, {node:declaration,statement,exported,dependencies:inputRuntimeReferences(declaration)});
    } else if (declaration?.type === 'ImportDeclaration') {
      for (const node of declaration.specifiers) {
        definitions.set(node.local.name, {node,statement,exported:false,importSource:String(declaration.source.value),
          typeOnly:declaration.importKind==='type'||node.importKind==='type',dependencies:new Set()});
      }
    } else if (['TSEnumDeclaration','TSModuleDeclaration','TSImportEqualsDeclaration'].includes(declaration?.type) && declaration.id?.type === 'Identifier') {
      definitions.set(declaration.id.name,{node:declaration,statement,exported,unsupported:true,dependencies:new Set()});
    }
  }
  const candidates = new Set<string>();
  const gather = (name:string) => {
    const definition = definitions.get(name);
    if (!definition || candidates.has(name)) return;
    if (definition.unsupported) throw new Error(`[Cossack Security] Server input dependency '${name}' uses a runtime TypeScript declaration that cannot be stripped. Use a private const/function or separate contract module.`);
    candidates.add(name); definition.dependencies.forEach(gather);
  };
  privateRoots.forEach(gather);
  const privateDependencies = new Set(candidates);
  roots.forEach(gather);
  const live = new Set<string>();
  const clientRoots = new Set<string>();
  const use = (name:string) => { clientRoots.add(name); keep(name); };
  const keep = (name:string) => {
    if (!candidates.has(name) || live.has(name)) return;
    live.add(name); definitions.get(name)!.dependencies.forEach(keep);
  };
  for (const statement of program.body) {
    const declaration = ['ExportNamedDeclaration', 'ExportDefaultDeclaration'].includes(statement.type) ? statement.declaration : statement;
    if (declaration?.type === 'ImportDeclaration') continue;
    if (declaration?.type === 'VariableDeclaration') {
      for (const node of declaration.declarations) {
        if (![...inputBindingNames(node.id)].some(name=>candidates.has(name))) inputRuntimeReferences(node.init).forEach(use);
      }
    } else if (['FunctionDeclaration', 'ClassDeclaration'].includes(declaration?.type) && candidates.has(declaration.id?.name)) continue;
    else {
      const onlyExports = statement.type === 'ExportNamedDeclaration' && !statement.declaration
        || statement.type === 'ExportDefaultDeclaration' && declaration.type === 'Identifier';
      inputRuntimeReferences(statement).forEach(onlyExports ? keep : use);
    }
  }
  const usedByClient = new Set(live);
  const named = new Set<string>();
  const name = (binding: string) => {
    if (!candidates.has(binding) || named.has(binding)) return;
    named.add(binding);
    const { dependencies, group } = definitions.get(binding)!;
    for (const dependency of dependencies) if (!group?.has(dependency)) name(dependency);
  };
  clientRoots.forEach(name);
  for (const [name, definition] of definitions) {
    if (!definition.exported) continue;
    if (candidates.has(name) && !usedByClient.has(name)) onExport?.(name);
    keep(name);
  }
  for (const name of privateRoots) {
    const definition = definitions.get(name);
    const shared = named.has(name) && !authorizeRoots.has(name);
    if (definition && live.has(name) && !definition.importSource && !shared) {
      throw new Error(`[Cossack Security] Server input binding '${name}' remains reachable from client code. Remove its export, or move what the browser uses to its own binding.`);
    }
  }
  const removed = new Set([...candidates].filter(name => !live.has(name)));
  const privateImportSources = new Set([...removed].filter(name=>privateDependencies.has(name))
    .map(name=>definitions.get(name)?.importSource).filter((source):source is string=>!!source));
  for (const name of removed) {
    if (!privateDependencies.has(name)) continue;
    const source = definitions.get(name)?.importSource;
    if (!source || VALIDATOR_PACKAGE.test(source) || isServerOnlyImportSource(source)) continue;
    const left = [...definitions].filter(([binding, definition]) => definition.importSource === source && !definition.typeOnly && !removed.has(binding));
    const retained = left.length > 0 && !left.some(([binding]) => privateRoots.has(binding) && !authorizeRoots.has(binding));
    const sideEffect = program.body.some((statement:any) => statement.type === 'ImportDeclaration'
      && statement.source.value === source && !statement.specifiers.length);
    if (retained || sideEffect) {
      throw new Error(`[Cossack Security] Server input module ${JSON.stringify(source)} is also reachable from client code. Put private contracts in a separate module or declare them locally.`);
    }
  }
  const edits: Array<{start:number;end:number;replacement:string}> = [];
  for (const statement of program.body) {
    if (statement.type === 'VariableDeclaration') {
      const remaining = statement.declarations.filter((node:any) => ![...inputBindingNames(node.id)].some(name=>removed.has(name)));
      if (remaining.length !== statement.declarations.length) edits.push({start:statement.start,end:statement.end,
        replacement:remaining.length ? `${statement.kind} ${remaining.map((node:any)=>code.slice(node.start,node.end)).join(', ')};` : ''});
    } else if (['FunctionDeclaration', 'ClassDeclaration'].includes(statement.type) && removed.has(statement.id?.name)) {
      edits.push({start:statement.start,end:statement.end,replacement:''});
    } else if (statement.type === 'ImportDeclaration') {
      const remaining=statement.specifiers.filter((node:any)=>!removed.has(node.local.name));
      const typeOnly=statement.importKind==='type'||remaining.every((node:any)=>node.importKind==='type');
      const privateTypeOnly=remaining.length>0&&typeOnly&&statement.importKind!=='type'
        &&privateImportSources.has(String(statement.source.value));
      if (remaining.length !== statement.specifiers.length || privateTypeOnly) {
        // With verbatimModuleSyntax an import without values still runs the module, so remove it.
        const defaults=remaining.filter((node:any)=>node.type==='ImportDefaultSpecifier').map((node:any)=>node.local.name);
        const namespace=remaining.filter((node:any)=>node.type==='ImportNamespaceSpecifier').map((node:any)=>`* as ${node.local.name}`);
        const named=remaining.filter((node:any)=>node.type==='ImportSpecifier').map((node:any)=>{
          if(!typeOnly)return code.slice(node.start,node.end);
          const imported=code.slice(node.imported.start,node.imported.end),local=code.slice(node.local.start,node.local.end);
          return imported===local?imported:`${imported} as ${local}`;
        });
        const parts=[...defaults,...namespace,...(named.length?[`{ ${named.join(', ')} }`]:[])];
        edits.push({start:statement.start,end:statement.end,replacement:remaining.length?`import ${typeOnly?'type ':''}${parts.join(', ')} from ${JSON.stringify(statement.source.value)};`:''});
      }
    }
  }
  for (const edit of edits.sort((a,b)=>b.start-a.start)) code=code.slice(0,edit.start)+edit.replacement+code.slice(edit.end);
  return module.with(code);
}

function stripServerActionInput(module: ParsedModule): {code:string;bindings:Set<string>;authorize:Set<string>} {
  const inputs=new Set<string>();
  const authorize=new Set<string>();
  let { code } = module;
  const { program } = module;
  if (!program) return {code,bindings:inputs,authorize};
  const aliases = new Set(['Server']);
  const namespaces = new Set<string>();
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.source?.value !== '@cossackframework/core') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.imported?.name === 'Server') aliases.add(specifier.local.name);
      if (specifier.type === 'ImportNamespaceSpecifier') namespaces.add(specifier.local.name);
    }
  }
  const typed = typedDecoratorBindings(program);
  for (const [alias, name] of typed.aliases) if (name === 'Server') aliases.add(alias);
  typed.namespaces.forEach(name => namespaces.add(name));
  const replacements: Array<{ start: number; end: number; replacement: string }> = [];
  for (const cls of frameworkClasses(program, module.imported)) {
    for (const member of cls.body.body) {
      for (const decorator of member.decorators ?? []) {
        const call = unwrapExpression(decorator.expression);
        if (call?.type !== 'CallExpression') continue;
        const callee = unwrapExpression(call.callee);
        if (!(callee.type === 'Identifier' && aliases.has(callee.name)) &&
            !(callee.type === 'MemberExpression' && namespaces.has(callee.object?.name) && !callee.computed && callee.property?.name === 'Server') &&
            typedMemberDecorator(callee) !== 'Server') continue;
        const argument = call.arguments[0];
        if (!argument) continue;
        if (argument.type !== 'ObjectExpression' || argument.properties.some((p: any) => p.type !== 'Property' || p.computed)) {
          throw new Error('[Cossack Security] @Server options must be a static object literal so input validators can be removed from the client.');
        }
        for (const property of argument.properties) {
          if (['input', 'authorize'].includes(memberKeyName(property.key) ?? '')) {
            inputRuntimeReferences(property.value).forEach(name=>(memberKeyName(property.key)==='input'?inputs:authorize).add(name));
            replacements.push({ start: property.start, end: property.end, replacement: `${memberKeyName(property.key)}: undefined` });
          }
        }
      }
    }
  }
  for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
    code = code.slice(0, replacement.start) + replacement.replacement + code.slice(replacement.end);
  }
  return {code,bindings:new Set([...inputs,...authorize]),authorize:new Set([...authorize].filter(name=>!inputs.has(name)))};
}

export function transformCossackClass(
  code: string,
  id: string,
  isClientSafeMethodFn: (decorators: string[], methodName: string, builtinMethods: ReadonlySet<string>) => boolean,
  builtinMethods: ReadonlySet<string>,
  devWarning: boolean,
  discovery: ClassDiscoveryOptions = { file: id },
): string {
  return stripClientClasses(new ParsedModule(code).discover(discovery), id, isClientSafeMethodFn, builtinMethods, devWarning).code;
}

function stripClientClasses(
  module: ParsedModule,
  id: string,
  isClientSafeMethodFn: (decorators: string[], methodName: string, builtinMethods: ReadonlySet<string>) => boolean,
  builtinMethods: ReadonlySet<string>,
  devWarning: boolean,
  onExport?: (name: string) => void,
): ParsedModule {
  const staticParams = stripSsgStaticParams(module, id);
  module = module.with(staticParams.code);
  const serverInput = stripServerActionInput(module);
  module = module.with(serverInput.code);
  const bodyDependencies = new Set([...serverInput.bindings, ...staticParams.bindings]);

  const { code, program } = module;
  if (!program) {
    throw new Error(`[Cossack Security] Could not parse ${id}; refusing to emit unstripped client code.`);
  }
  assertNoHiddenFrameworkClass(program, module.imported);
  assertClassifiableClasses(module, id, isClientSafeMethodFn, builtinMethods);

  type Replacement = { start: number; end: number; replacement: string };
  const replacements: Replacement[] = [];
  let rpcTypeName = 'RpcCall';
  const existingRpcImport = program.body.flatMap((s: any) => s.type === 'ImportDeclaration' &&
    s.source?.value === '@cossackframework/core' ? s.specifiers : [])
    .find((s: any) => s.imported?.name === 'RpcCall');
  if (existingRpcImport) rpcTypeName = existingRpcImport.local.name;
  else {
    let suffix = 0;
    while (new RegExp(`\\b${rpcTypeName}\\b`).test(code)) rpcTypeName = `__CossackRpcCall${++suffix}`;
  }
  let needsRpcType = false;

  const selected = frameworkClasses(program, module.imported);
  for (const cls of findClasses(program)) {
    if (!selected.has(cls)) continue;

    const className = classNameOf(program, cls) ?? 'Anonymous';

    const { methods, preserved } = analyzeClassMethods(
      cls, code, program, isClientSafeMethodFn, builtinMethods,
    );
    const leaked = strippedMethodValues(cls, methods, preserved);
    if (leaked.length) {
      const first = leaked[0]!;
      const line = code.slice(0, first.start).split('\n').length;
      throw new Error(`[Cossack Security] ${id}:${line}: ${className}.${first.from}() passes this.${first.method}, which the browser build removes, ` +
        `so the browser would throw when it is called. Call it as this.${first.method}(...) inside ${first.from}(), or mark ${first.method}() with @Client(). ` +
        'See docs/client-bundle.md#transitive-preservation-helpers-called-from-client-safe-methods.');
    }
    const serverOnlyMethods = extractServerOnlyMethodNames(methods, preserved);

    for (const m of methods) {
      // An instance method that stays does not keep a static method with the same name.
      const otherMethodStays = m.isStatic && methods.some(other => !other.isStatic && other.name === m.name) &&
        !isClientSafeMethodFn(m.decorators, m.name, NO_BUILTIN_METHODS);
      if (preserved.has(m.name) && !otherMethodStays) continue;
      // A template can use `this.handler` without a call, so a field that is not an RPC stays.
      if (m.fieldValueStart !== undefined && !m.hasServerDecorator) continue;
      inputRuntimeReferences(m.member.value).forEach(name => bodyDependencies.add(name));

      const callType = m.hasServerDecorator && m.fieldValueStart === undefined
        ? clientCallType(m)?.replace(/^RpcCall/, rpcTypeName) : undefined;
      if (callType && m.returnTypeStart !== undefined && m.returnTypeEnd !== undefined) {
        needsRpcType = true;
        replacements.push({ start: m.returnTypeStart, end: m.returnTypeEnd, replacement: `: ${callType}` });
        // With `async` or `*` kept, the proxy's result gets wrapped or lost.
        const prefix = code.slice(m.modifierStart, m.modifierEnd);
        replacements.push({ start: m.modifierStart!, end: m.modifierEnd!,
          replacement: prefix.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|\basync\b|\*/g,
            token => token.startsWith('/') ? token : '') });
      }

      if (m.fieldValueStart !== undefined) {
        const stub = createFieldStub(m.name, className, devWarning, !!m.fieldIsAsync, m.fieldKind === 'function');
        replacements.push({ start: m.fieldValueStart, end: m.fieldValueEnd!, replacement: stub });
      } else {
        const stub = createStub(m.name, className, devWarning);
        // Default values and parameter types can hold or import server code. The stub reads `arguments`.
        const params = m.member.value.params ?? [];
        if (params.length) {
          const first = params[0].decorators?.[0]?.start ?? params[0].start;
          replacements.push({ start: Math.min(first, params[0].start), end: params.at(-1).end, replacement: '_?: any' });
        }
        replacements.push({
          start: m.bodyStart + 1,
          end: m.bodyEnd - 1,
          replacement: stub.slice(1, -1),
        });
      }
    }

    const metadataInjection = createMetadataInjection(serverOnlyMethods);
    if (metadataInjection) {
      replacements.push(...appendMetadataRegistration(cls, metadataInjection));
    }
  }

  if (replacements.length === 0) return stripInputDependencies(module, bodyDependencies, serverInput.bindings, serverInput.authorize, onExport);

  if (needsRpcType && !existingRpcImport) {
    const firstImport = program.body.find((s: any) => s.type === 'ImportDeclaration');
    const anchor = firstImport ? firstImport.end : 0;
    const importText = `\nimport type { RpcCall${rpcTypeName === 'RpcCall' ? '' : ` as ${rpcTypeName}`} } from '@cossackframework/core';\n`;
    replacements.push({ start: anchor, end: anchor, replacement: importText });
  }

  let result = code;
  for (const r of [...replacements].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, r.start) + r.replacement + result.slice(r.end);
  }
  return stripInputDependencies(module.with(result), bodyDependencies, serverInput.bindings, serverInput.authorize, onExport);
}

function findConstructor(cls: any): any | null {
  for (const member of cls?.body?.body ?? []) {
    if (member.type === 'MethodDefinition' && member.kind === 'constructor') {
      return member;
    }
  }
  return null;
}

/** Removes generateStaticParams, which runs only in the build. Fails when it cannot remove it. */
export function stripSsgGenerateStaticParams(code: string, id = 'module'): string {
  return stripSsgStaticParams(new ParsedModule(code), id).code;
}

const STATIC_PARAMS_KEY = 'generateStaticParams';
const STRIPPED_STATIC_PARAMS = 'async () => []';

function propertyKeyName(property: any): string | null {
  if (property?.type !== 'Property') return null;
  if (property.computed) {
    const key = unwrapExpression(property.key);
    if (key?.type === 'Literal' && typeof key.value === 'string') return key.value;
    if (key?.type === 'TemplateLiteral' && !key.expressions?.length) return key.quasis?.[0]?.value?.cooked ?? null;
    return null;
  }
  return memberKeyName(property.key);
}

function stripSsgStaticParams(module: ParsedModule, id: string): { code: string; bindings: Set<string> } {
  const bindings = new Set<string>();
  const { code } = module;
  if (!code.includes(STATIC_PARAMS_KEY)) return { code, bindings };
  const { program } = module;
  if (!program) return { code, bindings };

  const objectBindings = new Map<string, any>();
  for (const statement of program.body ?? []) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue;
    for (const declarator of declaration.declarations) {
      const init = unwrapExpression(declarator.init);
      if (declarator.id?.type === 'Identifier' && init?.type === 'ObjectExpression') objectBindings.set(declarator.id.name, init);
    }
  }
  const objectOf = (node: any, seen: Set<any>): any | null => {
    node = unwrapExpression(node);
    if (node?.type === 'Identifier') node = objectBindings.get(node.name);
    return node?.type === 'ObjectExpression' && !seen.has(node) ? node : null;
  };

  const replacements = new Map<number, { start: number; end: number; replacement: string }>();
  const stripped = new Set<any>();
  const stripProperty = (property: any) => {
    if (stripped.has(property)) return;
    stripped.add(property);
    const value = property.value;
    const whole = property.method || property.shorthand || property.kind !== 'init';
    inputRuntimeReferences(property.shorthand ? { type: 'ExpressionStatement', expression: value } : value)
      .forEach(name => bindings.add(name));
    replacements.set(whole ? property.start : value.start, whole
      ? { start: property.start, end: property.end, replacement: `${STATIC_PARAMS_KEY}: ${STRIPPED_STATIC_PARAMS}` }
      : { start: value.start, end: value.end, replacement: STRIPPED_STATIC_PARAMS });
  };
  const visitOptions = (object: any, seen: Set<any>) => {
    seen.add(object);
    for (const property of object.properties ?? []) {
      if (property.type === 'SpreadElement') {
        const spread = objectOf(property.argument, seen);
        if (spread) visitOptions(spread, seen);
        continue;
      }
      if (propertyKeyName(property) !== 'ssg') continue;
      const ssg = objectOf(property.value, seen);
      if (ssg) visitSsg(ssg, seen);
    }
  };
  const visitSsg = (object: any, seen: Set<any>) => {
    seen.add(object);
    for (const property of object.properties ?? []) {
      if (property.type === 'SpreadElement') {
        const spread = objectOf(property.argument, seen);
        if (spread) visitSsg(spread, seen);
      } else if (propertyKeyName(property) === STATIC_PARAMS_KEY) {
        stripProperty(property);
      }
    }
  };
  for (const cls of [...classIndex(program).outer, ...classIndex(program).nested]) {
    for (const decorator of cls.decorators ?? []) {
      const call = unwrapExpression(decorator.expression);
      if (call?.type !== 'CallExpression') continue;
      const options = objectOf(call.arguments?.[0], new Set());
      if (options) visitOptions(options, new Set());
    }
  }

  const leftover = (node: any, parent?: any): any | null => {
    if (!node || typeof node.type !== 'string' || node.type.startsWith('TS')) return null;
    if (node.type === 'Property' && parent?.type !== 'ObjectPattern' &&
        propertyKeyName(node) === STATIC_PARAMS_KEY && !stripped.has(node)) return node;
    if (node.type === 'MemberExpression' && memberPropertyName(node) === STATIC_PARAMS_KEY &&
        parent?.type === 'AssignmentExpression' && parent.left === node) return node;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent' || key === 'typeAnnotation' || key === 'typeParameters' || key === 'typeArguments' || key === 'returnType') continue;
      for (const child of Array.isArray(value) ? value : [value]) {
        const found = child && typeof (child as any).type === 'string' ? leftover(child, node) : null;
        if (found) return found;
      }
    }
    return null;
  };
  for (const statement of program.body ?? []) {
    const found = leftover(statement);
    if (!found) continue;
    const line = code.slice(0, found.start).split('\n').length;
    throw new Error(
      `[Cossack Security] ${id}:${line}: generateStaticParams is not inside the ssg options of a @Page() or ` +
      '@Component() decorator call, so the client build cannot strip it. Write the options inline in the ' +
      'decorator call, or in a module-level const object that the decorator call names. ' +
      'See docs/client-bundle.md#ssg-generatestaticparams.',
    );
  }

  if (replacements.size === 0) return { code, bindings };

  let result = code;
  for (const r of [...replacements.values()].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, r.start) + r.replacement + result.slice(r.end);
  }
  return { code: result, bindings };
}

export function isClientSafeMethod(
  decorators: string[],
  methodName: string,
  builtinMethods: ReadonlySet<string>
): boolean {
  if (decorators.some((d) => /^@(?:Server|ServerTask|__CossackServerResource)\b/.test(d))) return false;
  if (decorators.some((d) =>
    /^@(?:Client|ClientTask|Optimistic|Shared|On(?:Event|Document|Window)?|PreventNavigation|VisibleTask|Task)\b/.test(d)
  )) return true;
  return builtinMethods.has(methodName);
}

export default cossackSecurityPlugin;

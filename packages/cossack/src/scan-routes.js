import { inspectRuntimeMetadata } from './runtime-metadata.js';
import { resolveDeclarationDispatch } from './member-dispatch.js';
import { followDefaultExport, resolveImportedInheritance } from './inheritance.js';
import { inspectScaffoldMetadata } from './project-metadata.js';
import { inspectServiceOwnership } from './service-ownership.js';
import fs from 'node:fs';
import path from 'node:path';
import { extractMethodClassificationsFromAst } from './page-options-ast.js';
import { extractPageOptionsFromAst, inspectDefaultClassExport, isHttpHandlerModule, inspectApiContractsFromAst, inspectMarkdownPageOptions } from './page-options-ast.js';
import { filePathToHttpRoute, classifyRoute, resolveLayoutPaths, resolveNearestSpecialPage, routeParameters } from '@cossackframework/framework/route-ids';
import { discoverRoutes, scanPagesDir } from '@cossackframework/framework/route-codegen';
export { filePathToHttpRoute, classifyRoute, scanPagesDir };


function dirScope(filePath) {
  const rel = filePath.replace('/src/pages/', '');
  const parts = rel.split('/');
  parts.pop();
  return '/src/pages/' + parts.join('/');
}

export function buildRouteModel(projectRoot, options = {}) {
  const manifest = discoverRoutes(projectRoot, options.includeMarkdown ?? false);
  const pages = manifest.routes.map(descriptor => ({
    filePath: descriptor.filePath, route: descriptor.pattern, kind: descriptor.kind,
    name: descriptor.name, routeId: descriptor.routeId, params: descriptor.parameters,
    layoutPaths: descriptor.layoutPaths, errorBoundary: descriptor.errorBoundary,
    notFoundBoundary: descriptor.notFoundBoundary, addressable: descriptor.addressable,
    ...(manifest.packages?.[descriptor.filePath] ? { package: manifest.packages[descriptor.filePath] } : {}),
  }));
  const layouts = manifest.layoutKeys.map(filePath => ({ filePath, scope: dirScope(filePath), routeId: manifest.filePathToId[filePath],
    ...(manifest.packages?.[filePath] ? { package: manifest.packages[filePath] } : {}) }));
  return { pages, layouts, manifest };
}

export const layoutStackForPage = resolveLayoutPaths;
export const extractRouteParams = routeParameters;


export function extractPageOptions(source) {
  if (!source) return { transport: null, ssg: null, middlewares: 0, services: [], decoratorLine: null };
  const decorator = source.match(/@Page\(\s*\{([\s\S]*?)\}\s*\)/);
  if (!decorator) return { transport: null, ssg: null, middlewares: 0, services: [], decoratorLine: null };
  const body = decorator[1];
  const transport = body.match(/transport\s*:\s*['"](http|sse|websocket)['"]/);
  const ssg = body.match(/ssg\s*:\s*(true|false)/);
  const middlewares = body.match(/middlewares\s*:\s*\[([\s\S]*?)\]/);
  const services = body.match(/services\s*:\s*\[([^\]]*)\]/);
  return {
    transport: transport ? transport[1] : null,
    ssg: ssg ? ssg[1] === 'true' : null,
    middlewares: middlewares ? countTopLevelEntries(middlewares[1]) : 0,
    services: services
      ? services[1].split(',').map(name => name.trim()).filter(name => /^[A-Za-z_$][\w$]*$/.test(name))
      : [],
    decoratorLine: source.slice(0, decorator.index).split('\n').length,
  };
}

function countTopLevelEntries(text) {
  let depth = 0;
  let entries = 0;
  let inString = null;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === inString && text[i - 1] !== '\\') inString = null;
      continue;
    }
    if (char === '\'' || char === '"' || char === '`') { inString = char; continue; }
    if (char === '[' || char === '(' || char === '{') depth++;
    else if (char === ']' || char === ')' || char === '}') depth--;
    else if (char === ',' && depth === 0) entries++;
  }
  return /\S/.test(text) ? entries + 1 : 0;
}

export function nearestSpecialPage(pageFilePath, pages, type) {
  return resolveNearestSpecialPage(pageFilePath, pages.map(page => page.filePath), type);
}

const projectFile = (root, absolute) => '/' + path.relative(root, absolute).split(path.sep).join('/');

async function readSource(projectRoot, manifest, filePath) {
  // Plugin pages have a /src/pages/ key, but the file is in src/plugins/<name>/pages/.
  const absolute = path.join(projectRoot, (manifest.sources?.[filePath] ?? filePath).slice(1));
  return { absolute, source: await fs.promises.readFile(absolute, 'utf8') };
}

async function markdownPage(projectRoot, manifest, page, layouts) {
  let facts;
  try { facts = await inspectMarkdownPageOptions((await readSource(projectRoot, manifest, page.filePath)).source); }
  catch { facts = { ssg: null, reason: 'The page source could not be read.' }; }
  const reason = 'The framework makes the component of a Markdown page.';
  return {
    ...page, routeStyle: 'markdown', layouts, transport: 'http', stateful: null, ssg: facts.ssg, middlewares: 0, services: [],
    serverMethods: [], clientMethods: [], strippedMethods: [], members: [], inheritedDeclarations: [],
    declarationDispatch: { status: 'not-applicable', scope: reason, members: [] },
    inheritance: { status: 'not-applicable', bases: [] },
    methodExtraction: { method: 'not-applicable', reason },
    moduleExport: { status: 'resolved', reason },
    extraction: { method: facts.reason ? 'unknown' : 'frontmatter', reason: facts.reason },
    source: page.filePath,
  };
}

export async function buildEffectiveRouteModel(projectRoot, options = {}) {
  const scaffold = await inspectScaffoldMetadata(projectRoot);
  const includeMarkdown = options.includeMarkdown ?? scaffold.recipe?.features?.some(feature => feature.name === 'markdown') ?? false;
  const model = buildRouteModel(projectRoot, { includeMarkdown });
  const layoutKeys = model.layouts.map((layout) => layout.filePath);
  const idFor = filePath => model.manifest.filePathToId[filePath] ?? null;
  const pages = [];
  for (const page of model.pages) {
    if (/\.mdx?$/.test(page.filePath)) {
      pages.push(await markdownPage(projectRoot, model.manifest, { ...page, routeId: idFor(page.filePath) }, layoutStackForPage(page.filePath, layoutKeys)));
      continue;
    }
    let options = { transport: null, ssg: null, middlewares: 0, services: [], decoratorLine: null };
    let file = page.filePath;
    let moduleExport = { status: 'unknown', reason: 'The source could not be read.' };
    let method = 'unknown';
    let reason = null;
    let methods = { methods: [] };
    let routeStyle = 'component';
    let apiContracts = null;
    try {
      const own = await readSource(projectRoot, model.manifest, page.filePath);
      const { absolute, source } = await followDefaultExport(own.source, own.absolute).catch(() => own);
      if (absolute !== own.absolute) file = projectFile(projectRoot, absolute);
      if (await isHttpHandlerModule(source)) {
        routeStyle = 'http-handlers';
        apiContracts = await inspectApiContractsFromAst(source, page.filePath);
      }
      moduleExport = await inspectDefaultClassExport(source);
      const ast = await extractPageOptionsFromAst(source);
      if (ast === null) {
        reason = 'The TypeScript parser is unavailable; route options are unknown.';
      } else if (ast.method === 'ast') {
        options = { services: [], middlewares: 0, transport: null, ssg: null, ...ast.options,
          decoratorLine: ast.decoratorLine ?? null };
        method = 'ast';
      } else {
        method = 'unknown';
        reason = ast.reason ?? 'The @Page options could not be resolved statically.';
      }
      methods = await extractMethodClassificationsFromAst(source, file, absolute) ?? { methods: [], reason: 'The TypeScript parser is unavailable.' };
      methods = await resolveImportedInheritance(source, absolute, file, methods);
    } catch {
      method = 'unknown';
      reason = 'The page source could not be read.';
    }
    if (routeStyle === 'http-handlers') {
      options = { transport: 'http', ssg: null, middlewares: 0, services: [], decoratorLine: null };
      method = 'ast';
      reason = 'Functional HTTP handler module; component metadata does not apply.';
      methods = { methods: [], method: 'not-applicable', reason, inheritance: { status: 'not-applicable', bases: [] } };
    }
    pages.push({
      ...page,
      routeStyle,
      ...(apiContracts ? { apiContracts } : {}),
      routeId: idFor(page.filePath),
      params: page.params,
      layouts: routeStyle === 'http-handlers' ? [] : layoutStackForPage(page.filePath, layoutKeys),
      errorBoundary: page.errorBoundary,
      notFoundBoundary: page.notFoundBoundary,
      transport: options.transport,
      stateful: options.stateful ?? null,
      ssg: options.ssg,
      middlewares: options.middlewares,
      services: options.services,
      serverMethods: methods.methods?.filter(entry => entry.kind === 'server') ?? [],
      clientMethods: methods.methods?.filter(entry => entry.kind === 'client') ?? [],
      strippedMethods: methods.methods?.filter(entry => entry.kind === 'stripped') ?? [],
      declarationDispatch: routeStyle === 'http-handlers'
        ? { status: 'not-applicable', scope: 'Functional HTTP handlers do not use component dispatch.', members: [] }
        : resolveDeclarationDispatch(methods, page.filePath),
      members: methods.members ?? [],
      inheritance: methods.inheritance ?? { status: 'unresolved', bases: [] },
      inheritedDeclarations: methods.inheritedDeclarations ?? [],
      methodExtraction: { method: methods.method ?? 'unknown', reason: methods.reason ?? null },
      moduleExport,
      extraction: { method, reason },
      source: options.decoratorLine
        ? `${file}:${options.decoratorLine}`
        : page.filePath,
    });
  }
  const layouts = [];
  for (const layout of model.layouts) {
    let options = { transport: null, ssg: null, middlewares: 0, services: [], decoratorLine: null };
    let file = layout.filePath;
    let moduleExport = { status: 'unknown', reason: 'The source could not be read.' };
    let method = 'unknown';
    let reason = null;
    try {
      const own = await readSource(projectRoot, model.manifest, layout.filePath);
      const { absolute, source } = await followDefaultExport(own.source, own.absolute).catch(() => own);
      if (absolute !== own.absolute) file = projectFile(projectRoot, absolute);
      moduleExport = await inspectDefaultClassExport(source);
      const ast = await extractPageOptionsFromAst(source);
      if (ast === null) {
        reason = 'The TypeScript parser is unavailable; route options are unknown.';
      } else if (ast.method === 'ast') {
        options = { services: [], middlewares: 0, transport: null, ssg: null, ...ast.options,
          decoratorLine: ast.decoratorLine ?? null };
        method = 'ast';
      } else {
        method = 'unknown';
        reason = ast.reason ?? 'The @Page options could not be resolved statically.';
      }
    } catch {
      method = 'unknown';
      reason = 'The layout source could not be read.';
    }
    layouts.push({
      ...layout,
      middlewares: method === 'ast' ? options.middlewares : null,
      services: options.services,
      moduleExport,
      extraction: { method, reason },
      source: options.decoratorLine ? `${file}:${options.decoratorLine}` : layout.filePath,
    });
  }
  const serviceOwnership = await inspectServiceOwnership(projectRoot, layouts.map(layout => layout.filePath));
  for (const layout of layouts) {
    layout.serviceOwnership = serviceOwnership.get(layout.filePath) ?? {
      method: 'typescript-source', status: 'unknown', services: [],
      reason: 'The TypeScript source resolver did not return ownership facts for this layout.',
    };
  }
  for (const page of pages) {
    page.middlewareStack = [
      ...page.layouts.map(filePath => {
        const layout = layouts.find(candidate => candidate.filePath === filePath);
        return { source: layout?.source ?? filePath, count: layout?.middlewares ?? null };
      }),
      { source: page.source, count: page.extraction.method === 'unknown' ? null : page.middlewares },
    ];
    page.layoutAndPageMiddlewareCount = page.middlewareStack.every(entry => entry.count !== null)
      ? page.middlewareStack.reduce((total, entry) => total + entry.count, 0) : null;
  }
  return { pages, layouts, scaffold, manifest: model.manifest, routeModel: model, discovery: { includeMarkdown }, runtime: await inspectRuntimeMetadata(projectRoot, pages, options.mode,
    scaffold.recipe?.capabilityRequirements ?? []) };
}

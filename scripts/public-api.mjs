/** Writes the exported names and types of the public imports in docs/versioning.md to `api/`, or compares them.
Usage: node scripts/public-api.mjs [--update] */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ts = createRequire(path.join(repository, 'packages/cossack/package.json'))('typescript-api');
const printer = ts.createPrinter({ removeComments: true });
const HIDDEN = ts.ModifierFlags.Private;

/** Every public import with its package folder and type entry. */
export function publicEntries(root = repository) {
  const documented = fs.readFileSync(path.join(root, 'docs/versioning.md'), 'utf8').split('## Public API')[1]
    .matchAll(/`((?:@cossackframework\/|cossack\/)[^`]+)`/g);
  const packages = new Map(fs.readdirSync(path.join(root, 'packages')).flatMap(directory => {
    const file = path.join(root, 'packages', directory, 'package.json');
    if (!fs.existsSync(file)) return [];
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    return [[manifest.name, { directory, exports: manifest.exports ?? {} }]];
  }));
  const entries = [];
  for (const [, specifier] of documented) {
    const name = [...packages.keys()].filter(key => specifier === key || specifier.startsWith(key + '/')).sort((a, b) => b.length - a.length)[0];
    const { directory, exports } = packages.get(name);
    const key = '.' + specifier.slice(name.length);
    let target = exports[key];
    if (target === undefined) for (const [pattern, value] of Object.entries(exports)) {
      if (pattern.endsWith('/*') && key.startsWith(pattern.slice(0, -1))) target = value.replace('*', key.slice(pattern.length - 1));
    }
    const file = typeof target === 'string' ? target : target?.types ?? target?.import;
    if (/\.css$/.test(file)) continue;
    entries.push({ specifier, directory, file: path.join(root, 'packages', directory, file) });
  }
  return entries;
}

const oneLine = text => text.replace(/\s+/g, ' ').replace(/;? \}/g, ' }').trim();

/** Describes the entries of one package, then the types that the exports use and that no entry exports. */
export function describePackage(program, entries) {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entries[0].file);
  const resolve = symbol => symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const modules = entries.map(({ specifier, file }) => {
    const module = checker.getSymbolAtLocation(program.getSourceFile(file));
    const exported = module ? checker.getExportsOfModule(module).filter(symbol => !symbol.name.startsWith('_')
      && !resolve(symbol).getJsDocTags(checker).some(tag => tag.name === 'internal')) : [];
    return { specifier, exported: exported.sort((a, b) => a.name < b.name ? -1 : 1) };
  });
  const known = new Set(modules.flatMap(({ exported }) => exported.map(resolve)));
  const described = new Map();
  const queue = [];
  const home = packageOf(entries[0].file);

  const use = symbol => {
    if (!symbol) return;
    const target = resolve(symbol);
    if (known.has(target) || target.flags & ts.SymbolFlags.TypeParameter) return;
    if (!(target.flags & (ts.SymbolFlags.Type | ts.SymbolFlags.Value)) || !target.declarations?.length) return;
    const declaration = target.declarations[0];
    if (packageOf(declaration.getSourceFile().fileName) !== home || !ts.isSourceFile(declaration.parent) && !ts.isModuleBlock(declaration.parent)
      && !(ts.isVariableDeclaration(declaration) && ts.isSourceFile(declaration.parent.parent.parent))) return;
    known.add(target);
    queue.push(target);
  };
  const written = node => {
    const visit = child => {
      if (ts.isIdentifier(child)) use(checker.getSymbolAtLocation(child));
      ts.forEachChild(child, visit);
    };
    visit(node);
    return oneLine(printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()));
  };
  // The compiler orders an inferred union by when it met the members.
  const sorted = node => ts.visitEachChild(node, child => {
    const next = sorted(child);
    if (!ts.isUnionTypeNode(next)) return next;
    const text = item => printer.printNode(ts.EmitHint.Unspecified, item, source);
    return ts.factory.updateUnionTypeNode(next, ts.factory.createNodeArray([...next.types].sort((a, b) => text(a) < text(b) ? -1 : 1)));
  }, undefined);
  const inferred = (type, at) => {
    const node = checker.typeToTypeNode(type, at, ts.NodeBuilderFlags.NoTruncation | ts.NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope);
    if (!node) return 'unknown';
    const visit = child => { if (ts.isIdentifier(child)) use(child.symbol); ts.forEachChild(child, visit); };
    visit(node);
    const wrapped = sorted(ts.factory.createTypeLiteralNode([ts.factory.createPropertySignature(undefined, 'x', undefined, node)]));
    return oneLine(printer.printNode(ts.EmitHint.Unspecified, wrapped.members[0].type, source));
  };
  const typeOf = (declaration, symbol) => declaration.type ? written(declaration.type)
    : inferred(symbol ? checker.getTypeOfSymbolAtLocation(symbol, declaration) : checker.getTypeAtLocation(declaration), declaration);
  const generics = declaration => declaration.typeParameters?.length ? `<${declaration.typeParameters.map(written).join(', ')}>` : '';
  const call = declaration => {
    const parameters = declaration.parameters.map((parameter, index) => {
      const name = ts.isIdentifier(parameter.name) ? parameter.name.text : `arg${index}`;
      const optional = parameter.questionToken || parameter.initializer ? '?' : '';
      return `${parameter.dotDotDotToken ? '...' : ''}${name}${optional}: ${typeOf(parameter)}`;
    });
    const signature = checker.getSignatureFromDeclaration(declaration);
    const result = ts.isConstructorDeclaration(declaration) ? ''
      : `: ${declaration.type ? written(declaration.type) : signature ? inferred(signature.getReturnType(), declaration) : 'unknown'}`;
    return `${generics(declaration)}(${parameters.join(', ')})${result}`;
  };
  const deprecated = symbol => symbol.getJsDocTags(checker).some(tag => tag.name === 'deprecated') ? '@deprecated ' : '';
  const overloads = declarations => { const open = declarations.filter(item => !item.body); return open.length ? open : declarations; };

  const memberLines = members => {
    const lines = [];
    for (const symbol of members) {
      const declarations = (symbol.declarations ?? []).filter(item => !(ts.getCombinedModifierFlags(item) & HIDDEN) && !(item.name && ts.isPrivateIdentifier(item.name)));
      if (!declarations.length || symbol.name.startsWith('_') && symbol.name !== '__constructor' && !symbol.name.startsWith('__@')) continue;
      const first = declarations[0];
      const flags = ts.getCombinedModifierFlags(first);
      const prefix = deprecated(symbol) + (flags & ts.ModifierFlags.Static ? 'static ' : '') + (flags & ts.ModifierFlags.Protected ? 'protected ' : '')
        + (flags & ts.ModifierFlags.Abstract ? 'abstract ' : '') + (flags & ts.ModifierFlags.Readonly ? 'readonly ' : '');
      const name = first.name ? oneLine(first.name.getText()) : '';
      const optional = first.questionToken ? '?' : '';
      if (ts.isConstructorDeclaration(first)) for (const item of overloads(declarations)) lines.push(`constructor${call(item)}`);
      else if (ts.isMethodDeclaration(first) || ts.isMethodSignature(first)) for (const item of overloads(declarations)) lines.push(`${prefix}${name}${optional}${call(item)}`);
      else if (ts.isCallSignatureDeclaration(first) || ts.isConstructSignatureDeclaration(first)) for (const item of declarations) lines.push(`${ts.isConstructSignatureDeclaration(item) ? 'new ' : ''}${call(item)}`);
      else if (ts.isIndexSignatureDeclaration(first)) for (const item of declarations) lines.push(written(item));
      else if (ts.isAccessor(first)) {
        const setter = declarations.some(ts.isSetAccessor), getter = declarations.find(ts.isGetAccessor);
        lines.push(`${prefix}${getter && !setter ? 'readonly ' : ''}${name}: ${getter?.type ? written(getter.type) : inferred(checker.getTypeOfSymbolAtLocation(symbol, first), first)}`);
      } else if (ts.isTypeParameterDeclaration(first)) continue;
      else lines.push(`${prefix}${name}${optional}: ${typeOf(first, symbol)}`);
    }
    return lines.sort().map(line => `  ${line}`);
  };

  const describe = (name, symbol) => {
    const declarations = symbol.declarations ?? [];
    const first = symbol.valueDeclaration ?? declarations[0];
    if (!first) return [`unknown ${name}`];
    const origin = packageOf(first.getSourceFile().fileName);
    if (origin !== home) return [`from ${origin}: ${name}${symbol.name === name || symbol.name === 'default' ? '' : ` = ${symbol.name}`}`];
    const mark = deprecated(symbol);
    const lines = [];
    const functions = declarations.filter(ts.isFunctionDeclaration);
    for (const item of overloads(functions)) lines.push(`${mark}function ${name}${call(item)}`);
    for (const item of declarations) {
      if (ts.isVariableDeclaration(item) || ts.isBindingElement(item)) lines.push(`${mark}const ${name}: ${typeOf(item, symbol)}`);
      else if (ts.isTypeAliasDeclaration(item)) lines.push(`${mark}type ${name}${generics(item)} = ${written(item.type)}`);
      else if (ts.isEnumDeclaration(item)) lines.push(`${mark}enum ${name}`, ...item.members.map(member => `  ${oneLine(member.getText())}`));
      else if (ts.isExportAssignment(item)) lines.push(`${mark}const ${name}: ${inferred(checker.getTypeAtLocation(item.expression), item)}`);
      else if (ts.isModuleDeclaration(item)) lines.push(`${mark}namespace ${name}`, ...checker.getExportsOfModule(symbol).map(member => `  ${member.name}`).sort());
    }
    const shapes = declarations.filter(item => ts.isClassLike(item) || ts.isInterfaceDeclaration(item));
    if (shapes.length) {
      const [shape] = shapes;
      const abstract = ts.getCombinedModifierFlags(shape) & ts.ModifierFlags.Abstract ? 'abstract ' : '';
      const heritage = shapes.flatMap(item => (item.heritageClauses ?? []).map(written)).join(' ');
      lines.push(`${mark}${abstract}${shapes.some(ts.isClassLike) ? 'class' : 'interface'} ${name}${generics(shape)}${heritage ? ' ' + heritage : ''}`,
        ...memberLines([...(symbol.members?.values() ?? [])]),
        ...(shapes.some(ts.isClassLike) ? memberLines([...(symbol.exports?.values() ?? [])].filter(item => item.name !== 'prototype')) : []));
    }
    return lines.length ? lines : [`${mark}const ${name}: ${inferred(checker.getTypeOfSymbolAtLocation(symbol, first), first)}`];
  };

  const text = [];
  for (const { specifier, exported } of modules) {
    const lines = exported.flatMap(symbol => {
      const target = resolve(symbol), first = described.get(target);
      if (first) return [`from ${first.specifier}: ${symbol.name}${first.name === symbol.name ? '' : ` = ${first.name}`}`];
      described.set(target, { specifier, name: symbol.name });
      return describe(symbol.name, target);
    });
    text.push(`# ${specifier}`, '', ...(lines.length ? lines : ['No exports.']), '');
  }
  const used = [];
  while (queue.length) { const symbol = queue.shift(); used.push([symbol.name, describe(symbol.name, symbol)]); }
  if (used.length) text.push('# Used by the exports', '', ...used.sort(([a], [b]) => a < b ? -1 : 1).flatMap(([, item]) => item), '');
  return text.join('\n');
}

function packageOf(file) {
  const inModules = file.lastIndexOf('/node_modules/');
  if (inModules !== -1) return file.slice(inModules + 14).split('/').slice(0, file.startsWith('@', inModules + 14) ? 2 : 1).join('/').replace(/^@types\//, '');
  const inPackages = /\/packages\/([^/]+)\//.exec(file);
  return inPackages ? `packages/${inPackages[1]}` : path.basename(path.dirname(file));
}

export function createProgram(files, paths = {}) {
  return ts.createProgram(files, {
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ESNext,
    lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], strict: true, skipLibCheck: true, noEmit: true, experimentalDecorators: true,
    allowImportingTsExtensions: true, exactOptionalPropertyTypes: false, types: ['node'], typeRoots: [path.join(repository, 'node_modules/@types'), path.join(repository, 'packages/database/node_modules/@types')],
    paths,
  });
}

export function publicApi() {
  const entries = publicEntries();
  const reports = new Map();
  const groups = [entries.filter(entry => !['cms', 'dashboard'].includes(entry.directory)),
    ...['dashboard', 'cms'].map(directory => entries.filter(entry => entry.directory === directory))];
  for (const group of groups) {
    const app = path.join(repository, 'packages', group[0].directory, 'app/src');
    const program = createProgram(group.map(entry => entry.file), fs.existsSync(app) ? { '@/*': [`${app}/*`] } : {});
    for (const { specifier, file } of group) {
      if (!program.getSourceFile(file)) throw new Error(`${specifier} has no ${path.relative(repository, file)}. Run pnpm build first.`);
    }
    for (const directory of new Set(group.map(entry => entry.directory))) {
      reports.set(directory, describePackage(program, group.filter(entry => entry.directory === directory)));
    }
  }
  return reports;
}

/** The lines that a report lost and gained, with the import and the export that they belong to. */
export function compareReports(before, after) {
  const read = text => {
    const lines = new Set();
    let entry = '', owner = '';
    for (const line of text.split('\n')) {
      if (line.startsWith('# ')) entry = line.slice(2);
      else if (line.startsWith('  ')) lines.add(`${entry}: ${owner} >${line.slice(1)}`);
      else if (line) { owner = line; lines.add(`${entry}: ${line}`); }
    }
    return lines;
  };
  const [old, now] = [read(before), read(after)];
  return { removed: [...old].filter(line => !now.has(line)), added: [...now].filter(line => !old.has(line)) };
}

function main() {
  const folder = path.join(repository, 'api');
  for (const name of ['dashboard', 'cms']) execFileSync('pnpm', ['--filter', `@cossackframework/${name}`, 'run', 'sync'], { cwd: repository, stdio: 'ignore' });
  const reports = publicApi();
  if (process.argv.includes('--update')) {
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder);
    for (const [name, text] of reports) fs.writeFileSync(path.join(folder, `${name}.txt`), text);
    console.log(`Wrote ${reports.size} reports to api/.`);
    return;
  }
  const names = new Set([...reports.keys(), ...fs.readdirSync(folder).map(file => file.replace(/\.txt$/, ''))]);
  let removed = [], added = [];
  for (const name of names) {
    const file = path.join(folder, `${name}.txt`);
    const difference = compareReports(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', reports.get(name) ?? '');
    removed.push(...difference.removed);
    added.push(...difference.added);
  }
  if (!removed.length && !added.length) return console.log('The public API is the same as in api/.');
  if (removed.length) console.error(`Removed or changed:\n${removed.map(line => `  - ${line}`).join('\n')}`);
  if (added.length) console.error(`New:\n${added.map(line => `  + ${line}`).join('\n')}`);
  console.error('\nThe public API differs from api/. A removed or changed line can break projects: after 1.0.0 it needs a major version.\nIf the change is intended, run pnpm api:update and commit api/.');
  process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();

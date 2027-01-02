import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript-api';
import { exists } from './fs-utils.js';

const CORE = '@cossackframework/core';
const DATABASE = '@cossackframework/database';
const CONFIG = '@cossackframework/framework/config';
/** Projects of this release or an older one have the source forms that this file changes. */
export const LAST_RELEASE_BEFORE_SOURCE_CHANGES = '1.0.0-rc.4';
/** Projects of this release or an older one read a missing setting as '' or undefined. */
export const LAST_RELEASE_BEFORE_SETTING_CHANGES = '1.0.0-rc.7';

/** Pages of new projects that nobody edited, by the hash of their old text. */
const TEMPLATE_PAGES = new Map([['77ae0a0465964adad623b172800d573d8c3a3e3f581cf9b2b79d2411dbbec6d0', 'src/pages/(public)/contact/index.ts']]);

async function newTemplatePage(text) {
  const page = TEMPLATE_PAGES.get(createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex'));
  return page && fs.readFile(new URL(`../template/${page}`, import.meta.resolve('@cossackframework/scaffold')), 'utf8');
}

const ENVIRONMENT_TYPES = `import '${CORE}';

declare module '${CORE}' {
  interface CossackRegister {
    env: Env;
  }
}
`;

const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, child => walk(child, visit));
}

/** Collects replacements of one source text and applies them from the end. */
class Edits {
  list = [];
  replace(start, end, text) { this.list.push({ start, end, text }); }
  apply(text) {
    for (const edit of this.list.sort((a, b) => b.start - a.start || b.end - a.end)) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
    return text;
  }
}

/** Local name -> imported name of the named imports from a module. */
function importedNames(source, module = CORE) {
  const names = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== module) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) names.set(item.name.text, (item.propertyName ?? item.name).text);
  }
  return names;
}

/** Adds names to the import from core, and removes the given names when nothing uses them any more. */
export function changeCoreImports(file, text, { add = [], removeUnused = [] }) {
  const source = parse(file, text);
  const present = new Set(importedNames(source).values());
  const missing = [...new Set(add)].filter(name => !present.has(name));
  const used = new Map();
  walk(source, node => {
    if (ts.isIdentifier(node) && !ts.isImportSpecifier(node.parent)) used.set(node.text, (used.get(node.text) ?? 0) + 1);
  });
  const drop = item => removeUnused.includes((item.propertyName ?? item.name).text) && !used.has(item.name.text);
  const edits = new Edits();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== CORE) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const kept = bindings.elements.filter(item => !drop(item)).map(item => item.getText(source));
    const added = statement.importClause.isTypeOnly ? [] : missing.splice(0);
    if (kept.length === bindings.elements.length && !added.length) continue;
    const names = [...kept, ...added];
    if (!names.length && !statement.importClause.name) {
      const end = text.startsWith('\n', statement.end) ? statement.end + 1 : statement.end;
      edits.replace(statement.getStart(source), end, '');
    } else {
      const lines = text.slice(bindings.getStart(source), bindings.end).includes('\n');
      edits.replace(bindings.getStart(source), bindings.end, lines ? `{\n${names.map(name => `    ${name},\n`).join('')}}` : `{ ${names.join(', ')} }`);
    }
  }
  const result = edits.apply(text);
  return missing.length ? `import { ${missing.join(', ')} } from '${CORE}';\n${result}` : result;
}

const members = (node, name) => {
  let found = false;
  walk(node, child => {
    if (ts.isPropertyAccessExpression(child) && child.expression.kind === ts.SyntaxKind.ThisKeyword && child.name.text === name) found = true;
  });
  return found;
};

/** `Cossack<Env, Options>` and `CossackService<Env>` had other type parameters. */
function changeTypeArguments(context) {
  const { source, edits, note, environments } = context;
  const names = importedNames(source);
  const declared = new Set();
  walk(source, node => {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportSpecifier(node)) declared.add(node.name.text);
  });
  const environment = (type, cls) => {
    const text = type.getText(source);
    if (type.kind === ts.SyntaxKind.AnyKeyword || type.kind === ts.SyntaxKind.UnknownKeyword || /^\{\s*\}$/.test(text)) return;
    const parameters = cls?.typeParameters?.map(parameter => parameter.name.text) ?? [];
    if (parameters.includes(text)) note(type, `${cls.name?.text ?? 'The class'} passed its type parameter ${text} to the base class as the type of the environment. Remove the parameter, and set the type in src/env.d.ts.`);
    else if (text === 'Env' && !declared.has('Env')) environments.add('Env');
    else note(type, `The environment had the type ${text.replace(/\s+/g, ' ')} here. Set one type for the project in src/env.d.ts.`);
  };
  walk(source, node => {
    const reference = ts.isExpressionWithTypeArguments(node) ? node.expression : ts.isTypeReferenceNode(node) ? node.typeName : null;
    if (!reference || !ts.isIdentifier(reference) || !node.typeArguments?.length) return;
    const base = names.get(reference.text);
    if (base !== 'Cossack' && base !== 'CossackService') return;
    const cls = ts.isHeritageClause(node.parent) && ts.isClassLike(node.parent.parent) ? node.parent.parent : null;
    const [first] = node.typeArguments;
    if (cls && base === 'Cossack' && node.typeArguments.length === 1 && !/^(?:Env|any|unknown|\{\s*\})$/.test(first.getText(source)) &&
      !cls.typeParameters?.some(parameter => parameter.name.text === first.getText(source)) &&
      members(cls, 'props') && !members(cls, 'env') && !cls.members.some(member => member.name?.getText(source) === 'props')) return;
    if (cls) environment(first, cls);
    edits.replace(reference.end, node.end, '');
  });
}

const decoratorCalls = node => (ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : [])
  .map(decorator => decorator.expression).filter(expression => ts.isCallExpression(expression) && ts.isIdentifier(expression.expression));

/** Constructor injection is gone. `injected` gets the services that the classes use. */
function changeInjection({ source, edits, note, injected, declared, imports }) {
  const names = importedNames(source);
  walk(source, node => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'services' && ts.isArrayLiteralExpression(node.initializer)) {
      for (const item of node.initializer.elements) declared.add(item.getText(source));
    }
    if (!ts.isClassLike(node)) return;
    const calls = decoratorCalls(node);
    const service = calls.find(call => names.get(call.expression.text) === 'Service');
    if (service?.arguments.length) edits.replace(service.arguments[0].getStart(source), service.arguments.at(-1).end, '');
    const base = node.heritageClauses?.find(clause => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
    const framework = calls.some(call => ['Service', 'Page', 'Component'].includes(names.get(call.expression.text))) ||
      (base && ts.isIdentifier(base) && ['Cossack', 'CossackService'].includes(names.get(base.text)));
    const constructor = node.members.find(member => ts.isConstructorDeclaration(member) && member.body);
    if (!framework || !constructor?.parameters.length) return;
    const parameters = constructor.parameters;
    const rest = constructor.body.statements.filter(statement => !(ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
      statement.expression.expression.kind === ts.SyntaxKind.SuperKeyword && !statement.expression.arguments.length));
    const used = new Set();
    walk(constructor.body, child => { if (ts.isIdentifier(child)) used.add(child.text); });
    const simple = parameters.every(parameter => parameter.modifiers?.length && ts.isIdentifier(parameter.name) && !used.has(parameter.name.text) &&
      !parameter.initializer && !parameter.questionToken && parameter.type && ts.isTypeReferenceNode(parameter.type) && !parameter.type.typeArguments);
    if (!simple) {
      note(constructor, `${node.name?.text ?? 'The class'} has constructor parameters, but Cossack creates it without arguments. Use @Inject(ServiceClass) on a field for each service.`);
      return;
    }
    const start = constructor.getStart(source);
    const indent = source.text.slice(source.text.lastIndexOf('\n', start - 1) + 1, start);
    const inject = [...names].find(([, name]) => name === 'Inject')?.[0] ?? 'Inject';
    const fields = parameters.map(parameter => {
      const type = parameter.type.getText(source);
      injected.push({ type, node: parameter, note });
      return `@${inject}(${type}) ${parameter.modifiers.map(modifier => modifier.getText(source)).join(' ')} ${parameter.name.text}!: ${type};`;
    }).join(`\n${/^\s*$/.test(indent) ? indent : ''}`);
    imports.push('Inject');
    if (rest.length) {
      edits.replace(start, start, `${fields}\n${indent}`);
      edits.replace(parameters.pos, parameters.end, '');
    } else edits.replace(start, constructor.end, fields);
  });
}

function columnType(type) {
  if (!type) return null;
  const kinds = { [ts.SyntaxKind.StringKeyword]: 'varchar', [ts.SyntaxKind.NumberKeyword]: 'integer', [ts.SyntaxKind.BooleanKeyword]: 'boolean' };
  if (kinds[type.kind]) return kinds[type.kind];
  if (ts.isUnionTypeNode(type)) {
    const parts = type.types.filter(part => part.kind !== ts.SyntaxKind.UndefinedKeyword &&
      !(ts.isLiteralTypeNode(part) && part.literal.kind === ts.SyntaxKind.NullKeyword)).map(columnType);
    return parts.length && parts.every(part => part === parts[0]) ? parts[0] : null;
  }
  if (ts.isLiteralTypeNode(type)) return ts.isStringLiteral(type.literal) ? 'varchar' : ts.isNumericLiteral(type.literal) ? 'integer' : null;
  return ts.isTypeReferenceNode(type) ? { Date: 'datetime', Uint8Array: 'blob', ArrayBuffer: 'blob' }[type.typeName.getText()] ?? null : null;
}

/** The ORM took the column type from the type of the property. */
function changeColumns({ source, edits, note }) {
  const names = importedNames(source, DATABASE);
  walk(source, node => {
    if (!ts.isPropertyDeclaration(node)) return;
    for (const call of decoratorCalls(node)) {
      if (!['Column', 'PrimaryColumn'].includes(names.get(call.expression.text))) continue;
      const [options] = call.arguments;
      if (options && !ts.isObjectLiteralExpression(options)) continue;
      if (options?.properties.some(property => property.name?.getText(source).replace(/['"]/g, '') === 'type')) continue;
      const type = options?.properties.some(ts.isSpreadAssignment) ? null : columnType(node.type);
      if (!type) note(node, `${node.name.getText(source)} needs a column type, for example @${call.expression.text}({ type: 'text' }).`);
      else if (options?.properties.length) edits.replace(options.properties[0].getStart(source), options.properties[0].getStart(source), `type: '${type}', `);
      else edits.replace(options?.getStart(source) ?? call.end - 1, call.end - 1, `'${type}'`);
    }
  });
}

/** `find()` takes the relations as an object. */
function changeRelations({ source, edits, note }) {
  walk(source, node => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || !['find', 'findOne'].includes(node.expression.name.text)) return;
    const options = node.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options)) return;
    for (const property of options.properties) {
      if (!ts.isPropertyAssignment(property) || !['with', 'relations'].includes(property.name.getText(source)) || !ts.isArrayLiteralExpression(property.initializer)) continue;
      const names = property.initializer.elements;
      if (names.every(name => ts.isStringLiteral(name) && /^[A-Za-z_$][\w$]*$/.test(name.text))) {
        edits.replace(property.getStart(source), property.end, `with: { ${names.map(name => `${name.text}: true`).join(', ')} }`);
      } else note(property, 'Write the relations as an object, such as with: { posts: true }.');
    }
  });
}

/** `@Computed()` did nothing at run time, and `websocket` is the only name of its transport. */
function changeNames({ source, edits, removed }) {
  const names = importedNames(source);
  walk(source, node => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'transport' && ts.isStringLiteral(node.initializer) && node.initializer.text === 'durable-object') {
      edits.replace(node.initializer.getStart(source) + 1, node.initializer.end - 1, 'websocket');
    }
    if (ts.isPropertyAccessExpression(node) && node.name.text === '_pendingNavigation') edits.replace(node.name.getStart(source), node.name.end, 'navigationPending');
    if (!ts.isClassLike(node)) return;
    for (const member of node.members) {
      for (const decorator of ts.canHaveDecorators(member) ? ts.getDecorators(member) ?? [] : []) {
        const call = decorator.expression;
        if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || names.get(call.expression.text) !== 'Computed') continue;
        removed.push('Computed');
        removeDecorator(source, edits, decorator);
      }
    }
    changeHooks({ source, edits, removed, names, node });
  });
}

function removeDecorator(source, edits, decorator) {
  const end = decorator.end + source.text.slice(decorator.end).match(/^\s*/)[0].length;
  edits.replace(decorator.getStart(source), end, '');
}

/** `@On('mount')` and `@On('navigate-complete')` methods ran before the hook of the class. */
function changeHooks({ source, edits, removed, names, node }) {
  const base = node.heritageClauses?.find(clause => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText(source);
  for (const [event, hook, argument] of [['mount', 'onMount', ''], ['navigate-complete', 'onNavigateComplete', 'pathname']]) {
    const methods = [];
    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member) || !member.body) continue;
      for (const decorator of ts.getDecorators(member) ?? []) {
        const call = decorator.expression;
        if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || names.get(call.expression.text) !== 'On' ||
          !call.arguments[0] || !ts.isStringLiteral(call.arguments[0]) || call.arguments[0].text !== event) continue;
        removed.push('On');
        removeDecorator(source, edits, decorator);
        methods.push(member);
      }
    }
    if (!methods.length) continue;
    const own = node.members.find(member => ts.isMethodDeclaration(member) && member.body && member.name.getText(source) === hook);
    const parameter = own?.parameters[0]?.name.getText(source) ?? argument;
    const start = methods[0].getStart(source);
    const indent = source.text.slice(source.text.lastIndexOf('\n', start - 1) + 1, start).match(/^\s*/)[0] || '  ';
    const line = `\n${indent}${/^\t/.test(indent) ? '\t' : ' '.repeat(Math.min(indent.length, 4))}`;
    const calls = methods.map(method => ts.isIdentifier(method.name) || ts.isPrivateIdentifier(method.name)
      ? `this.${method.name.text}(${method.parameters.length ? parameter : ''});` : `this[${method.name.getText(source)}](${method.parameters.length ? parameter : ''});`);
    if (own) {
      if (argument && !own.parameters.length && methods.some(method => method.parameters.length)) edits.replace(own.parameters.pos, own.parameters.end, `${argument}: string`);
      edits.replace(own.body.getStart(source) + 1, own.body.getStart(source) + 1, calls.map(call => line + call).join('') + (own.body.getText(source).includes('\n') ? '' : `\n${indent}`));
    } else {
      const inherited = base && base !== 'Cossack' ? [`super.${hook}(${argument});`] : [];
      edits.replace(start, start, `${hook}(${argument && `${argument}: string`}) {${[...inherited, ...calls].map(call => line + call).join('')}\n${indent}}\n\n${indent}`);
    }
  }
}

const SETTINGS = /\b(?:env|binding|requireEnv|requireBinding|configVariable|requireConfigVariable)\s*[(<]|\bthis\.env\b/;
const RENAMED_SETTINGS = new Map([['requireEnv', 'env'], ['requireBinding', 'binding']]);

/** Whether the code around a value expects that it can be missing. */
function acceptsMissing(node) {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) || ts.isCallExpression(parent)) return !!parent.questionDotToken;
  if (ts.isPrefixUnaryExpression(parent) || ts.isTypeOfExpression(parent)) return true;
  if (ts.isBinaryExpression(parent)) return /^(?:\?\?|\|\||&&|[!=]==?)$/.test(parent.operatorToken.getText());
  return (ts.isIfStatement(parent) && parent.expression === node) || (ts.isConditionalExpression(parent) && parent.condition === node);
}

/** A missing variable or binding is an error, unless the call gives a default. `this.env` is gone. */
function changeSettings({ source, edits, note }) {
  const local = new Set(), imported = importedNames(source, CONFIG);
  walk(source, node => {
    if (ts.isImportSpecifier(node) && !imported.has(node.name.text)) local.add(node.name.text);
    if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name && ts.isIdentifier(node.name)) local.add(node.name.text);
    if ((ts.isParameter(node) || ts.isBindingElement(node)) && node.name.getText(source) === 'binding') local.add('binding');
  });
  const clauses = [];
  walk(source, node => {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === CONFIG && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) clauses.push(node.importClause.namedBindings);
    if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword && node.name.text === 'env' && !local.has('binding')) {
      const { parent } = node;
      if (!ts.isPropertyAccessExpression(parent) || parent.expression !== node || parent.questionDotToken) {
        edits.replace(node.getStart(source), node.end, 'this.c.env');
        return;
      }
      const name = parent.name.text, optional = acceptsMissing(parent);
      edits.replace(parent.getStart(source), parent.end, `binding('${name}'${optional ? ', null' : ''})`);
      if (!optional) note(parent, `this.env.${name} is now binding('${name}'), which fails when ${name} is missing. If it is optional, write binding('${name}', null).`);
      return;
    }
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return;
    const { text } = node.expression, name = imported.get(text) ?? text;
    if (local.has(text)) return;
    const end = node.arguments.at(-1)?.end;
    if (RENAMED_SETTINGS.has(name) && text === name) edits.replace(node.expression.getStart(source), node.expression.end, RENAMED_SETTINGS.get(name));
    else if (name === 'env' && node.arguments.length === 1) edits.replace(end, end, `, ''`);
    else if (name === 'binding' && node.arguments.length === 1) edits.replace(end, end, ', null');
    else if (name === 'configVariable' || name === 'requireConfigVariable') note(node, `${name}() is gone. In a config file, read the variable with env(), or convert it with defineConfig() and a schema.`);
  });
  for (const clause of clauses) {
    const names = clause.elements.map(item => item.propertyName ? item.getText(source) : item.getText(source).replace(item.name.text, RENAMED_SETTINGS.get(item.name.text) ?? item.name.text));
    if (clause.elements.some(item => RENAMED_SETTINGS.has(item.name.text))) edits.replace(clause.getStart(source), clause.end, `{ ${[...new Set(names)].join(', ')} }`);
  }
}

/** An event handler without a decorator was a server method. */
async function decorateHandlers(root, file, text) {
  if (!text.includes('html')) return { text, handlers: [] };
  const { findUndecoratedHandlers } = await import('@cossackframework/framework/vite-security-plugin');
  const id = path.join(root, file);
  const handlers = findUndecoratedHandlers(text, id, { file: id, root, aliases: [{ find: '@', replacement: path.join(root, 'src') }] });
  if (!handlers.length) return { text, handlers };
  const server = [...importedNames(parse(file, text))].find(([, name]) => name === 'Server')?.[0] ?? 'Server';
  const edits = new Edits();
  for (const { offset } of handlers) {
    const indent = text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset);
    edits.replace(offset, offset, /^\s*$/.test(indent) ? `@${server}()\n${indent}` : `@${server}() `);
  }
  return { text: changeCoreImports(file, edits.apply(text), { add: ['Server'] }), handlers };
}

const FORM_NAMES = new Set(['Validate', 'storeRules', 'validateObject', 'validateValue', 'validateValueAsync', 'setValidationError', 'clearValidationError',
  'createFormController', 'createFormBindings', 'createUiFormBindings', 'ValidationRule', 'NestedErrors']);

function removedFormNames(source) {
  const found = new Set();
  const visit = node => {
    if (ts.isImportDeclaration(node) && [CORE, '@cossackframework/ui'].includes(node.moduleSpecifier.text)) {
      for (const { name, propertyName } of node.importClause?.namedBindings?.elements ?? []) if (FORM_NAMES.has((propertyName ?? name).text)) found.add((propertyName ?? name).text);
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'getFormData'
      && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) found.add('getFormData({ … })');
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found];
}

/** The TypeScript files of `src`, from the root of the project. */
export async function sourceFiles(root, folder = 'src') {
  const files = [];
  for (const entry of await fs.readdir(path.join(root, folder), { recursive: true, withFileTypes: true }).catch(() => [])) {
    const relative = path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
    if (entry.isFile() && /(?<!\.d)\.[cm]?tsx?$/.test(entry.name) && !relative.includes('/node_modules/')) files.push(relative);
  }
  return files.sort();
}

/** Plans the changes of `src` for this release. It writes nothing. */
export async function planSourceMigration(root, planned = new Map(), { settingsOnly = false } = {}) {
  const writes = new Map();
  const notes = [];
  const environments = new Set();
  const injected = [];
  const declared = new Set();
  const read = async relative => planned.get(relative) ?? await fs.readFile(path.join(root, relative), 'utf8');
  for (const file of await sourceFiles(root)) {
    const text = await read(file);
    const settings = SETTINGS.test(text);
    if (settingsOnly ? !settings : !settings && !text.includes(CORE) && !text.includes(DATABASE) && !/\b(?:with|relations)\s*:\s*\[/.test(text)) continue;
    const template = !settingsOnly && await newTemplatePage(text);
    if (template) { writes.set(file, template); continue; }
    const source = parse(file, text);
    if (source.parseDiagnostics?.length) { notes.push(`${file} has a syntax error, so the upgrade did not change it.`); continue; }
    const edits = new Edits();
    const note = (node, message) => notes.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${message}`);
    if (settings) changeSettings({ source, edits, note });
    if (settingsOnly) {
      const next = edits.apply(text);
      if (next !== text) writes.set(file, next);
      continue;
    }
    const imports = [];
    const removed = [];
    const forms = removedFormNames(source);
    if (forms.length) notes.push(`${file} uses ${forms.join(', ')}, which this release removes. Use createForm() and a schema. See "Forms and validation" in docs/upgrading.md.`);
    changeTypeArguments({ source, edits, note, environments });
    changeInjection({ source, edits, note, injected, declared, imports });
    changeColumns({ source, edits, note });
    changeRelations({ source, edits, note });
    changeNames({ source, edits, removed });
    let next = edits.apply(text);
    if (imports.length || removed.length) next = changeCoreImports(file, next, { add: imports, removeUnused: removed });
    try {
      const decorated = await decorateHandlers(root, file, next);
      next = decorated.text;
      for (const { className, method } of decorated.handlers) {
        notes.push(`${file}: ${className}.${method} got @Server(), because it is an event handler that ran on the server. If it only changes the page, use @Client().`);
      }
    } catch (error) {
      notes.push(`${file}: the event handlers were not checked. ${error instanceof Error ? error.message : error}`);
    }
    if (next !== text) writes.set(file, next);
  }
  for (const { type, node, note } of injected) {
    if (!declared.has(type)) note(node, `No layout declares ${type}. Add it to @Page({ services: [${type}] }) of a layout, such as src/pages/layout.ts, or export functions from a module instead.`);
  }
  if (settingsOnly) return { writes, notes };
  const config = await read('tsconfig.json').catch(() => null);
  const without = config?.replace(/,(\s*"emitDecoratorMetadata"\s*:\s*(?:true|false))(?=\s*\})|\s*"emitDecoratorMetadata"\s*:\s*(?:true|false)\s*,?/, '');
  if (config && without !== config) writes.set('tsconfig.json', without);
  if (environments.size && !await exists(path.join(root, 'src/env.d.ts'))) writes.set('src/env.d.ts', ENVIRONMENT_TYPES);
  return { writes, notes };
}

export async function applySourceMigration(root, { writes, deletes = [] }) {
  for (const [relative, text] of writes) {
    await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await fs.writeFile(path.join(root, relative), text);
  }
  for (const relative of deletes) await fs.rm(path.join(root, relative), { force: true });
}

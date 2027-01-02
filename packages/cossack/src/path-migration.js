import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript-api';
import { folderOfFlatPage } from '@cossackframework/framework/route-codegen';
import { importsFromCore } from '@cossackframework/framework/security-check';
import { exists } from './fs-utils.js';
import { sourceFiles } from './source-migration.js';

/** Projects of this release or an older one can import names of core from a second path, and can have flat pages. */
export const LAST_RELEASE_WITH_SECOND_PATHS = '1.0.0-rc.7';

const CORE = '@cossackframework/core';
const REMOVED_ENTRY = /['"](@cossackframework\/core\/(?:input|url-state))['"]/;
const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
const lineOf = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

const nameOf = element => (element.propertyName ?? element.name).text;
const withoutType = text => text.replace(/^type\s+/, '');

/** The named imports of a statement, and where its braces are. */
function namedBindings(statement) {
  const clause = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings
    : ts.isExportDeclaration(statement) && statement.moduleSpecifier ? statement.exportClause : undefined;
  return clause && (ts.isNamedImports(clause) || ts.isNamedExports(clause)) ? clause : undefined;
}

const typeOnly = statement => ts.isImportDeclaration(statement) ? statement.importClause.isTypeOnly : statement.isTypeOnly;

function coreImport(source, statement) {
  const imports = source.statements.filter(item => ts.isImportDeclaration(item) && item.moduleSpecifier.text === CORE && namedBindings(item));
  return imports.find(item => !typeOnly(item)) ?? (typeOnly(statement) ? imports[0] : undefined);
}

/** Moves the imports that have another path now to `@cossackframework/core`. */
export function importFromCore(file, text, note) {
  if (!/@cossackframework\/(?:renderer|core\/)/.test(text)) return text;
  const move = () => {
    const source = parse(file, text);
    if (source.parseDiagnostics?.length) return false;
    for (const statement of source.statements) {
      const bindings = namedBindings(statement);
      const from = statement.moduleSpecifier?.text;
      const moved = bindings?.elements.filter(element => importsFromCore(from, nameOf(element))) ?? [];
      if (!moved.length) continue;
      const kept = bindings.elements.filter(element => !moved.includes(element));
      const quoted = statement.moduleSpecifier.getText(source).replace(from, CORE);
      const target = ts.isImportDeclaration(statement) && coreImport(source, statement);
      const edits = [];
      const shrink = () => {
        if (kept.length || statement.importClause?.name) edits.push([bindings.getStart(source), bindings.end, `{ ${kept.map(element => element.getText(source)).join(', ')} }`]);
        else edits.push([statement.getStart(source), text[statement.end] === '\n' ? statement.end + 1 : statement.end, '']);
      };
      if (target) {
        const list = namedBindings(target);
        const present = new Set(list.elements.map(element => withoutType(element.getText(source))));
        const added = moved.map(element => element.getText(source)).filter(name => !present.has(withoutType(name)))
          .map(name => typeOnly(statement) && !typeOnly(target) ? `type ${withoutType(name)}` : name);
        const last = list.elements.at(-1);
        if (!last) edits.push([list.getStart(source), list.end, `{ ${added.join(', ')} }`]);
        else {
          const start = last.getStart(source);
          const indent = text.slice(text.lastIndexOf('\n', start) + 1, start);
          const separator = indent.trim() ? ', ' : `,\n${indent}`;
          edits.push([last.end, last.end, added.map(name => separator + name).join('')]);
        }
        shrink();
      } else if (!kept.length && !statement.importClause?.name) {
        edits.push([statement.moduleSpecifier.getStart(source), statement.moduleSpecifier.end, quoted]);
      } else {
        const keyword = ts.isImportDeclaration(statement) ? 'import' : 'export';
        const names = moved.map(element => element.getText(source)).join(', ');
        edits.push([statement.getStart(source), statement.getStart(source), `${keyword}${typeOnly(statement) ? ' type' : ''} { ${names} } from ${quoted};\n`]);
        shrink();
      }
      for (const [start, end, next] of edits.sort((a, b) => b[0] - a[0])) text = text.slice(0, start) + next + text.slice(end);
      return true;
    }
    return false;
  };
  while (move());
  const left = REMOVED_ENTRY.exec(text);
  if (left) note(`${file}:${text.slice(0, left.index).split('\n').length}: ${left[1]} does not exist any more. Import from ${CORE}.`);
  return text;
}

/** The module paths of a file: imports, exports, `import()`, `new URL(path, import.meta.url)` and the mocks of Vitest. */
function modulePaths(source) {
  const found = [];
  const visit = node => {
    if (ts.isStringLiteralLike(node)) {
      const { parent } = node;
      const call = ts.isCallExpression(parent) && parent.arguments[0] === node &&
        (parent.expression.kind === ts.SyntaxKind.ImportKeyword || /^(?:vi|vitest|jest)\.\w+$|^require$/.test(parent.expression.getText(source)));
      const url = ts.isNewExpression(parent) && parent.arguments?.[0] === node && parent.expression.getText(source) === 'URL' && parent.arguments[1]?.getText(source) === 'import.meta.url';
      const known = call || url || ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) ||
        ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent);
      found.push({ node, known });
    } else if (ts.isTemplateExpression(node) && /^\.\.?\//.test(node.head.text)) found.push({ node, known: false });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const directory = file => path.posix.dirname(file);
const extension = /\.(?:ts|js)$/;

function movedImport(file, target, moves) {
  const [, name, query] = /^([^?#]*)(.*)$/s.exec(target);
  const from = moves.get(file) ?? file;
  const alias = name.startsWith('@/') ? 'src/' : name.startsWith('/src/') ? '/src/' : undefined;
  if (!alias && !/^\.\.?(?:\/|$)/.test(name)) return target;
  const resolved = alias ? `src/${name.slice(alias === 'src/' ? 2 : 5)}` : path.posix.join(directory(file), name);
  const page = extension.test(name) && moves.get(resolved.replace(extension, '.ts'));
  if (!page && (alias || from === file)) return target;
  const next = page ? page.replace(/\.ts$/, extension.exec(name)[0]) : resolved;
  if (alias) return `${name.slice(0, alias === 'src/' ? 2 : 5)}${next.slice(4)}${query}`;
  const relative = path.posix.relative(directory(from), next) || '.';
  return `${relative.startsWith('.') ? relative : `./${relative}`}${query}`;
}

function rewriteModulePaths(file, text, moves, note) {
  const source = parse(file, text);
  const edits = [];
  for (const { node, known } of modulePaths(source)) {
    if (!known) {
      if (moves.has(file) && /^['"`]\.\.?\//.test(node.getText(source))) note(`${moves.get(file)}:${lineOf(source, node)}: Check the path ${node.getText(source)}. The file moved one folder down.`);
      continue;
    }
    const next = movedImport(file, node.text, moves);
    if (next !== node.text) edits.push([node.getStart(source) + 1, node.end - 1, next]);
  }
  for (const [start, end, next] of edits.sort((a, b) => b[0] - a[0])) text = text.slice(0, start) + next + text.slice(end);
  return text;
}

/** Plans the new import paths, and a folder for each flat page. It writes nothing. `installed` has the plugins that Cossack installed. */
export async function planPaths(root, planned = new Map(), installed = new Set()) {
  const writes = new Map();
  const deletes = [];
  const notes = [];
  const note = message => notes.push(message);
  const moves = new Map();
  const texts = new Map();
  const files = [...await sourceFiles(root), ...await sourceFiles(root, 'tests')];
  for (const file of files) {
    const text = planned.get(file) ?? await fs.readFile(path.join(root, file), 'utf8');
    texts.set(file, importFromCore(file, text, note));
    const folder = folderOfFlatPage(file, text);
    if (!folder) continue;
    if (installed.has(/^src\/plugins\/([^/]+)\//.exec(file)?.[1])) {
      note(`${file} is a page of an installed plugin. Install a version of the plugin that has ${folder}.`);
      continue;
    }
    const taken = [];
    for (const name of ['index.ts', 'index.md', 'index.mdx', 'layout.ts', 'loading.ts']) if (await exists(path.join(root, directory(folder), name))) taken.push(name);
    if (taken.length) note(`Move ${file} to ${folder} yourself, because the folder already has ${taken.join(' and ')}, which would change the page.`);
    else moves.set(file, folder);
  }
  for (const file of files) {
    const text = moves.size ? rewriteModulePaths(file, texts.get(file), moves, note) : texts.get(file);
    const target = moves.get(file);
    if (target) deletes.push(file);
    if (target || text !== (planned.get(file) ?? await fs.readFile(path.join(root, file), 'utf8'))) writes.set(target ?? file, text);
  }
  return { writes, deletes, notes };
}

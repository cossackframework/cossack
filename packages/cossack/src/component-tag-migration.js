import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript-api';
import { decodeEntities, findTemplates } from '@cossackframework/renderer/diagnostics';
import { sourceFiles } from './source-migration.js';

/** Projects of this release or an older one can have component tags. */
export const LAST_RELEASE_WITH_COMPONENT_TAGS = '1.0.0-rc.7';

const TAG = /<\/?\$\{/;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const TEXT = [ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NumericLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateExpression];

const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
const string = text => `'${JSON.stringify(text).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
const components = nodes => nodes.flatMap(node => node.type === 'component' ? [node] : node.type === 'element' ? components(node.children) : []);

const closed = nodes => nodes.reduce((count, node) => count + (node.type === 'component' && (node.selfClosing || node.closeStart) ? 1 : 0) + closed(node.children ?? []), 0);
const emptySpread = node => node.attributes.some(({ name, bindings }) => name === '...' && !bindings.length) || node.children.flatMap(child => components([child])).some(emptySpread);
const isTag = problem => problem.code === 'COSSACK_TEMPLATE_COMPONENT_TAG';

/** Joined text shows `null`, where the attribute of a tag showed nothing. */
const alwaysText = node => ts.isParenthesizedExpression(node) ? alwaysText(node.expression)
  : ts.isConditionalExpression(node) ? alwaysText(node.whenTrue) && alwaysText(node.whenFalse) : TEXT.includes(node.kind);

function rewriteTemplate(source, template, note) {
  const { text } = source;
  const tagName = template.node.tag.getText(source);
  const range = (start, end, nodes) => {
    let result = '';
    let from = template.position(start);
    for (const node of components(nodes)) {
      result += `${text.slice(from, template.position(node.range.start))}\${${call(node)}}`;
      from = template.position(node.range.end);
    }
    return result + text.slice(from, template.position(end));
  };
  const expression = index => template.expressions[index].getText(source);
  const prop = attribute => {
    const { name, bindings, segments } = attribute;
    if (name === '...') return `...${expression(bindings[0])}`;
    const key = IDENTIFIER.test(name) ? name : string(name);
    if (!attribute.hasValue) return `${key}: true`;
    if (!bindings.length) return `${key}: ${string(decodeEntities(segments[0]))}`;
    if (bindings.length === 1 && !segments[0] && !segments[1]) return expression(bindings[0]) === key ? key : `${key}: ${expression(bindings[0])}`;
    if (!bindings.every(index => alwaysText(template.expressions[index]))) {
      note(template.expressions[bindings[0]], `${name} is a template literal now, which writes null and undefined as words. Check its values.`);
    }
    const parts = segments.map(segment => decodeEntities(segment).replace(/[\\`]|\$(?=\{)/g, '\\$&'));
    return `${key}: \`${parts.map((part, index) => part + (index < bindings.length ? `\${${expression(bindings[index])}}` : '')).join('')}\``;
  };
  const children = node => {
    if (!node.closeStart) return '';
    const content = node.children.filter(child => child.type !== 'text' || child.text.trim());
    if (!content.length) return '';
    if (content.length === 1) {
      const [child] = content;
      if (child.type === 'component') return call(child);
      if (child.type === 'binding') return expression(child.binding);
      if (child.type === 'text' && !/[<&]/.test(child.text)) return string(child.text.includes('\n') ? child.text.trim().replace(/\s+/g, ' ') : child.text);
    }
    return `${tagName}\`${range(node.startTag.end, node.closeStart, node.children)}\``;
  };
  const call = node => {
    const list = node.attributes.map(prop);
    const inner = children(node);
    const props = list.length === 1 && list[0].startsWith('...') ? list[0].slice(3) : list.length ? `{ ${list.join(', ')} }` : inner && '{}';
    return `component(${[expression(node.binding), props, inner].filter(Boolean).join(', ')})`;
  };
  const content = template.parsed.nodes.filter(node => node.type !== 'text' || node.text.trim());
  if (template.kind === 'html' && content.length === 1 && content[0].type === 'component') return call(content[0]);
  const last = template.strings.length - 1;
  return `${tagName}\`${range({ string: 0, offset: 0 }, { string: last, offset: template.strings[last].length }, template.parsed.nodes)}\``;
}

/** Writes each component tag of a module as `component()`. `note` gets what a person must check. */
export function rewriteComponentTags(file, text, note) {
  if (!TAG.test(text)) return text;
  const original = text;
  const line = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  for (;;) {
    const source = parse(file, text);
    const found = findTemplates(ts, source).filter(template => template.parsed.problems.some(isTag));
    const inner = found.filter(template => !found.some(other => other !== template && other.node.pos >= template.node.pos && other.node.end <= template.node.end));
    if (!inner.length) break;
    const broken = inner.find(({ parsed }) => parsed.problems.filter(isTag).length !== closed(parsed.nodes) || components(parsed.nodes).some(emptySpread) ||
      parsed.problems.some(problem => problem.severity === 'error' && !isTag(problem)));
    if (broken) {
      note(`${file}:${line(source, broken.node)}: The template has an error, so the upgrade did not write its component tags as component(). Run cossack check.`);
      return original;
    }
    for (const template of inner.sort((a, b) => b.node.pos - a.node.pos)) {
      const next = rewriteTemplate(source, template, (node, message) => note(`${file}:${line(source, node)}: ${message}`));
      text = text.slice(0, template.node.getStart(source)) + next + text.slice(template.node.end);
    }
  }
  return text === original ? text : importComponent(file, text, note);
}

function importComponent(file, text, note) {
  const source = parse(file, text);
  const named = source.statements.filter(ts.isImportDeclaration).map(statement => statement.importClause?.namedBindings)
    .filter(bindings => bindings && ts.isNamedImports(bindings));
  const has = name => named.find(bindings => bindings.elements.some(item => item.name.text === name));
  if (has('component')) return text;
  const bindings = has('html') ?? has('svg');
  if (!bindings) {
    note(`${file}: Import component from @cossackframework/renderer.`);
    return text;
  }
  const [first] = bindings.elements;
  const start = first.getStart(source);
  const separator = text.slice(text.lastIndexOf('\n', start) + 1, start).trim() ? ' ' : `\n${text.slice(text.lastIndexOf('\n', start) + 1, start)}`;
  return `${text.slice(0, start)}component,${separator}${text.slice(start)}`;
}

/** Plans component() in place of the component tags of `src`. It writes nothing. */
export async function planComponentTags(root, planned = new Map()) {
  const writes = new Map();
  const notes = [];
  for (const file of await sourceFiles(root)) {
    const text = planned.get(file) ?? await fs.readFile(path.join(root, file), 'utf8');
    const next = rewriteComponentTags(file, text, message => notes.push(message));
    if (next !== text) writes.set(file, next);
  }
  return { writes, notes };
}

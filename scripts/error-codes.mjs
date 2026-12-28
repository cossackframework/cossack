// Lists every COSSACK_* code of the packages with its messages, the help in error-notes.json and the docs that name it.
//   node scripts/error-codes.mjs            write packages/cossack/error-codes.json
//   node scripts/error-codes.mjs --check    fail when the file is outdated
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.join(root, 'packages/cossack/error-codes.json');
const { parseSync } = await import(pathToFileURL(createRequire(path.join(root, 'packages/framework/package.json')).resolve('vite')).href);
const CODE = /\b(?:COSSACK|CMS)_[A-Z][A-Z0-9_]*[A-Z0-9]\b/g;
/** Environment variables, bindings and markers. */
const NAMES = /^(?:COSSACK_(?:OBJECT|SSE|SSE_BINDING|ERROR_ROOT|SSG_CLIENT|SSG_ROOT|BUDGET_REPORT|CMS_ALLOW_HTTP|.*_DATABASE_URL|TEST_.*)|CMS_(?:SITE|PAGES|URL|TOKEN|API_KEY|RECOVERY_CODE|DATABASE_URL|MASTER_KEY)(?:_.*)?)$/;
const PACKAGES = ['core', 'renderer', 'framework', 'node-adapter', 'auth', 'database', 'romedb', 'scaffold', 'cossack', 'ui', 'studio', 'dashboard', 'cms'];
const SKIPPED = /node_modules|\/dist\/|\/tests?\/|\/stubs\/|\/pages\/|\/template\/|\.d\.ts$|\.test\./;

/** Git leaves out the files that `pnpm sync` copies, which exist only after a build. */
function files(directory) {
  if (!fs.existsSync(directory)) return [];
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', directory], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(file => /\.(?:ts|js|mjs)$/.test(file) && !SKIPPED.test(`/${file}`)).sort().map(file => path.join(root, file)).filter(file => fs.existsSync(file));
}

/** The text of a string or a template, with `…` in place of each value. */
function text(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral') return node.quasis.map(part => part.value.cooked).join('…');
  if (node?.type === 'BinaryExpression' && node.operator === '+') {
    const left = text(node.left), right = text(node.right);
    return left === undefined && right === undefined ? undefined : `${left ?? '…'}${right ?? '…'}`;
  }
  if (node?.type === 'ArrayExpression') return text(node.elements.at(-1));
  if (node?.type === 'ConditionalExpression') return text(node.consequent) ?? text(node.alternate);
}

function messagesOf(node) {
  if (node.type === 'ObjectExpression') {
    return node.properties.filter(item => ['message', 'reason', 'hint', 'error'].includes(item.key?.name ?? item.key?.value)).map(item => text(item.value));
  }
  if (node.type === 'CallExpression' || node.type === 'NewExpression') {
    return node.arguments.flatMap(argument => argument.type === 'ObjectExpression' ? messagesOf(argument)
      : argument.type === 'NewExpression' ? argument.arguments.map(text) : [text(argument)]);
  }
  return [];
}

const notes = JSON.parse(fs.readFileSync(path.join(root, 'scripts/error-notes.json'), 'utf8'));
const catalog = new Map();
const entry = code => catalog.get(code) ?? catalog.set(code, { packages: new Set(), messages: new Set(), docs: new Set() }).get(code);

for (const name of PACKAGES) {
  for (const directory of ['src', 'bin', 'app/src']) {
    for (const file of files(path.join(root, 'packages', name, directory))) {
      const source = fs.readFileSync(file, 'utf8');
      if (!/COSSACK_|CMS_/.test(source)) continue;
      const visit = (node, parents) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { for (const item of node) visit(item, parents); return; }
        const own = node.type === 'Literal' || node.type === 'TemplateLiteral' ? text(node) : undefined;
        if (own !== undefined) {
          for (const [code] of own.matchAll(CODE)) {
            if (NAMES.test(code)) continue;
            const found = own === code ? [] : [own.replace(new RegExp(`^.*?${code}:?\\s*`, 's'), '')];
            if (own !== code && found[0] === own) continue;
            for (const parent of own === code ? parents.slice(-4).reverse() : []) {
              const messages = messagesOf(parent).filter(value => value && value !== code && /\s/.test(value.trim()));
              if (messages.length) { found.push(...messages); break; }
            }
            const item = entry(code);
            item.packages.add(name);
            for (const value of found) if (!value.startsWith('.') && /[a-z]{2,}\s/i.test(value)) item.messages.add(value.replace(/\s+/g, ' ').trim());
          }
        }
        const key = node.type === 'Property' && !node.computed ? node.key.name ?? node.key.value : undefined;
        if (typeof key === 'string' && key.match(CODE)?.[0] === key && !NAMES.test(key)) {
          const item = entry(key), value = text(node.value);
          item.packages.add(name);
          if (value) item.messages.add(value.replace(/\s+/g, ' ').trim());
        }
        const next = node.type ? [...parents, node] : parents;
        for (const [key, value] of Object.entries(node)) if (key !== 'loc' && key !== 'range' && typeof value === 'object') visit(value, next);
      };
      visit(parseSync(file, source, { lang: file.endsWith('.ts') ? 'ts' : 'js' }).program.body, []);
    }
  }
}

for (const file of fs.readdirSync(path.join(root, 'docs'), { recursive: true }).filter(name => name.endsWith('.md')).sort()) {
  let anchor = '', fenced = false;
  for (const line of fs.readFileSync(path.join(root, 'docs', file), 'utf8').split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    const [, level, heading] = !fenced && /^(#{1,6}) (.+)$/.exec(line) || [];
    if (heading) anchor = level === '#' ? '' : heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
    for (const [code] of line.matchAll(CODE)) if (catalog.has(code)) entry(code).docs.add(`${file.replaceAll('\\', '/')}${anchor ? `#${anchor}` : ''}`);
  }
}

const result = `${JSON.stringify(Object.fromEntries([...catalog].sort(([a], [b]) => a < b ? -1 : 1)
  .map(([code, { packages, messages, docs }]) => [code, { packages: [...packages], messages: [...messages], ...(notes[code] ? { help: notes[code] } : {}), ...(docs.size ? { docs: [...docs] } : {}) }])), null, 1)}\n`;
const problems = [
  ...[...catalog].filter(([code, { messages }]) => code.startsWith('COSSACK_') && !messages.size && !notes[code]).map(([code]) => `${code} has no message. Add a line to scripts/error-notes.json.`),
  ...Object.keys(notes).filter(code => !catalog.has(code)).map(code => `scripts/error-notes.json names ${code}, which no package uses.`),
];
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
if (process.argv.includes('--check')) {
  if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== result) {
    console.error('packages/cossack/error-codes.json is outdated. Run node scripts/error-codes.mjs.');
    process.exit(1);
  }
} else {
  fs.writeFileSync(output, result);
  console.log(`Wrote ${catalog.size} codes.`);
}

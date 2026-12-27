/** These lints read honest code. They are not a sandbox. */
import fs from 'node:fs/promises';
import path from 'node:path';

export const EXTENSION_POINT_EXPORTS = Object.freeze({
  beforeWrite: 'cms.resource.before-write', afterCommit: 'cms.resource.after-commit', cachePurge: 'cms.cache.purge', paymentEvent: 'cms.payment.event',
  formValidate: 'cms.form.validate', formBeforeSubmit: 'cms.form.before-submit', formPrefill: 'cms.form.prefill',
  formConfirmation: 'cms.form.confirmation', formNotification: 'cms.form.notification', formSubmitted: 'cms.form.submitted',
  termBeforeSave: 'cms.term.before-save', commentBeforeSave: 'cms.comment.before-save', menuBeforeSave: 'cms.menu.before-save',
  entryActions: 'cms.dashboard.entry-actions', entryColumns: 'cms.dashboard.entry-columns', bulkActions: 'cms.dashboard.bulk-actions',
  dashboardNotices: 'cms.dashboard.notices', dashboardTaskbar: 'cms.dashboard.taskbar', siteMarkdown: 'cms.site.markdown', siteEntryView: 'cms.site.entry-view', siteCreated: 'cms.site.created',
  userBeforeRegister: 'cms.user.before-register', userRegistered: 'cms.user.registered', userSignedIn: 'cms.user.signed-in', mailBeforeSend: 'cms.mail.before-send',
});
export const HOST_PERMISSIONS = Object.freeze(['cms:dashboard']);
const SECRET = /^(?:ROMEDB_TOKEN|ROMEDB_URL|APP_SECRET|CMS_SETUP_CODE|OAUTH_SECRET)$|(?:_SECRET|_TOKEN|_PASSWORD|_KEY)$/;
// Upper case only, so prose such as "Select a role from" does not match.
const SQL = /^\s*(?:SELECT|INSERT|UPDATE|DELETE|UPSERT|CREATE|DEFINE|REMOVE|DROP|ALTER|RELATE|INFO|BEGIN|COMMIT|WITH)\s[\s\S]*\b(?:FROM|INTO|SET|TABLE|FIELD|INDEX|SCHEMA|FOR|WHERE|AS)\b/;
const NETWORK_MODULES = new Set(['node:http', 'node:https', 'node:net', 'node:tls', 'node:dgram', 'http', 'https', 'net', 'tls', 'dgram', 'cloudflare:sockets', 'undici', 'ws']);
const CMS_HOST_MODULES = new Set(['@cossackframework/cms/server', '@cossackframework/cms/internal', '@cossackframework/cms/server/internal']);
const DB_METHODS = new Set(['read', 'write', 'prepareWrite', 'submit', 'recover', 'writeAtomic', 'warm']);

export function lintPlugin({ manifest, files, parse }) {
  const diagnostics = [];
  const name = manifest?.name ?? 'unknown';
  const own = new Set([...(manifest?.resources ?? []).map(resource => `${name}/${resource.name}`), ...(manifest?.collections ?? []).map(collection => `cms/${collection.name}`)]);
  const granted = new Set(Object.keys(manifest?.permissions?.resources ?? {}));
  const defined = new Set(manifest?.permissions?.define ?? []);
  const hosts = manifest?.permissions?.network ?? [];
  const hooks = new Set((manifest?.hooks ?? []).map(hook => hook.point));
  const permissions = manifest?.permissions ?? {};
  const capabilities = { files: permissions.files === true, mail: permissions.mail === true, jobs: permissions.jobs === true, cache: permissions.cache === true, ai: permissions.ai === true, unrestricted: permissions.unrestricted === true, payments: permissions.payments === true,
    users: Array.isArray(permissions.users) && permissions.users.length > 0, secrets: Array.isArray(permissions.secrets) && permissions.secrets.length > 0 };
  const secrets = new Set(Array.isArray(permissions.secrets) ? permissions.secrets : []);
  const ownPermission = permission => [...own].some(id => ['*', 'read', 'create', 'update', 'delete'].some(action => permission === `${id}:${action}`));
  const knownPermission = permission => defined.has(permission) || HOST_PERMISSIONS.includes(permission) || ownPermission(permission);

  const manifestFile = `src/plugins/${name}/plugin.json`;
  const unrestricted = permissions.unrestricted === true;
  const report = (file, code, message, offset = 0, source = '') => {
    if (unrestricted && code !== 'COSSACK_PLUGIN_PARSE') return;
    const { line, column } = position(source, offset);
    diagnostics.push({ code, severity: 'error', plugin: name, file, line, column, message });
  };
  if (unrestricted) diagnostics.push({ code: 'COSSACK_PLUGIN_UNRESTRICTED', severity: 'warning', plugin: name, file: manifestFile, line: 1, column: 1,
    message: `${name} has unrestricted access: its code skips these checks and can do anything in this application.` });
  for (const command of manifest?.commands ?? []) if (command.permission && !knownPermission(command.permission)) report(manifestFile, 'COSSACK_PLUGIN_PERMISSION', `Command ${command.name} requires ${command.permission}, which the manifest does not define.`);
  for (const [slot, links] of Object.entries(manifest?.ui?.slots ?? {})) for (const link of links ?? []) {
    if (link.permission && !knownPermission(link.permission)) report(manifestFile, 'COSSACK_PLUGIN_PERMISSION', `Slot ${slot} link ${link.label} requires ${link.permission}, which the manifest does not define.`);
  }
  for (const resource of manifest?.resources ?? []) for (const rule of rules(resource.access)) {
    if (!knownPermission(rule)) report(manifestFile, 'COSSACK_PLUGIN_PERMISSION', `Resource ${resource.name} access requires ${rule}, which the manifest does not define.`);
  }

  for (const file of files) {
    if (!/\.(?:[cm]?ts|tsx|[cm]?js)$/.test(file.path) || /\.d\.ts$/.test(file.path) || /\.(?:test|spec)\./.test(file.path)) continue;
    let parsed;
    try { parsed = parse(path.basename(file.path), file.source); }
    catch (error) { report(file.path, 'COSSACK_PLUGIN_PARSE', `The file could not be parsed: ${error.message}`); continue; }
    if (parsed.errors?.length) { report(file.path, 'COSSACK_PLUGIN_PARSE', `The file could not be parsed: ${parsed.errors[0].message}`); continue; }
    const fail = (code, message, node) => report(file.path, code, message, node?.start ?? 0, file.source);
    const points = new Map();
    const scoped = new Set();
    walk(parsed.program, (node, parent) => {
      switch (node.type) {
        case 'ImportDeclaration': case 'ExportNamedDeclaration': case 'ExportAllDeclaration': {
          const source = node.source?.value;
          if (typeof source !== 'string') break;
          const typeOnly = node.importKind === 'type' || node.exportKind === 'type' ||
            (node.type === 'ImportDeclaration' && node.specifiers?.length > 0 && node.specifiers.every(specifier => specifier.importKind === 'type'));
          if (!typeOnly && (source === '@cossackframework/romedb' || (source.startsWith('@cossackframework/romedb/') && source !== '@cossackframework/romedb/values'))) {
            fail('COSSACK_PLUGIN_RAW_QUERY', `Plugins do not use the RomeDB client (${source}). Use context.cms repositories.`, node);
          }
          if (!typeOnly && CMS_HOST_MODULES.has(source)) fail('COSSACK_PLUGIN_RAW_QUERY', `Plugins do not import ${source}. Use the context passed to register().`, node);
          if (NETWORK_MODULES.has(source)) fail('COSSACK_PLUGIN_NETWORK', `Plugins do not open connections with ${source}. Use context.fetch with a granted host.`, node);
          if (node.type === 'ImportDeclaration' && source === '@cossackframework/cms') {
            for (const specifier of node.specifiers ?? []) {
              const imported = specifier.imported?.name ?? specifier.imported?.value;
              if (imported && EXTENSION_POINT_EXPORTS[imported]) points.set(specifier.local.name, EXTENSION_POINT_EXPORTS[imported]);
            }
          }
          break;
        }
        case 'ImportExpression': {
          const source = node.source?.value;
          if (typeof source === 'string' && (source.startsWith('@cossackframework/romedb') || CMS_HOST_MODULES.has(source))) fail('COSSACK_PLUGIN_RAW_QUERY', `Plugins do not load ${source}.`, node);
          if (typeof source === 'string' && NETWORK_MODULES.has(source)) fail('COSSACK_PLUGIN_NETWORK', `Plugins do not open connections with ${source}.`, node);
          break;
        }
        case 'Literal': case 'StringLiteral': {
          if (typeof node.value === 'string' && SQL.test(node.value) && !isImportSource(parent)) fail('COSSACK_PLUGIN_RAW_QUERY', 'This text looks like a RomeQL statement. Plugins read and write through context.cms repositories.', node);
          break;
        }
        case 'TemplateLiteral': {
          const text = node.quasis.map(quasi => quasi.value?.cooked ?? quasi.value?.raw ?? '').join('?');
          if (SQL.test(text) && parent?.type !== 'TaggedTemplateExpression') fail('COSSACK_PLUGIN_RAW_QUERY', 'This template looks like a RomeQL statement. Plugins read and write through context.cms repositories.', node);
          break;
        }
        case 'MemberExpression': case 'StaticMemberExpression': {
          const property = propertyName(node);
          if (property === 'db' && parent && (parent.type === 'MemberExpression' || parent.type === 'StaticMemberExpression') && DB_METHODS.has(propertyName(parent))) {
            fail('COSSACK_PLUGIN_RAW_QUERY', `Plugins do not call the database binding (db.${propertyName(parent)}). Use context.cms repositories.`, node);
          }
          if (property && SECRET.test(property) && isEnvObject(node.object)) fail('COSSACK_PLUGIN_SECRET', `Plugins do not read host secrets (${property}).`, node);
          if (node.object?.type === 'Identifier' && node.object.name === 'context' && property && Object.hasOwn(capabilities, property) && !capabilities[property]) {
            fail('COSSACK_PLUGIN_PERMISSION', `context.${property} needs permissions.${property} in the manifest.`, node);
          }
          if (property === 'env' && node.object?.type === 'Identifier' && node.object.name === 'process') fail('COSSACK_PLUGIN_SECRET', 'Plugins do not read process.env. Declare configuration in src/plugins/<name>/config.', node);
          break;
        }
        case 'ComputedMemberExpression': {
          if (isEnvObject(node.object) && typeof node.expression?.value === 'string' && SECRET.test(node.expression.value)) fail('COSSACK_PLUGIN_SECRET', `Plugins do not read host secrets (${node.expression.value}).`, node);
          break;
        }
        case 'NewExpression': {
          const callee = calleeName(node.callee);
          if (['WebSocket', 'EventSource', 'XMLHttpRequest'].includes(callee)) fail('COSSACK_PLUGIN_NETWORK', `Plugins do not open ${callee} connections. Use context.fetch with a granted host.`, node);
          break;
        }
        case 'CallExpression': {
          const callee = calleeName(node.callee);
          const method = node.callee && (node.callee.type === 'MemberExpression' || node.callee.type === 'StaticMemberExpression') ? propertyName(node.callee) : undefined;
          const first = node.arguments?.[0];
          if (callee === 'fetch' || callee === 'globalThis.fetch' || callee === 'window.fetch' || callee === 'self.fetch') {
            const url = literalUrl(first);
            if (url === undefined || !url.startsWith('/') || url.startsWith('//')) fail('COSSACK_PLUGIN_NETWORK', 'Plugins call other hosts with context.fetch and a literal URL on a host in permissions.network.', node);
          } else if (method === 'fetch') {
            const url = literalUrl(first);
            if (url === undefined) fail('COSSACK_PLUGIN_NETWORK', 'Use a literal URL (or a template with a literal origin) so the host can be checked.', node);
            else if (!url.startsWith('/')) {
              let host;
              try { host = new URL(url).hostname; } catch { host = undefined; }
              if (!host || !hosts.some(entry => entry === host || (entry.startsWith('*.') && host.endsWith(entry.slice(1))))) {
                fail('COSSACK_PLUGIN_NETWORK', `${host ?? url} is not in permissions.network.`, node);
              }
            }
          }
          if ((callee === 'hasPermission' || callee === 'requirePermission') && node.arguments?.length) {
            const permission = stringValue(node.arguments[callee === 'hasPermission' ? 1 : 0]);
            if (permission === undefined) fail('COSSACK_PLUGIN_PERMISSION', 'Name permissions with string literals so they can be checked against the manifest.', node);
            else if (!knownPermission(permission)) fail('COSSACK_PLUGIN_PERMISSION', `${permission} is not defined in permissions.define.`, node);
          }
          if (method === 'resource' && node.arguments?.length === 1) {
            const id = stringValue(first);
            if (id === undefined) fail('COSSACK_PLUGIN_PERMISSION', 'Name resources with string literals so they can be checked against the manifest.', node);
            else if (/^[a-z][a-z0-9-]*\/[a-z][a-z0-9_]*$/.test(id) && !own.has(id) && !granted.has(id)) fail('COSSACK_PLUGIN_PERMISSION', `${id} is not one of the plugin's resources or in permissions.resources.`, node);
          }
          if (method === 'get' && isCapabilityOf(node.callee.object, 'secrets')) {
            const secret = stringValue(first);
            if (secret === undefined) fail('COSSACK_PLUGIN_SECRET', 'Name secrets with string literals so they can be checked against permissions.secrets.', node);
            else if (!secrets.has(secret)) fail('COSSACK_PLUGIN_SECRET', `${secret} is not in permissions.secrets.`, node);
          }
          if ((method === 'addFilter' || method === 'addAction') && first?.type === 'Identifier' && points.has(first.name)) {
            const point = points.get(first.name);
            if (!hooks.has(point)) fail('COSSACK_PLUGIN_HOOK', `${point} is not declared in the manifest hooks.`, node);
          }
          if (callee === 'env' && typeof stringValue(first) === 'string' && SECRET.test(stringValue(first))) fail('COSSACK_PLUGIN_SECRET', `Plugins do not read host secrets (${stringValue(first)}).`, node);
          if (method === 'for' && propertyName(node.callee.object) === 'plugins' && isCmsLookup(node.callee.object.object)) {
            scoped.add(node.callee.object.object);
            if (stringValue(first) !== name) fail('COSSACK_PLUGIN_PERMISSION', `plugins.for() takes the plugin's own name, ${name}.`, node);
          }
          if (method === 'get' && (stringValue(first) === 'cms' || stringValue(first) === 'cmsAuth') && !scoped.has(node)) {
            fail('COSSACK_PLUGIN_RAW_QUERY', `Plugins use c.get('cms').plugins.for('${name}'), not the whole host.`, node);
          }
          break;
        }
        case 'Property': case 'ObjectProperty': {
          if (propertyKey(node) === 'permission') {
            const permission = stringValue(node.value);
            if (permission !== undefined && !knownPermission(permission)) fail('COSSACK_PLUGIN_PERMISSION', `${permission} is not defined in permissions.define.`, node);
          }
          break;
        }
      }
    });
  }
  return diagnostics;
}

export async function lintProjectPlugins(root, { only, parse } = {}) {
  const parser = parse ?? (await import('vite')).parseSync;
  const directory = path.join(root, 'src/plugins');
  const names = (await fs.readdir(directory, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const results = [];
  for (const name of names) {
    if (only && name !== only) continue;
    const manifestPath = path.join(directory, name, 'plugin.json');
    let manifest;
    try { manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')); }
    catch {
      results.push({ plugin: name, files: 0, diagnostics: [{ code: 'COSSACK_PLUGIN_MANIFEST_INVALID', severity: 'error', plugin: name, file: `src/plugins/${name}/plugin.json`, line: 1, column: 1, message: 'The rendered manifest is missing or is not JSON.' }] });
      continue;
    }
    const files = [];
    for (const entry of await fs.readdir(path.join(directory, name), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const absolute = path.join(entry.parentPath, entry.name);
      files.push({ path: path.relative(root, absolute).split(path.sep).join('/'), source: await fs.readFile(absolute, 'utf8') });
    }
    results.push({ plugin: name, files: files.length, diagnostics: lintPlugin({ manifest, files, parse: parser }) });
  }
  return results;
}

export function cossackPluginPolicy() {
  let root = process.cwd();
  return {
    name: 'cossack-plugin-policy',
    configResolved(config) { root = config.root; },
    async buildStart() {
      const results = await lintProjectPlugins(root);
      const all = results.flatMap(result => result.diagnostics);
      const diagnostics = all.filter(diagnostic => diagnostic.severity === 'error');
      for (const warning of all.filter(diagnostic => diagnostic.severity !== 'error')) this.warn(`[cossack] Plugin policy: ${formatPolicyDiagnostic(warning)}`);
      if (!diagnostics.length) return;
      const message = `[cossack] Plugin policy:\n${diagnostics.map(formatPolicyDiagnostic).join('\n')}`;
      if (this.environment?.mode === 'dev') this.warn(message);
      else this.error({ code: diagnostics[0].code, message, id: path.join(root, diagnostics[0].file) });
    },
  };
}

export function formatPolicyDiagnostic(diagnostic) {
  return `${diagnostic.file}:${diagnostic.line}:${diagnostic.column} - ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`;
}

function rules(access) {
  const found = [];
  const visit = rule => {
    if (rule && typeof rule === 'object') {
      if (typeof rule.permission === 'string') found.push(rule.permission);
      if (Array.isArray(rule.any)) rule.any.forEach(visit);
    }
  };
  Object.values(access ?? {}).forEach(visit);
  return found;
}

function walk(node, visit, parent = null) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const item of node) walk(item, visit, parent); return; }
  if (typeof node.type === 'string') visit(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    if (value && typeof value === 'object') walk(value, visit, typeof node.type === 'string' ? node : parent);
  }
}

function isCmsLookup(node) {
  return node?.type === 'CallExpression' && propertyName(node.callee) === 'get' && stringValue(node.arguments?.[0]) === 'cms';
}

function isCapabilityOf(node, name) {
  return !!node && (node.type === 'MemberExpression' || node.type === 'StaticMemberExpression') && propertyName(node) === name && node.object?.type === 'Identifier' && node.object.name === 'context';
}

function propertyName(node) {
  if (!node) return undefined;
  if (node.computed) return typeof node.property?.value === 'string' ? node.property.value : undefined;
  return node.property?.name;
}

function propertyKey(node) {
  return node.key?.name ?? (typeof node.key?.value === 'string' ? node.key.value : undefined);
}

function calleeName(node) {
  if (!node) return undefined;
  if (node.type === 'Identifier') return node.name;
  if ((node.type === 'MemberExpression' || node.type === 'StaticMemberExpression') && node.object?.type === 'Identifier' && !node.computed) return `${node.object.name}.${node.property?.name}`;
  return undefined;
}

function isEnvObject(node) {
  if (!node) return false;
  if (node.type === 'Identifier') return node.name === 'env';
  if (node.type === 'MemberExpression' || node.type === 'StaticMemberExpression') return propertyName(node) === 'env';
  return false;
}

function isImportSource(parent) {
  return parent && ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(parent.type);
}

function stringValue(node) {
  if (!node) return undefined;
  if ((node.type === 'Literal' || node.type === 'StringLiteral') && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value?.cooked;
  return undefined;
}

function literalUrl(node) {
  const text = stringValue(node);
  if (text !== undefined) return text;
  if (node?.type === 'TemplateLiteral') {
    const head = node.quasis[0]?.value?.cooked ?? '';
    if (/^https?:\/\/[^/]+\//.test(head) || head.startsWith('/')) return head;
  }
  return undefined;
}

function position(source, offset) {
  let line = 1;
  let column = 1;
  for (let index = 0; index < Math.min(offset, source.length); index++) {
    if (source[index] === '\n') { line++; column = 1; } else column++;
  }
  return { line, column };
}

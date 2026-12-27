const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const raw = code => ({ code });
const quote = text => /['\\\r\n]/.test(text) ? JSON.stringify(text) : `'${text}'`;

function print(value, indent = '', key = '') {
  if (value && typeof value === 'object' && typeof value.code === 'string' && Object.keys(value).length === 1) return value.code;
  if (typeof value === 'string') return quote(value);
  if (value === null || typeof value !== 'object') return String(value);
  const inner = `${indent}  `;
  const list = Array.isArray(value);
  const items = list ? value.map(item => print(item, inner))
    : Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => {
      const text = print(item, inner, key);
      return text === key ? key : `${IDENTIFIER.test(key) ? key : quote(key)}: ${text}`;
    });
  if (!items.length) return list ? '[]' : '{}';
  const line = list ? `[${items.join(', ')}]` : `{ ${items.join(', ')} }`;
  if (key !== 'env' && indent.length + line.length < 100 && !line.includes('\n')) return line;
  return `${list ? '[' : '{'}\n${items.map(item => `${inner}${item},\n`).join('')}${indent}${list ? ']' : '}'}`;
}

const isEmpty = value => value === undefined || value === null || (typeof value === 'object' && Object.values(value).every(item => item === undefined));

/** Takes every property that it reads, so the rest has no equivalent here. */
function reader(object, where, unsupported) {
  const rest = { ...object };
  return {
    take(key) { const value = rest[key]; delete rest[key]; return value; },
    end() { for (const [key, value] of Object.entries(rest)) if (!isEmpty(value)) unsupported.push(`${where}${key}`); },
  };
}

function durableObjectExports(migrations, unsupported) {
  const classes = {};
  for (const { tag, ...migration } of migrations ?? []) {
    const { take, end } = reader(migration, `migrations "${tag}": `, unsupported);
    for (const name of take('new_classes') ?? []) classes[name] = { storage: 'legacy-kv' };
    for (const name of take('new_sqlite_classes') ?? []) classes[name] = { storage: 'sqlite' };
    for (const { from, to } of take('renamed_classes') ?? []) {
      classes[to] = classes[from] ?? { storage: 'sqlite' };
      classes[from] = { state: 'renamed', renamedTo: to };
    }
    for (const name of take('deleted_classes') ?? []) classes[name] = { state: 'deleted' };
    end();
  }
  return classes;
}

const camel = key => key.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase());
const camelKeys = value => Array.isArray(value) || value === null || typeof value !== 'object' ? value
  : Object.fromEntries(Object.entries(value).map(([key, item]) => [camel(key), camelKeys(item)]));

function workerObject(config, unsupported) {
  const { take, end } = reader(config, '', unsupported);
  for (const ignored of ['$schema', 'upload_source_maps', 'send_metrics', 'keep_vars', 'env', 'account_id', 'main', 'dev', 'configPath']) take(ignored);
  const name = take('name');
  const env = {}, exported = {}, triggers = [], helpers = new Set();
  const call = (helper, method, ...values) => { helpers.add(helper); return `${helper}.${method}(${values.map(value => print(value, '      ')).join(', ')})`; };
  const bind = (key, method, options) => { env[key] = raw(call('bindings', method, ...(isEmpty(options) ? [] : [options]))); };
  const each = (key, convert) => {
    for (const item of take(key) ?? []) {
      const fields = reader(item, `${key}: `, unsupported);
      const remote = fields.take('remote');
      const dev = remote === undefined ? {} : { dev: { remote } };
      convert(fields.take, dev);
      fields.end();
    }
  };
  const single = (key, method) => { const item = take(key); if (item?.binding) bind(item.binding, method, item.remote === undefined ? undefined : { dev: { remote: item.remote } }); };

  const assets = take('assets');
  if (assets?.binding) bind(assets.binding, 'assets');
  for (const key of take('secrets')?.required ?? []) bind(key, 'secret');
  for (const [key, value] of Object.entries(take('vars') ?? {})) env[key] = raw(call('bindings', typeof value === 'string' ? 'text' : 'json', value));
  each('d1_databases', (field, dev) => {
    for (const ignored of ['migrations_dir', 'migrations_table', 'migrations_pattern', 'preview_database_id']) field(ignored);
    bind(field('binding'), 'd1', { name: field('database_name'), id: field('database_id'), ...dev });
  });
  each('kv_namespaces', (field, dev) => { field('preview_id'); bind(field('binding'), 'kv', { id: field('id'), ...dev }); });
  each('r2_buckets', (field, dev) => { field('preview_bucket_name'); bind(field('binding'), 'r2', { name: field('bucket_name'), jurisdiction: field('jurisdiction'), ...dev }); });
  each('hyperdrive', field => {
    const connectionString = field('localConnectionString');
    bind(field('binding'), 'hyperdrive', { id: field('id'), ...(connectionString ? { dev: { connectionString } } : {}) });
  });
  each('vectorize', (field, dev) => bind(field('binding'), 'vectorize', { name: field('index_name'), ...dev }));
  each('services', (field, dev) => bind(field('binding'), 'worker', { worker: field('service'), exportName: field('entrypoint'), props: field('props'), ...dev }));
  each('send_email', (field, dev) => bind(field('name'), 'sendEmail', { destinationAddress: field('destination_address'),
    allowedDestinationAddresses: field('allowed_destination_addresses'), allowedSenderAddresses: field('allowed_sender_addresses'), ...dev }));
  each('worker_loaders', field => bind(field('binding'), 'workerLoader'));
  each('analytics_engine_datasets', field => bind(field('binding'), 'analyticsEngineDataset', { name: field('dataset') }));
  for (const [key, method] of [['ai', 'ai'], ['browser', 'browser'], ['images', 'images'], ['version_metadata', 'versionMetadata']]) single(key, method);
  for (const { name: key, class_name: exportName, script_name: worker = name } of take('durable_objects')?.bindings ?? []) {
    bind(key, 'durableObject', { worker, exportName });
  }
  for (const [className, options] of Object.entries(durableObjectExports(take('migrations'), unsupported))) {
    exported[className] = raw(call('exports', 'durableObject', options));
  }
  each('workflows', field => {
    const [key, workflow, exportName, script] = ['binding', 'name', 'class_name', 'script_name'].map(field);
    bind(key, 'workflow', { name: workflow, worker: script ?? name, exportName });
    if (!script) exported[exportName] = raw(call('exports', 'workflow', { name: workflow }));
  });
  for (const [entrypoint, { type, ...options }] of Object.entries(take('exports') ?? {})) {
    if (type === 'worker') exported[entrypoint] = raw(call('exports', 'worker', ...(isEmpty(options) ? [] : [camelKeys(options)])));
    else unsupported.push(`exports: ${entrypoint}`);
  }
  const queues = take('queues');
  for (const { binding, queue, delivery_delay: deliveryDelay } of queues?.producers ?? []) bind(binding, 'queue', { name: queue, deliveryDelay });
  for (const { queue, ...options } of queues?.consumers ?? []) triggers.push(raw(call('triggers', 'queue', { name: queue, ...camelKeys(options) })));
  for (const schedule of take('triggers')?.crons ?? []) triggers.push(raw(call('triggers', 'scheduled', { schedule })));
  const domains = [];
  for (const route of [...(take('routes') ?? []), take('route')].filter(Boolean)) {
    const { pattern, zone_name: zone, custom_domain: custom } = typeof route === 'string' ? { pattern: route } : route;
    if (custom) domains.push(pattern);
    else triggers.push(raw(call('triggers', 'fetch', { pattern, zone })));
  }
  const { binding: _binding, directory: _directory, ...assetOptions } = assets ?? {};
  const worker = {
    name,
    entrypoint: raw('entrypoint'),
    compatibilityDate: take('compatibility_date'),
    compatibilityFlags: take('compatibility_flags'),
    ...Object.fromEntries(['workers_dev', 'preview_urls', 'logpush', 'observability', 'placement', 'limits', 'cache']
      .map(key => [camel(key), camelKeys(take(key))]).filter(([, value]) => !isEmpty(value))),
    ...(isEmpty(assetOptions) ? {} : { assets: camelKeys(assetOptions) }),
    ...(domains.length ? { domains } : {}),
    ...(triggers.length ? { triggers } : {}),
    env,
    ...(isEmpty(exported) ? {} : { exports: exported }),
  };
  end();
  return { worker, helpers };
}

const NOT_INHERITED = ['vars', 'secrets', 'd1_databases', 'kv_namespaces', 'r2_buckets', 'hyperdrive', 'vectorize', 'services', 'send_email', 'worker_loaders',
  'analytics_engine_datasets', 'ai', 'browser', 'images', 'version_metadata', 'durable_objects', 'workflows', 'queues'];

/**
 * Writes `cloudflare.config.ts` for a configuration with the fields of `wrangler.jsonc`.
 * Each Wrangler environment becomes a Vite mode. `unsupported` lists the settings that it could not convert.
 */
export function renderCloudflareConfig(config) {
  const unsupported = [];
  const modes = Object.entries(config.env ?? {}).map(([mode, environment]) => {
    const inherited = Object.fromEntries(Object.entries(config).filter(([key]) => !NOT_INHERITED.includes(key)));
    return [mode, workerObject({ ...inherited, name: `${config.name}-${mode}`, ...environment }, unsupported)];
  });
  const main = workerObject(config, unsupported);
  const helpers = [...new Set([main, ...modes.map(([, item]) => item)].flatMap(item => [...item.helpers]))].sort();
  const entry = (config.main ?? 'src/index.ts').replace(/^(?!\.\.?\/)/, './');
  const lines = [
    `import { ${[...helpers, 'defineConfig'].sort().join(', ')} } from 'cf/config';`,
    `import * as entrypoint from ${quote(entry)} with { type: 'cf-worker' };`, ''];
  const account = config.account_id ? `  accountId: ${quote(config.account_id)},\n` : '';
  if (!modes.length) lines.push(`export default defineConfig({\n${account}  worker: ${print(main.worker, '  ')},\n});`);
  else {
    for (const [mode, { worker }] of modes) lines.push(`const ${modeName(mode)} = ${print(worker)};`, '');
    lines.push(`const main = ${print(main.worker)};`, '', `const modes = ${print(Object.fromEntries(modes.map(([mode]) => [mode, raw(modeName(mode))])))};`, '',
      `export default defineConfig(({ mode }) => ({\n${account}  worker: modes[mode as keyof typeof modes] ?? main,\n}));`);
  }
  return { text: `${lines.join('\n')}\n`, unsupported: [...new Set(unsupported)] };
}

const modeName = mode => `${mode.replace(/[^A-Za-z0-9]+(.)?/g, (_match, letter) => (letter ?? '').toUpperCase()).replace(/^(?=\d)/, '_')}Worker`;

/** Gives `APP_URL` a local address in development. Changes nothing in a file that already depends on the mode. */
export function addDevelopmentAddress(text) {
  const changed = text.replace(/(\bAPP_URL: bindings\.text\()('https:[^']*')\)/, "$1mode === 'development' ? 'http://localhost:5173' : $2)");
  if (changed === text || !/^export default defineConfig\(\{$/m.test(text) || !/^\}\);\n$/m.test(text)) return text;
  return changed.replace('export default defineConfig({', 'export default defineConfig(({ mode }) => ({').replace(/^\}\);\n$/m, '}));\n');
}

/** Adds a binding to `cloudflare.config.ts`. Returns null when the file has no single multi-line `env` object. */
export function addCloudflareBinding(text, name, expression) {
  const found = [...text.matchAll(/\benv: \{(?=(\r?\n[ \t]*)?)/g)];
  if (found.length !== 1) return null;
  const [{ 0: opening, 1: gap = ' ', index }] = found;
  const at = index + opening.length;
  const expressionHelper = expression.split('.')[0];
  const imported = /import \{([^}]*)\} from 'cf\/config';/.exec(text);
  if (!imported?.[1].split(',').some(item => item.trim() === expressionHelper)) return null;
  return `${text.slice(0, at)}${gap}${name}: ${expression},${text.slice(at)}`;
}

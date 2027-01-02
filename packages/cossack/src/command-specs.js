import { DEVELOPMENT_TRACE_SESSION } from '@cossackframework/framework/development-traces';
import { COSSACK_PACKAGES } from './installed-packages.js';
import { CommandSpec } from './command-spec.js';
import { cmsDiagnostics, cmsFlagDefinitions } from './cms/catalog.js';
import {
  ADAPTERS, FEATURES, AUTH_METHODS, OAUTH_PROVIDERS, UI_THEMES,
  DASHBOARD_MODULES, DATABASE_PROVIDERS, PRESET_REGISTRY,
} from '@cossackframework/scaffold/registry';

// Copy of testRunIdSchema in test-results-service.js. An import loads zod on every CLI start.
const TEST_RUN_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

const bool = (description, extra = {}) => ({ type: 'boolean', description, repeated: 'last', ...extra });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const choices = (description, values, extra = {}) => str(description, { choices: values, ...extra });
const list = (description, values) => choices(description, values, { list: true, repeated: true });
const database = choices('Database provider.', Object.keys(DATABASE_PROVIDERS), { aliases: ['dialect'] });
const yes = bool('Accept defaults without prompting.', { aliases: ['y'] });
const mode = str('Vite mode, which cloudflare.config.ts receives (default: production).');
const fullRoutes = bool('Return every detail of the routes. Needs --json.');
const commonDatabase = {
  config: str('ORM config path (default: orm.config.ts).'), mode,
  target: choices('Database target (default: local).', ['local', 'remote']),
  local: bool('Select the local database.'), remote: bool('Select the remote database.'),
};
const tenants = bool('Then the same on every tenant\'s database (orm.config.ts: tenants).');
const mutations = ['force', 'dry-run', 'json', 'help'];
const readonly = ['json', 'help'];
const dbGlobals = ['dry-run', 'json', 'help'];
const createFlags = {
  adapter: choices('Web runtime adapter.', ADAPTERS),
  'package-manager': choices('Package manager.', ['npm', 'pnpm', 'yarn', 'bun']),
  preset: choices('Application preset.', Object.keys(PRESET_REGISTRY)),
  features: list('Application features, comma separated.', FEATURES),
  database: { ...database, aliases: [] },
  'auth-methods': list('Authentication methods, comma separated.', AUTH_METHODS),
  oauth: list('OAuth providers, comma separated.', OAUTH_PROVIDERS),
  theme: choices('UI theme.', UI_THEMES),
  'dashboard-features': list('Dashboard modules, comma separated.', DASHBOARD_MODULES),
  yes,
};

function targetDiagnostics(_args, flags) {
  if (flags.local === true && flags.remote === true ||
      flags.local === true && flags.target === 'remote' ||
      flags.remote === true && flags.target === 'local') {
    return [{ code: 'COSSACK_OPTION_CONFLICT', severity: 'error',
      message: 'Select one database target using --target, --local, or --remote.' }];
  }
  return [];
}
function providerDiagnostics(_args, flags) {
  const runtime = flags.adapter ?? flags.runtime;
  if (runtime && flags.database && !DATABASE_PROVIDERS[flags.database]?.adapters.includes(runtime)) {
    return [{ code: 'COSSACK_TARGET_INCOMPATIBLE', severity: 'error',
      message: 'The database provider does not support the selected runtime.' }];
  }
  return [];
}
function localeDiagnostics(args, flags) {
  const locale = args[1] ?? flags.locale;
  const errors = [];
  if (args[0] === 'add' && !locale) errors.push({ code: 'COSSACK_ARGUMENT_MISSING',
    severity: 'error', message: 'Supply a locale positional argument or --locale.' });
  if (args[1] && flags.locale && args[1] !== flags.locale) errors.push({
    code: 'COSSACK_OPTION_CONFLICT', severity: 'error', message: 'The locale argument conflicts with --locale.' });
  if (locale && !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(locale)) errors.push({
    code: 'COSSACK_LOCALE_INVALID', severity: 'error', message: 'Use a locale code such as en, es, or zh-Hant.' });
  return errors;
}

export const commandSpecs = {
  preview: new CommandSpec({ name: 'preview', globals: ['json', 'help'],
    positionals: ['subcommand'], minPositionals: 1,
    flags: { account: str('Cloudflare account ID.'), state: str('State file under .cossack (default: .cossack/preview.json).') },
    subcommands: { create: { flags: { mode, name: str('Preview label.'), 'secrets-file': str('JSON file with the secrets of the preview.'),
      smoke: str('Path to request after the deployment (default: /).'), 'dry-run': bool('Check only. Write and deploy nothing.') } }, cleanup: {} },
    check: (args, flags) => args[0] === 'create' && !/^[a-f0-9]{32}$/i.test(flags.account ?? '')
      ? [{ code: 'COSSACK_PREVIEW_ACCOUNT_REQUIRED', severity: 'error', message: 'Pass the Cloudflare account ID with --account.' }] : [] }),
  resources: new CommandSpec({ name: 'resources', globals: readonly,
    positionals: ['subcommand'], minPositionals: 1,
    flags: { account: str('Cloudflare account ID.'), mode, verify: bool('Ask Cloudflare if the resources exist.') },
    subcommands: { plan: {} } }),
  create: new CommandSpec({ name: 'create', positionals: ['project-name'], minPositionals: 1,
    globals: mutations, flags: createFlags, check: providerDiagnostics }),
  deploy: new CommandSpec({ name: 'deploy', globals: ['json', 'help'], flags: {
    mode,
    'secrets-file': str('File with secrets to upload with the Worker, as JSON or KEY=value lines.'),
    'no-previous-files': bool('Remove the client files of earlier builds at once. By default they stay for a day.'),
    'dry-run': bool('Build and validate locally; writes build artifacts without uploading.'),
  } }),
  generate: new CommandSpec({ name: 'generate', aliases: ['g'], globals: mutations,
    positionals: ['type', 'name'], minPositionals: 2, flags: {
      head: bool('Generate a head() method.', { when: ['page', 'p'] }),
      title: str('Page title.', { when: ['page', 'p'] }),
      description: str('Page description.', { when: ['page', 'p'] }),
      'no-index': bool('Write a flat file, without a folder and index.ts.', { aliases: ['ni'], when: ['page', 'p'] }),
      package: bool('Write an npm package in ./<name>/ instead of src/plugins/<name>/.', { when: ['plugin', 'theme'] }),
      extends: str('Parent theme (default: default-theme).', { when: ['theme'] }),
      standalone: bool('Write a full theme without a parent.', { when: ['theme'] }),
    }, check: (_args, flags) => flags.standalone === true && flags.extends !== undefined
      ? [{ code: 'COSSACK_OPTION_CONFLICT', severity: 'error', message: '--standalone and --extends cannot be used together.' }] : [] }),
  delete: new CommandSpec({ name: 'delete', aliases: ['d'], globals: mutations,
    positionals: ['type', 'name'], minPositionals: 2 }),
  add: new CommandSpec({ name: 'add', globals: mutations,
    positionals: ['feature', 'component'], minPositionals: 1, flags: {
      theme: createFlags.theme, database, oauth: createFlags.oauth,
      'auth-methods': createFlags['auth-methods'],
      runtime: choices('Web runtime adapter.', ADAPTERS),
      features: { ...list('Dashboard modules, comma separated.', DASHBOARD_MODULES), when: ['dashboard'] }, yes,
      'allow-unrestricted': bool('Accept a plugin that asks for unrestricted access. It can do anything in this application.', { when: ['plugin'] }),
      'in-app': bool('Keep the plugin in the application where it could run isolated, for example without Workers Paid.', { when: ['plugin'] }),
    }, check: (args, flags) => [
      ...providerDiagnostics(args, flags),
      ...(args[1] && args[0] !== 'ui' && args[0] !== 'plugin' ? [{ code: 'COSSACK_ARGUMENT_UNEXPECTED', severity: 'error',
        message: 'A second argument is only supported by add ui <component> and add plugin <source>.' }] : []),
      ...(args[0] === 'plugin' && !args[1] ? [{ code: 'COSSACK_ARGUMENT_MISSING', severity: 'error',
        message: 'add plugin needs a package directory, .tgz tarball or npm package.' }] : []),
    ] }),
  plugins: new CommandSpec({ name: 'plugins', globals: mutations, positionals: ['subcommand', 'name'], minPositionals: 1,
    subcommands: {
      list: { positionals: [] },
      check: { positionals: ['name'] },
      search: { positionals: ['words...'], variadic: true },
      upgrade: { positionals: ['name'], minPositionals: 1, flags: { source: str('Render from this package directory, tarball or npm package instead of the recorded source.'),
        'allow-unrestricted': bool('Accept a new version that starts asking for unrestricted access.'),
        'in-app': bool('Keep the plugin in the application from now on.') } },
      remove: { positionals: ['name'], minPositionals: 1 },
    } }),
  remove: new CommandSpec({ name: 'remove', globals: mutations, positionals: ['feature'],
    minPositionals: 1, flags: { yes } }),
  adapter: new CommandSpec({ name: 'adapter', globals: mutations, positionals: ['adapter'],
    minPositionals: 1, flags: { database, yes },
    check: (args, flags) => providerDiagnostics(args, { ...flags, adapter: args[0] }) }),
  lang: new CommandSpec({ name: 'lang', globals: mutations, positionals: ['subcommand', 'locale'],
    minPositionals: 1, flags: { locale: str('Locale code (publish default: en).') },
    subcommands: { publish: { positionals: [] }, init: { positionals: [] }, add: { positionals: ['locale'] },
      extract: { positionals: [] }, check: { positionals: [] }, types: { positionals: [] } },
    check: localeDiagnostics }),
  migration: new CommandSpec({ name: 'migration', aliases: ['migrate'], globals: dbGlobals,
    positionals: ['subcommand', 'name'], minPositionals: 1, flags: commonDatabase,
    subcommands: {
      generate: { positionals: ['name'], flags: { output: str('Migration output path.'),
        'allow-destructive': bool('Allow destructive diff operations.') } },
      snapshot: { flags: { force: bool('Replace the model snapshot.') } },
      squash: { positionals: ['name'], flags: { output: str('Migration output path.'),
        prune: bool('Replace the migration files and barrel.') } },
      up: { flags: { tenants } }, latest: { flags: { tenants } }, down: {}, status: { flags: { tenants } }, check: { flags: { tenants } }, baseline: {},
      rehash: { positionals: ['name...'], minPositionals: 1, variadic: true, flags: { tenants } },
      plan: { flags: { direction: choices('Plan direction (default: up).', ['up', 'down']) } },
    }, check: targetDiagnostics }),
  seeder: new CommandSpec({ name: 'seeder', aliases: ['seed'], globals: dbGlobals,
    positionals: ['subcommand'], minPositionals: 1, flags: commonDatabase,
    subcommands: { run: { flags: { only: str('Seeder names, comma separated.') } }, list: {} },
    check: targetDiagnostics }),
  schema: new CommandSpec({ name: 'schema', globals: dbGlobals,
    positionals: ['subcommand'], minPositionals: 1, flags: commonDatabase,
    subcommands: {
      inspect: {},
      pull: { flags: { output: str('Generated model output path.'), force: bool('Replace generated models.') } },
      diff: { flags: { 'allow-destructive': bool('Allow destructive diff operations.') } },
      check: { flags: { 'allow-destructive': bool('Allow destructive diff operations.') } },
    }, check: targetDiagnostics }),
  studio: new CommandSpec({ name: 'studio', globals: ['dry-run', 'json', 'help'], flags: {
    port: str('Loopback port (1–65535).'), remote: bool('Use remote D1.'), database: str('Database binding/name.'),
    driver: choices('Database driver.', ['d1', 'sqlite', 'turso', 'postgres', 'mysql', 'hyperdrive-postgres', 'hyperdrive-mysql']),
    mode, 'no-open': bool('Do not open the browser.'), timeout: str('JSON startup deadline in milliseconds.'),
  }, check: (_args, flags) => flags.remote === true && flags.driver && flags.driver !== 'd1'
    ? [{ code: 'COSSACK_TARGET_INCOMPATIBLE', severity: 'error', message: '--remote requires the D1 driver.' }] : [] }),
  inspect: new CommandSpec({ name: 'inspect', globals: readonly, positionals: ['scope', 'route'],
    minPositionals: 1, subcommands: {
      cloudflare: { flags: { mode } },
      providers: { flags: { mode } },
      workflows: { flags: { mode } },
      schedules: { flags: { mode } },
      routes: { positionals: ['route'], flags: { mode, full: fullRoutes, verbose: bool('Include route details.') } },
    } }),
  check: new CommandSpec({ name: 'check', globals: readonly, positionals: ['scope'],
    flags: { mode, verbose: bool('Also list notes about settings that are not in use.') },
    subcommands: { cloudflare: {}, routes: { flags: { full: fullRoutes } }, providers: {}, workflows: {}, schedules: {}, templates: {} } }),
  routes: new CommandSpec({ name: 'routes', globals: ['json', 'help', 'dry-run'], flags: {
    mode, verbose: bool('Include route details.'), generate: bool('Generate .cossack/routes.ts for typed URL imports.'),
    full: fullRoutes,
    markdown: bool('Include Markdown routes. The Vite plugin must configure markdownProcessor.'),
  }, check: (_args, flags) => flags['dry-run'] === true && flags.generate !== true
    ? [{ code: 'COSSACK_OPTION_CONFLICT', severity: 'error', message: '--dry-run requires --generate for routes.' }] : [] }),
  config: new CommandSpec({ name: 'config', globals: ['json', 'help', 'dry-run'], flags: {
    mode, check: bool('Check declared requirements against the selected runtime and mode without executing factories.'),
    generate: bool('Generate .cossack/config.d.ts without evaluating configuration factories.'),
  }, check: (_args, flags) => flags['dry-run'] === true && flags.generate !== true
    ? [{ code: 'COSSACK_OPTION_CONFLICT', severity: 'error', message: '--dry-run requires --generate for config.' }] : [] }),
  call: new CommandSpec({ name: 'call', globals: readonly, positionals: ['path', 'method', 'arguments'], minPositionals: 1, variadic: true, flags: {
    visitor: str('Name of the visitor whose cookies the call uses (default: default).'), url: str('Address of the server (default: the running cossack dev).'),
  } }),
  logs: new CommandSpec({ name: 'logs', globals: readonly, flags: {
    errors: bool('Return only errors and warnings.'), limit: str('Number of entries, from the end (default: 50).'),
  }, check: (args, { limit }) => limit === undefined || /^[1-9]\d{0,3}$/.test(limit) ? [] : [{ code: 'COSSACK_OPTION_INVALID', severity: 'error', message: '--limit takes a number from 1 to 9999.' }] }),
  explain: new CommandSpec({ name: 'explain', globals: readonly, positionals: ['code'], minPositionals: 1 }),
  docs: new CommandSpec({ name: 'docs', globals: readonly, positionals: ['page'], variadic: true, flags: {
    full: bool('Return every detail of the installed packages as JSON.'),
    package: choices('Installed package to inspect.', COSSACK_PACKAGES), symbols: bool('Index declarations for the selected package.'),
    symbol: str('Return one exact public symbol; requires --package and --symbols.'),
  }, check: (args, flags) => {
    const invalid = message => [{ code: 'COSSACK_DOCS_QUERY_INVALID', severity: 'error', message }];
    if (args[0] === 'search' && !args.slice(1).join('').trim()) return invalid('Name the words to search for, for example: cossack docs search file upload.');
    if (args[0] !== 'search' && args.length > 1) return invalid(`Name one page, or search: cossack docs search ${args.join(' ')}.`);
    if (args.length && (flags.package || flags.symbols || flags.symbol || flags.full)) return invalid('A page or a search takes no --package, --symbols, --symbol or --full.');
    if (flags.symbols === true && !flags.package) return [{ code: 'COSSACK_DOCS_PACKAGE_REQUIRED', severity: 'error', message: '--symbols requires --package.' }];
    if (flags.symbol !== undefined && (!flags.symbols || !flags.symbol.trim() || flags.symbol.length > 256)) return [{ code: 'COSSACK_DOCS_SYMBOL_INVALID', severity: 'error', message: '--symbol requires --symbols and a nonempty name of at most 256 characters.' }];
    return [];
  } }),
  traces: new CommandSpec({ name: 'traces', globals: readonly, flags: { session: str('Read one capture session UUID; default is the most recently received capture.') },
    check: (_args, flags) => flags.session !== undefined && !DEVELOPMENT_TRACE_SESSION.test(flags.session)
      ? [{ code: 'COSSACK_TRACE_SESSION_INVALID', severity: 'error', message: 'Use a capture session UUID, not a path.' }] : [] }),
  'test-results': new CommandSpec({ name: 'test-results', globals: readonly, flags: {
    run: str('Read one recorded run UUID; default is the most recently started run.'),
  }, check: (_args, flags) => flags.run !== undefined && !TEST_RUN_ID.test(flags.run)
    ? [{ code: 'COSSACK_TEST_RUN_INVALID', severity: 'error', message: 'Use a test run UUID, not a file path.' }] : [] }),
  specs: new CommandSpec({ name: 'specs', globals: readonly, flags: {
    mode, output: str('Write the app model JSON to this file instead of stdout.'),
    schema: bool('Print the JSON Schema of the app model.'),
  } }),
  typecheck: new CommandSpec({ name: 'typecheck', globals: ['json', 'help'] }),
  info: new CommandSpec({ name: 'info', globals: readonly }),
  version: new CommandSpec({ name: 'version', aliases: ['v'], globals: readonly }),
  upgrade: new CommandSpec({ name: 'upgrade', globals: mutations, positionals: ['dir'], flags: {
    yes, tag: str('Release tag or exact version (default: latest).'),
    conflicts: choices('How to write an ejected copy or a plugin file whose merge conflicts (default: keep the file as it is).', ['markers']),
  } }),
  eject: new CommandSpec({ name: 'eject', globals: mutations, positionals: ['package', 'path'], minPositionals: 1, flags: {
    restore: bool('Delete an ejected copy and its record; the package\'s file is served again.'),
    diff: bool('Show what the package and the project each changed since the copy was made.'),
  } }),
  cms: new CommandSpec({ name: 'cms', globals: readonly, positionals: ['command', 'subcommand', 'arg', 'arg', 'arg', 'arg', 'arg', 'arg'], minPositionals: 1,
    flags: cmsFlagDefinitions(), check: cmsDiagnostics }),
  image: new CommandSpec({ name: 'image', globals: ['dry-run', 'json', 'help'],
    positionals: ['subcommand'], minPositionals: 1, subcommands: { optimize: {} }, flags: {
      format: choices('Output format (default: webp).', ['webp', 'avif']),
      quality: str('Output quality (0–100; default: 80).'),
    } }),
};
for (const name of ['dev', 'build', 'start', 'ssg']) {
  const flags = name === 'start' ? {} : { mode: str('Vite mode, which cloudflare.config.ts receives.') };
  commandSpecs[name] = new CommandSpec({ name, globals: readonly, flags, forwardsArgs: true });
}
export const inspectRoutesSpec = new CommandSpec({
  name: 'inspect', globals: readonly, positionals: ['route'],
  flags: { mode, full: fullRoutes, verbose: bool('Include route details.') },
});

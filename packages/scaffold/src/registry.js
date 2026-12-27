import { builtinModules } from 'node:module';
import { checkCapabilityRequirements } from '@cossackframework/core/runtime-capabilities';

export const ADAPTERS = ['cloudflare', 'node'];
export const FEATURES = ['ui', 'database', 'studio', 'auth', 'dashboard', 'markdown', 'examples', 'resource', 'mutation', 'scoped-service', 'protected-route', 'jobs', 'turnstile', 'schedules', 'notifications', 'workflows', 'ai', 'cms'];
export const AUTH_METHODS = ['credentials', 'magic-link', 'oauth'];
export const OAUTH_PROVIDERS = ['github', 'google', 'gitlab', 'facebook', 'microsoft'];
export const UI_THEMES = ['default', 'neutral', 'zinc', 'stone', 'gray', 'slate', 'blue', 'green', 'red'];
export const DASHBOARD_MODULES = ['users', 'sessions', 'settings', 'roles'];

const WORKER_NAME = /^[a-z0-9-]+$/;

/** The name is also the Cloudflare Worker name, which allows 63 characters. */
export function projectNameProblem(name) {
  if (typeof name !== 'string' || name.length === 0) return 'The project name is empty.';
  if (name.length > 63) return 'The project name must be 63 characters or fewer (Cloudflare Worker name limit).';
  if (name !== name.toLowerCase() && WORKER_NAME.test(name.toLowerCase())) return 'The project name must be lowercase.';
  if (!WORKER_NAME.test(name)) return 'The project name may contain only lowercase letters, digits and dashes.';
  if (name.startsWith('-') || name.endsWith('-')) return 'The project name must start and end with a letter or digit.';
  if (builtinModules.includes(name)) return `The project name "${name}" is a Node.js built-in module name.`;
  return null;
}

export const FEATURE_REGISTRY = {
  ui: { requires: [] },
  database: { requires: [] },
  studio: { requires: ['database'] },
  auth: { requires: ['ui', 'database'] },
  dashboard: { requires: ['auth'] },
  markdown: { requires: [] },
  examples: { requires: ['ui', 'markdown'] },
  resource: { requires: [] },
  mutation: { requires: [] },
  'scoped-service': { requires: [] },
  'protected-route': { requires: ['auth'] },
  jobs: { requires: [] },
  turnstile: { requires: ['ui'] },
  schedules: { requires: ['jobs'] },
  notifications: { requires: ['jobs'] },
  workflows: { requires: [] },
  ai: { requires: ['ui'] },
  cms: { requires: ['ui', 'auth', 'dashboard', 'markdown'] },
};

export const FEATURE_CONFLICTS = [
  { features: ['cms', 'examples'], reason: 'The CMS serves the site\'s pages, so it cannot be combined with examples. Leave out examples (with cossack create, use --preset minimal, the default with cms; in a project, run cossack remove examples first).' },
];

export function defaultPreset(features) {
  return features.includes('cms') ? 'minimal' : 'full-stack';
}

export function authStore(features) {
  return features.includes('cms') ? 'cms' : 'database';
}

function requirementsOf(feature, requested) {
  return FEATURE_REGISTRY[feature].requires;
}

export const PRESET_REGISTRY = {
  minimal: { features: [] },
  database: { features: ['database'] },
  auth: { features: ['ui', 'database', 'auth'] },
  'full-stack': {
    features: ['ui', 'database', 'auth', 'dashboard', 'examples'],
    dashboardModules: DASHBOARD_MODULES,
  },
};

export const DATABASE_PROVIDERS = {
  d1: { adapters: ['cloudflare'] },
  sqlite: { adapters: ['node'] },
  turso: { adapters: ADAPTERS },
  postgres: { adapters: ['node'] },
  mysql: { adapters: ['node'] },
  'hyperdrive-postgres': { adapters: ['cloudflare'] },
  'hyperdrive-mysql': { adapters: ['cloudflare'] },
  romedb: { adapters: ADAPTERS },
};

export function parseList(value) {
  if (value === undefined || value === null || value === false || value === '') return [];
  const values = Array.isArray(value) ? value : [value];
  return values
    .flatMap((item) => String(item).split(','))
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function assertKnown(values, supported, label) {
  const duplicate = values.find((value, index) => values.indexOf(value) !== index);
  if (duplicate) {
    throw new Error(`Duplicate ${label}: ${duplicate}. Supported values: ${supported.join(', ')}`);
  }
  const invalid = values.filter((value) => !supported.includes(value));
  if (invalid.length) {
    throw new Error(`Unknown ${label}(s): ${invalid.join(', ')}. Supported values: ${supported.join(', ')}`);
  }
}

export function resolveFeatures(explicit) {
  const requested = parseList(explicit);
  assertKnown(requested, FEATURES, 'feature');
  const resolved = new Set();
  const visit = (feature) => {
    for (const dependency of requirementsOf(feature, requested)) visit(dependency);
    resolved.add(feature);
  };
  for (const feature of requested) visit(feature);
  return FEATURES.filter((feature) => resolved.has(feature));
}

export function removeFeature(explicit, feature) {
  const requested = parseList(explicit);
  assertKnown(requested, FEATURES, 'feature');
  assertKnown([feature], FEATURES, 'feature');
  const selected = new Set(requested.filter((selectedFeature) =>
    !resolveFeatures([selectedFeature]).includes(feature),
  ));
  // Studio needs a database. Removing Studio keeps it.
  if (feature === 'studio' && requested.includes('studio')) selected.add('database');
  return FEATURES.filter((candidate) => selected.has(candidate));
}

export function resolveDashboardModules(value, dashboardSelected) {
  if (!dashboardSelected) return [];
  const modules = value === undefined ? [...DASHBOARD_MODULES] : parseList(value);
  assertKnown(modules, DASHBOARD_MODULES, 'dashboard module');
  return DASHBOARD_MODULES.filter((module) => modules.includes(module));
}

export function resolveRecipe(options = {}) {
  const adapter = options.adapter ?? options.runtime ?? 'cloudflare';
  if (!ADAPTERS.includes(adapter)) {
    throw new Error(`Unknown adapter "${adapter}". Supported values: ${ADAPTERS.join(', ')}`);
  }

  const optionFeatures = options.features === undefined ? [] : parseList(options.features);
  const preset = options.preset ?? defaultPreset(optionFeatures);
  if (!PRESET_REGISTRY[preset]) {
    throw new Error(`Unknown preset "${preset}". Supported values: ${Object.keys(PRESET_REGISTRY).join(', ')}`);
  }

  const presetFeatures = PRESET_REGISTRY[preset].features;
  const explicitFeatures = FEATURES.filter((feature) =>
    [...presetFeatures, ...optionFeatures].includes(feature),
  );
  assertKnown(optionFeatures, FEATURES, 'feature');
  const resolvedFeatures = resolveFeatures(explicitFeatures);
  for (const conflict of FEATURE_CONFLICTS) {
    if (conflict.features.every(feature => resolvedFeatures.includes(feature))) throw new Error(conflict.reason);
  }

  const database = resolvedFeatures.includes('cms') ? 'romedb'
    : options.database ?? (adapter === 'cloudflare' ? 'd1' : 'sqlite');
  if (!DATABASE_PROVIDERS[database]) {
    throw new Error(`Unknown database provider "${database}". Supported values: ${Object.keys(DATABASE_PROVIDERS).join(', ')}`);
  }
  if (!DATABASE_PROVIDERS[database].adapters.includes(adapter)) {
    throw new Error(`Database provider "${database}" is not supported by the ${adapter} adapter`);
  }
  const oauth = parseList(options.oauth);
  assertKnown(oauth, OAUTH_PROVIDERS, 'OAuth provider');
  const authMethods = options.authMethods === undefined
    ? (oauth.length ? ['credentials', 'magic-link', 'oauth'] : ['credentials', 'magic-link'])
    : parseList(options.authMethods);
  assertKnown(authMethods, AUTH_METHODS, 'auth method');
  if (resolvedFeatures.includes('auth') && authMethods.length === 0) {
    throw new Error(`Select at least one auth method: ${AUTH_METHODS.join(', ')}`);
  }
  if (resolvedFeatures.includes('auth') && authMethods.includes('oauth') && oauth.length === 0) {
    throw new Error(`OAuth authentication requires at least one provider: ${OAUTH_PROVIDERS.join(', ')}`);
  }
  if (authStore(resolvedFeatures) === 'cms' && !authMethods.includes('credentials')) {
    throw new Error('The cms feature always signs in with email and password. Add oauth to it: --auth-methods credentials,oauth.');
  }
  if (!authMethods.includes('oauth') && oauth.length) {
    throw new Error('OAuth providers were configured but the oauth auth method is not enabled');
  }
  const theme = options.theme ?? 'default';
  assertKnown([theme], UI_THEMES, 'UI theme');

  const dashboardValue = options.dashboardModules ?? options.dashboardFeatures ??
    PRESET_REGISTRY[preset].dashboardModules;
  const dashboardModules = resolveDashboardModules(
    dashboardValue,
    resolvedFeatures.includes('dashboard'),
  );

  const recipe = {
    adapter,
    preset,
    explicitFeatures,
    resolvedFeatures,
    dashboardModules,
    config: {
      database,
      authMethods,
      oauth,
      theme,
    },
  };
  return recipe;
}

export function ormOnRomeDB(recipe) {
  return recipe.resolvedFeatures.includes('database') && recipe.config.database === 'romedb';
}

export function jobLedger(recipe) {
  return recipe.resolvedFeatures.includes('cms') ? 'romedb' : 'd1';
}

export function recipeCapabilityDiagnostics(recipe) {
  return checkCapabilityRequirements(recipe.adapter, recipeCapabilityRequirements(recipe))
    .filter(result => result.code !== 'COSSACK_CAPABILITY_BINDING_MISSING');
}

export function recipeCapabilityRequirements(recipe) {
  const requirements = [];
  const add = (feature, requires) => requirements.push({
    feature, source: { file: 'package.json' }, requires,
  });
  if (recipe.resolvedFeatures.includes('workflows')) add('workflows/cloudflare', { cloudflareBindings: ['WORKFLOWS'] });
  const ledger = jobLedger(recipe) === 'd1' ? ['JOB_STATE'] : [];
  if (recipe.resolvedFeatures.includes('jobs')) add('jobs/cloudflare-queues', { cloudflareBindings: ['JOBS', ...ledger] });
  if (recipe.resolvedFeatures.includes('schedules')) add('schedules/cloudflare-cron', { cloudflareBindings: ['JOBS', ...ledger] });
  if (recipe.resolvedFeatures.includes('notifications')) add('notifications/cloudflare-email', { cloudflareBindings: ['EMAIL', ...ledger] });
  if (recipe.resolvedFeatures.includes('cms')) add('cms', { transports: ['http'], ...(recipe.adapter === 'cloudflare' ? { cloudflareBindings: ['ROMEDB_PENDING', 'MEDIA'] } : { filesystem: true }) });
  if (recipe.resolvedFeatures.includes('ai')) add('ai', { transports: ['http'] });
  if (recipe.resolvedFeatures.includes('resource')) add('resource', { transports: ['http'] });
  if (recipe.resolvedFeatures.includes('mutation')) add('mutation', { transports: ['http'] });
  if (recipe.resolvedFeatures.includes('scoped-service')) add('scoped-service', { transports: ['http'] });
  if (recipe.resolvedFeatures.includes('protected-route')) add('protected-route', { transports: ['http'] });
  if (recipe.resolvedFeatures.includes('database') && recipe.config.database === 'sqlite') {
    add('database/sqlite', { filesystem: true });
  }
  if (recipe.resolvedFeatures.includes('database')) {
    if (recipe.config.database === 'd1') add('database/d1', { cloudflareBindings: ['DB'] });
    if (recipe.config.database.startsWith('hyperdrive-')) {
      add(`database/${recipe.config.database}`, { cloudflareBindings: ['HYPERDRIVE'] });
    }
    if (recipe.config.database === 'romedb') {
      add('database/romedb', recipe.adapter === 'cloudflare' ? { cloudflareBindings: ['ROMEDB_PENDING'] } : { filesystem: true });
    }
  }
  return requirements;
}

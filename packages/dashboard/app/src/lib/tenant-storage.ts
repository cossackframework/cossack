// Where a tenant's files are, for the project's own storage (docs/tenants.md: "Files of a
// tenant"). The dashboard stores no files; these give a project's `Storage` one rule.
// `src/tenants.ts` has them for the tenant of the request: `tenantStoragePrefix()`,
// `inTenantStorage(key)`.

/** A tenant, as far as its files go: the name of its database, which never changes. */
export interface StorageTenant { readonly database: string }

const MAIN_PREFIX = 'main/';
// The same names as a tenant's database (TENANT_DATABASE in @cossackframework/database).
const DATABASE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/**
 * The key prefix of a tenant's files: `tenants/<database>/`, or `main/` for the main host
 * (null). It ends with `/`, so no tenant's prefix starts another's.
 */
export function storagePrefix(tenant: StorageTenant | null): string {
  if (!tenant) return MAIN_PREFIX;
  if (!DATABASE.test(tenant.database)) throw new Error('A tenant\'s database name has lowercase letters, digits, - and _ only.');
  return `tenants/${tenant.database}/`;
}

/**
 * Whether a key is a file of this tenant. False for every key of another tenant, of the main
 * host, without a prefix, and for one that steps out of its prefix (`..`, `//`, `\`).
 */
export function inStorage(tenant: StorageTenant | null, key: string): boolean {
  if (typeof key !== 'string') return false;
  const prefix = storagePrefix(tenant);
  if (!key.startsWith(prefix) || key.length === prefix.length) return false;
  if (key.includes('\\') || key.includes('\0')) return false;
  return key.slice(prefix.length).split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..');
}

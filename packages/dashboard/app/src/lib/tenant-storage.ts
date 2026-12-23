export interface StorageTenant { readonly database: string }

const MAIN_PREFIX = 'main/';
const DATABASE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export function storagePrefix(tenant: StorageTenant | null): string {
  if (!tenant) return MAIN_PREFIX;
  if (!DATABASE.test(tenant.database)) throw new Error('A tenant\'s database name has lowercase letters, digits, - and _ only.');
  return `tenants/${tenant.database}/`;
}

export function inStorage(tenant: StorageTenant | null, key: string): boolean {
  if (typeof key !== 'string') return false;
  const prefix = storagePrefix(tenant);
  if (!key.startsWith(prefix) || key.length === prefix.length) return false;
  if (key.includes('\\') || key.includes('\0')) return false;
  return key.slice(prefix.length).split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..');
}

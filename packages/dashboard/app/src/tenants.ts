import { tenantORM } from '@/orm/factory';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context } from 'hono';
import type { ORM } from '@cossackframework/database';
import { getRequestContext } from '@cossackframework/core';
import { authOptions } from './auth-options';
import { Tenant, TenantDomain, TenantNetwork } from '@cossackframework/database/tables';
import { inStorage, storagePrefix } from './lib/tenant-storage';

export interface TenantInfo {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly database: string;
  readonly status: 'creating' | 'active' | 'archived' | 'deleted';
  readonly primaryHost?: string;
}

const TENANT = 'tenant';
const MAIN_ORM = 'tenant:main-orm';
const TENANT_ORM = 'tenant:orm';

export const tenantsEnabled = authOptions.tenants.enabled;
export const sharedSignIn = tenantsEnabled && authOptions.tenants.signIn === 'shared';

export const TENANT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const RESERVED_SLUGS: readonly string[] = ['www', 'main', 'new', 'app', 'api', 'admin'];

export function hostName(url: string): string {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

export function mainHost(): string {
  return hostName(env('APP_URL', ''));
}

/** Not on the request, because one request can run work for several tenants. */
interface TenantScope {
  readonly tenant: TenantInfo | null;
  readonly main: ORM | undefined;
  readonly orm: ORM;
  readonly env: unknown;
  readonly home: 'tenant' | 'main' | undefined;
}
const tenantScope = new AsyncLocalStorage<TenantScope>();

export function currentTenant(c: Context | undefined = getRequestContext()): TenantInfo | null {
  const scope = tenantScope.getStore();
  if (scope) return scope.tenant;
  return (c?.get(TENANT as never) as TenantInfo | undefined) ?? null;
}

/** `tenants/<database>/` on a tenant's host, `main/` on the main host. */
export function tenantStoragePrefix(): string {
  return storagePrefix(currentTenant());
}

/** Use this as the `authorize` option of a project's `Storage`. */
export function inTenantStorage(key: string): boolean {
  return inStorage(currentTenant(), key);
}

function marks(): { main: ORM | undefined; orm: ORM | undefined; home: 'tenant' | 'main' | undefined } {
  const scope = tenantScope.getStore();
  if (scope) return scope;
  const c = getRequestContext();
  return { main: c?.get(MAIN_ORM as never) as ORM | undefined, orm: c?.get(TENANT_ORM as never) as ORM | undefined, home: c?.get(ACCOUNT_HOME as never) as 'tenant' | 'main' | undefined };
}

/** Runs `work` in the main database, or in the tenant's for an account of that tenant only. */
export function accounts<T>(work: () => Promise<T>): Promise<T> {
  const { main, home } = marks();
  if ((accountHome.getStore() ?? home) === 'tenant') return inTenant(work);
  return main ? main.run(work) : work();
}

const accountHome = new AsyncLocalStorage<'tenant' | 'main'>();
const ACCOUNT_HOME = 'tenant:account-home';

export function asTenantAccount<T>(work: () => Promise<T>): Promise<T> {
  return currentTenant() ? accountHome.run('tenant', work) : work();
}

export function asMainAccount<T>(work: () => Promise<T>): Promise<T> {
  return accountHome.run('main', work);
}

export function tenantAccountHome(): boolean {
  return currentTenant() !== null && (accountHome.getStore() ?? marks().home) === 'tenant';
}

/** @internal */
export function markTenantAccountRequest(c: Context): void {
  c.set(ACCOUNT_HOME as never, 'tenant' as never);
}

export function inTenant<T>(work: () => Promise<T>): Promise<T> {
  const { orm } = marks();
  return orm ? orm.run(work) : work();
}

/** For work without a request, such as a schedule. `env` opens the tenants' databases. */
export function withMainORM<T>(orm: ORM, env: unknown, work: () => Promise<T>): Promise<T> {
  return tenantScope.run({ main: orm, orm, env, tenant: null, home: undefined }, () => orm.run(work));
}

export async function withTenant<T>(tenant: Pick<TenantInfo, 'database' | 'slug'> & Partial<TenantInfo>, work: () => Promise<T>): Promise<T> {
  const c = getRequestContext();
  const env = c?.env ?? tenantScope.getStore()?.env;
  const opened = await tenantORM(env, tenant);
  const outer = marks();
  try {
    return await tenantScope.run({
      main: outer.main ?? (c?.get('orm' as never) as ORM | undefined),
      orm: opened.orm,
      env,
      tenant: tenant.id ? tenant as TenantInfo : currentTenant(),
      home: tenant.id ? undefined : outer.home,
    }, () => opened.orm.run(work));
  } finally {
    await opened.release();
  }
}

function info(row: Tenant, primaryHost?: string): TenantInfo {
  return { id: row.id, slug: row.slug, name: row.name, database: row.database, status: row.status, ...(primaryHost ? { primaryHost } : {}) };
}

let running: { at: number; value: boolean } | undefined;

export async function tenantsRunning(): Promise<boolean> {
  if (!tenantsEnabled) return false;
  if (running && Date.now() - running.at < LOOKUP_MS) return running.value;
  const row = await TenantNetwork.findOne({ where: { key: 'enabled' } });
  running = { at: Date.now(), value: row?.value !== 'false' };
  return running.value;
}

/** @internal */
export async function setTenantsRunning(on: boolean): Promise<void> {
  await TenantNetwork.upsert({ key: 'enabled', value: on ? 'true' : 'false', updatedAt: new Date() }, ['key']);
  running = undefined;
  forgetTenantHosts();
}

export async function tenantRegistrationOn(): Promise<boolean> {
  return (await TenantNetwork.findOne({ where: { key: 'registration' } }))?.value === 'on';
}

/** @internal */
export async function setTenantRegistrationOn(on: boolean): Promise<void> {
  await TenantNetwork.upsert({ key: 'registration', value: on ? 'on' : 'off', updatedAt: new Date() }, ['key']);
}

export async function tenantClaimingHost(host: string): Promise<string | null> {
  return (await TenantDomain.findOne({ where: { host } }))?.tenantId ?? null;
}

const lookups = new Map<string, { at: number; tenant: TenantInfo | null }>();
const LOOKUP_MS = 30_000;

/** Other servers use the old host for up to 30 seconds. @internal */
export function forgetTenantHosts(): void {
  lookups.clear();
}

export async function tenantOfHost(host: string, main = mainHost()): Promise<TenantInfo | null> {
  const known = lookups.get(host);
  if (known && Date.now() - known.at < LOOKUP_MS) return known.tenant;
  let row: Tenant | null = null;
  if (main && host.endsWith(`.${main}`)) {
    const slug = host.slice(0, -main.length - 1);
    if (TENANT_SLUG.test(slug)) row = await Tenant.findOne({ where: { slug } });
  }
  if (!row) {
    const domain = await TenantDomain.findOne({ where: { host } });
    if (domain?.verifiedAt) row = await Tenant.findOne({ where: { id: domain.tenantId } });
  }
  const primary = row ? await TenantDomain.findOne({ where: { tenantId: row.id, isPrimary: true } }) : null;
  const tenant = row ? info(row, primary?.verifiedAt ? primary.host : undefined) : null;
  if (lookups.size > 2000) lookups.clear();
  lookups.set(host, { at: Date.now(), tenant });
  return tenant;
}

export function tenantOrigin(tenant: Pick<TenantInfo, 'slug' | 'primaryHost'> | null): string | null {
  const configured = env('APP_URL', '');
  if (!configured) return null;
  const url = new URL(configured);
  if (tenant) url.hostname = tenant.primaryHost ?? `${tenant.slug}.${url.hostname}`;
  return url.origin;
}

/** @internal */
export function markTenantRequest(c: Context, tenant: TenantInfo, main: ORM, orm: ORM): void {
  c.set(TENANT as never, tenant as never);
  c.set(MAIN_ORM as never, main as never);
  c.set(TENANT_ORM as never, orm as never);
}

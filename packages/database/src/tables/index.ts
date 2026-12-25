/** Tables of the framework, and the migrations that create and change them. */
import { User } from './models/User.js';
import { Session } from './models/Session.js';
import { OAuthAccount } from './models/OAuthAccount.js';
import { UserSecurity } from './models/UserSecurity.js';
import { Passkey } from './models/Passkey.js';
import { AuthChallenge } from './models/AuthChallenge.js';
import { AuthAttempt } from './models/AuthAttempt.js';
import { ApiToken } from './models/ApiToken.js';
import { Tenant } from './models/Tenant.js';
import { TenantDomain } from './models/TenantDomain.js';
import { TenantMember } from './models/TenantMember.js';
import { TenantHandoff } from './models/TenantHandoff.js';
import { TenantNetwork } from './models/TenantNetwork.js';
import { TenantSession } from './models/TenantSession.js';
import { Role } from './models/Role.js';
import { UserRole } from './models/UserRole.js';
import { CacheItem } from './models/CacheItem.js';
import m0001 from './migrations/0001_create_users.js';
import m0002 from './migrations/0002_create_sessions.js';
import m0003 from './migrations/0003_create_roles.js';
import m0004 from './migrations/0004_create_user_roles.js';
import m0005 from './migrations/0005_create_oauth_accounts.js';
import m0006 from './migrations/0006_create_cache_table.js';
import m0007 from './migrations/0007_create_account_security.js';
import m0008 from './migrations/0008_create_api_tokens.js';
import m0009 from './migrations/0009_create_tenants.js';

export { User } from './models/User.js';
export { Session } from './models/Session.js';
export { OAuthAccount } from './models/OAuthAccount.js';
export { UserSecurity } from './models/UserSecurity.js';
export { Passkey } from './models/Passkey.js';
export { AuthChallenge } from './models/AuthChallenge.js';
export { AuthAttempt } from './models/AuthAttempt.js';
export { ApiToken } from './models/ApiToken.js';
export { Tenant } from './models/Tenant.js';
export { TenantDomain } from './models/TenantDomain.js';
export { TenantMember } from './models/TenantMember.js';
export { TenantHandoff } from './models/TenantHandoff.js';
export { TenantNetwork } from './models/TenantNetwork.js';
export { TenantSession } from './models/TenantSession.js';
export { Role } from './models/Role.js';
export { UserRole } from './models/UserRole.js';
export { CacheItem } from './models/CacheItem.js';
export type { RoleAssignment } from './models/User.js';
export type { SessionKind } from './models/Session.js';

/** Users, sessions, roles and tenants. */
export const accountModels = [User, Session, OAuthAccount, UserSecurity, Passkey, AuthChallenge, AuthAttempt, ApiToken, Tenant, TenantDomain, TenantMember, TenantHandoff, TenantNetwork, TenantSession, Role, UserRole] as const;
export const accountMigrations = [m0001, m0002, m0003, m0004, m0005, m0007, m0008, m0009] as const;

/** The table of `createDatabaseCacheStore()`. */
export const cacheModels = [CacheItem] as const;
export const cacheMigrations = [m0006] as const;

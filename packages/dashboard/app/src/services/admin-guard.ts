// Each write carries its own condition, so two parallel writes cannot remove the last administrator.
// PostgreSQL and MySQL also need a row lock.
import { atomic, currentDialect, sql } from '@cossackframework/database';

type Fragment = ReturnType<typeof sql.fragment>;

const ADMIN = 'admin';

/** MySQL refuses a subquery on the table that the statement writes, unless it is a derived table. */
function exists(select: Fragment, alias: string): Fragment {
  return currentDialect() === 'mysql'
    ? sql.fragment`EXISTS (SELECT 1 FROM (${select} LIMIT 1) AS ${sql.unsafe(alias)})`
    : sql.fragment`EXISTS (${select})`;
}

function anotherAdmin(userId: string): Fragment {
  return exists(sql.fragment`SELECT ur.user_id FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id
    WHERE ur.role_id = ${ADMIN} AND ur.user_id <> ${userId} AND u.status = 'active'`, 'other_admins');
}

function anotherNetworkAdmin(userId: string): Fragment {
  return exists(sql.fragment`SELECT o.id FROM users o WHERE o.network_admin = TRUE AND o.status = 'active' AND o.id <> ${userId}`, 'other_network_admins');
}

function keepsAnAdmin(userId: string): Fragment {
  return sql.fragment`(NOT ${exists(sql.fragment`SELECT mine.user_id FROM user_roles mine WHERE mine.user_id = ${userId} AND mine.role_id = ${ADMIN}`, 'own_admin')} OR ${anotherAdmin(userId)})`;
}

function keepsANetworkAdmin(userId: string): Fragment {
  return sql.fragment`(network_admin = FALSE OR ${anotherNetworkAdmin(userId)})`;
}

async function guarded(write: Fragment, locks: { admins?: boolean; networkAdmins?: boolean }): Promise<boolean> {
  const statements: Fragment[] = [];
  if (currentDialect() !== 'sqlite') {
    // Every caller locks the rows in the same order, which prevents a deadlock.
    if (locks.admins) statements.push(sql.fragment`SELECT id FROM roles WHERE id = ${ADMIN} FOR UPDATE`);
    if (locks.networkAdmins) statements.push(sql.fragment`SELECT id FROM users WHERE network_admin = TRUE ORDER BY id FOR UPDATE`);
  }
  statements.push(write);
  const results = await atomic(statements);
  return (results[results.length - 1]!.meta.rowsAffected ?? 0) > 0;
}

export function removeAdminRole(userId: string): Promise<boolean> {
  return guarded(sql.fragment`DELETE FROM user_roles WHERE user_id = ${userId} AND role_id = ${ADMIN} AND ${anotherAdmin(userId)}`, { admins: true });
}

export function disableAccount(userId: string, network: boolean): Promise<boolean> {
  return guarded(sql.fragment`UPDATE users SET status = 'disabled' WHERE id = ${userId} AND status <> 'disabled'
    AND ${keepsAnAdmin(userId)} ${network ? sql.fragment`AND ${keepsANetworkAdmin(userId)}` : sql.fragment``}`, { admins: true, networkAdmins: network });
}

export function deleteAccountRow(userId: string, network: boolean): Promise<boolean> {
  return guarded(sql.fragment`DELETE FROM users WHERE id = ${userId}
    AND ${keepsAnAdmin(userId)} ${network ? sql.fragment`AND ${keepsANetworkAdmin(userId)}` : sql.fragment``}`, { admins: true, networkAdmins: network });
}

export function removeNetworkAdmin(userId: string): Promise<boolean> {
  return guarded(sql.fragment`UPDATE users SET network_admin = FALSE WHERE id = ${userId} AND network_admin = TRUE AND ${anotherNetworkAdmin(userId)}`, { networkAdmins: true });
}

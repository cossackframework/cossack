// The writes that can leave an application without an administrator, each decided by the
// database in the statement that writes: two of them sent at once cannot both pass.
//
// SQLite, D1, Turso and RomeDB run one statement at a time, so the condition in the statement
// is enough. PostgreSQL and MySQL run statements of two transactions together, so there the
// write follows a row lock in the same transaction: the second transaction waits for the first
// and then reads what it left. Every function runs in the current ORM scope and answers
// whether its row changed.
import { atomic, currentDialect, sql } from '@cossackframework/database';

type Fragment = ReturnType<typeof sql.fragment>;

/** The administrators' role. */
const ADMIN = 'admin';

/** MySQL refuses a subquery on the table a statement writes, unless the subquery is a table of its own first. */
function exists(select: Fragment, alias: string): Fragment {
  return currentDialect() === 'mysql'
    ? sql.fragment`EXISTS (SELECT 1 FROM (${select} LIMIT 1) AS ${sql.unsafe(alias)})`
    : sql.fragment`EXISTS (${select})`;
}

/** Someone else is active and has the admin role. */
function anotherAdmin(userId: string): Fragment {
  return exists(sql.fragment`SELECT ur.user_id FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id
    WHERE ur.role_id = ${ADMIN} AND ur.user_id <> ${userId} AND u.status = 'active'`, 'other_admins');
}

/** Someone else is an active network administrator. */
function anotherNetworkAdmin(userId: string): Fragment {
  return exists(sql.fragment`SELECT o.id FROM users o WHERE o.network_admin = TRUE AND o.status = 'active' AND o.id <> ${userId}`, 'other_network_admins');
}

/** The user has no admin role, or someone else keeps it. */
function keepsAnAdmin(userId: string): Fragment {
  return sql.fragment`(NOT ${exists(sql.fragment`SELECT mine.user_id FROM user_roles mine WHERE mine.user_id = ${userId} AND mine.role_id = ${ADMIN}`, 'own_admin')} OR ${anotherAdmin(userId)})`;
}

/** The row written (`users`) is no network administrator, or someone else is one. */
function keepsANetworkAdmin(userId: string): Fragment {
  return sql.fragment`(network_admin = FALSE OR ${anotherNetworkAdmin(userId)})`;
}

/** Run a guarded write after the locks its conditions need; true when it changed a row. */
async function guarded(write: Fragment, locks: { admins?: boolean; networkAdmins?: boolean }): Promise<boolean> {
  const statements: Fragment[] = [];
  if (currentDialect() !== 'sqlite') {
    // The same rows in the same order for every caller, so two callers wait and never deadlock.
    if (locks.admins) statements.push(sql.fragment`SELECT id FROM roles WHERE id = ${ADMIN} FOR UPDATE`);
    if (locks.networkAdmins) statements.push(sql.fragment`SELECT id FROM users WHERE network_admin = TRUE ORDER BY id FOR UPDATE`);
  }
  statements.push(write);
  const results = await atomic(statements);
  return (results[results.length - 1]!.meta.rowsAffected ?? 0) > 0;
}

/** Take the admin role from a user while someone else, active, keeps it. */
export function removeAdminRole(userId: string): Promise<boolean> {
  return guarded(sql.fragment`DELETE FROM user_roles WHERE user_id = ${userId} AND role_id = ${ADMIN} AND ${anotherAdmin(userId)}`, { admins: true });
}

/** Disable an account that is not disabled yet, unless it is the last administrator (or, with `network`, the last network administrator). */
export function disableAccount(userId: string, network: boolean): Promise<boolean> {
  return guarded(sql.fragment`UPDATE users SET status = 'disabled' WHERE id = ${userId} AND status <> 'disabled'
    AND ${keepsAnAdmin(userId)} ${network ? sql.fragment`AND ${keepsANetworkAdmin(userId)}` : sql.fragment``}`, { admins: true, networkAdmins: network });
}

/** Delete an account's row, unless it is the last administrator (or, with `network`, the last network administrator). */
export function deleteAccountRow(userId: string, network: boolean): Promise<boolean> {
  return guarded(sql.fragment`DELETE FROM users WHERE id = ${userId}
    AND ${keepsAnAdmin(userId)} ${network ? sql.fragment`AND ${keepsANetworkAdmin(userId)}` : sql.fragment``}`, { admins: true, networkAdmins: network });
}

/** Stop an account being a network administrator while someone else, active, is one. */
export function removeNetworkAdmin(userId: string): Promise<boolean> {
  return guarded(sql.fragment`UPDATE users SET network_admin = FALSE WHERE id = ${userId} AND network_admin = TRUE AND ${anotherNetworkAdmin(userId)}`, { networkAdmins: true });
}

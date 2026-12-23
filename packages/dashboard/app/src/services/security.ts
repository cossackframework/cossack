import { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, verifyTotp } from '@cossackframework/auth';
import { ClientVisibleError } from '@cossackframework/core';
import { atomic, currentDialect, isWriteConflict, LessThanOrEqual, MoreThan, sql } from '@cossackframework/database';
import { AuthAttempt } from '@/models/AuthAttempt';
import { AuthChallenge } from '@/models/AuthChallenge';
import { Passkey } from '@/models/Passkey';
import { UserSecurity } from '@/models/UserSecurity';

export interface PasskeyInfo {
  id: string;
  name: string;
  deviceType: string | null;
  backedUp: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface StoredPasskey extends PasskeyInfo {
  userId: string;
  publicKey: string;
  counter: number;
  transports: string[] | null;
}

export interface AccountSecurity {
  totp: boolean;
  recoveryCodes: number;
  passkeys: PasskeyInfo[];
}

export type ChallengeKind = 'signin' | 'passkey-register' | 'passkey-signin';

export const SIGN_IN_ATTEMPTS = 5;
/** A correct password does not reset this count. */
export const SECOND_FACTOR_LOCK = Object.freeze({ windowMs: 15 * 60_000, perAccount: 10 });
export const SIGN_IN_LOCK = Object.freeze({ windowMs: 15 * 60_000, perEmail: 5, perAddress: 20 });
export const RESET_REQUESTS = Object.freeze({ windowMs: 60 * 60_000, perEmail: 3, perAddress: 10 });

/** Tests and the CMS replace this clock. */
export const clock = { now: (): number => Date.now() };

export function randomToken(bytes = 32): string {
  const random = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...random)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function emailKey(email: string): Promise<string> {
  return `signin:e:${await sha256Hex(email.trim().toLowerCase())}`;
}

function addressKey(address: string): string {
  return `signin:a:${(address || 'unknown').replace(/[^\x21-\x7e]/g, '-').slice(0, 100)}`;
}

function secondFactorKey(userId: string): string {
  return `signin:2fa:${userId.replace(/[^\x21-\x7e]/g, '-').slice(0, 100)}`;
}

function attemptKey(kind: string, key: string): string {
  return `attempt:${kind}:${key.replace(/[^\x21-\x7e]/g, '-').slice(0, 120)}`;
}

/** One conditional update counts the attempt, so parallel attempts cannot pass `max`. */
async function count(key: string, windowMs: number, max: number): Promise<boolean> {
  const now = clock.now();
  const until = new Date(now + windowMs);
  const insert = currentDialect() === 'mysql'
    ? sql.fragment`INSERT IGNORE INTO auth_attempts (id, attempts, expires_at) VALUES (${key}, 0, ${until})`
    : sql.fragment`INSERT INTO auth_attempts (id, attempts, expires_at) VALUES (${key}, 0, ${until}) ON CONFLICT (id) DO NOTHING`;
  try {
    const results = await atomic([
      sql.fragment`DELETE FROM auth_attempts WHERE id = ${key} AND expires_at <= ${new Date(now)}`,
      insert,
      sql.fragment`UPDATE auth_attempts SET attempts = attempts + 1 WHERE id = ${key} AND attempts < ${max}`,
    ]);
    return results[2]!.meta.rowsAffected === 1;
  } catch (error) {
    if (isWriteConflict(error)) return false;
    throw error;
  }
}

async function bestEffort(write: () => Promise<unknown>): Promise<void> {
  try { await write(); }
  catch (error) {
    if (!isWriteConflict(error)) throw error;
    console.warn('[Cossack Auth] a sign-in attempt could not be given back: the key is busy');
  }
}

async function giveBack(key: string): Promise<void> {
  await bestEffort(async () => { await sql`UPDATE auth_attempts SET attempts = attempts - 1 WHERE id = ${key} AND attempts > 0`; });
}

export async function signInBegin(email: string, address: string): Promise<{ ok: true } | { ok: false; retryAfterMs: number }> {
  const [emailId, addressId] = [await emailKey(email), addressKey(address)];
  const byEmail = await count(emailId, SIGN_IN_LOCK.windowMs, SIGN_IN_LOCK.perEmail);
  const byAddress = byEmail && await count(addressId, SIGN_IN_LOCK.windowMs, SIGN_IN_LOCK.perAddress);
  if (byEmail && byAddress) return { ok: true };
  if (byEmail) await giveBack(emailId);
  const row = await AuthAttempt.findOne({ where: { id: byEmail ? addressId : emailId } });
  return { ok: false, retryAfterMs: Math.max(1, (row?.expiresAt.getTime() ?? 0) - clock.now()) };
}

export async function signInSucceeded(email: string, address: string): Promise<void> {
  const key = await emailKey(email);
  await bestEffort(() => AuthAttempt.delete({ id: key }));
  await giveBack(addressKey(address));
}

export function attempt(kind: string, key: string, max: number, windowMs: number): Promise<boolean> {
  return count(attemptKey(kind, key), windowMs, max);
}

export function release(kind: string, key: string): Promise<void> {
  return giveBack(attemptKey(kind, key));
}

function passkeyOf(row: Passkey): StoredPasskey {
  return {
    id: row.id, userId: row.userId, name: row.name, publicKey: row.publicKey, counter: row.signCount,
    transports: row.transports, deviceType: row.deviceType, backedUp: row.backedUp,
    createdAt: row.createdAt.getTime(), lastUsedAt: row.lastUsedAt?.getTime() ?? null,
  };
}

export async function passkeys(userId: string): Promise<StoredPasskey[]> {
  return (await Passkey.find({ where: { userId }, order: { createdAt: 'asc' }, take: 50 })).map(passkeyOf);
}

export async function passkey(id: string): Promise<StoredPasskey | null> {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/.test(id)) return null;
  const row = await Passkey.findOne({ where: { id } });
  return row ? passkeyOf(row) : null;
}

export async function status(userId: string): Promise<AccountSecurity> {
  const [row, keys] = await Promise.all([UserSecurity.findOne({ where: { userId } }), passkeys(userId)]);
  const confirmed = Boolean(row?.totpConfirmedAt);
  return {
    totp: confirmed,
    recoveryCodes: confirmed ? (row?.recovery ?? []).length : 0,
    passkeys: keys.map(({ userId: _user, publicKey: _key, counter: _counter, transports: _transports, ...info }) => info),
  };
}

export async function hasSecondFactor(userId: string): Promise<boolean> {
  const current = await status(userId);
  return current.totp || current.passkeys.length > 0;
}

export async function requiresCode(userId: string): Promise<boolean> {
  return Boolean((await UserSecurity.findOne({ where: { userId } }))?.totpConfirmedAt);
}

export async function startTotp(userId: string): Promise<string> {
  const secret = generateTotpSecret();
  const now = new Date(clock.now());
  const insert = currentDialect() === 'mysql'
    ? sql.fragment`INSERT IGNORE INTO user_security (user_id, totp_secret, updated_at) VALUES (${userId}, ${secret}, ${now})`
    : sql.fragment`INSERT INTO user_security (user_id, totp_secret, updated_at) VALUES (${userId}, ${secret}, ${now}) ON CONFLICT (user_id) DO NOTHING`;
  const results = await atomic([
    insert,
    sql.fragment`UPDATE user_security SET totp_secret = ${secret}, totp_last_step = NULL, updated_at = ${now}
      WHERE user_id = ${userId} AND totp_confirmed_at IS NULL`,
  ]);
  if (results[1]!.meta.rowsAffected !== 1) {
    throw new ClientVisibleError('An authenticator app is already on. Turn it off with one of its codes before setting up another.');
  }
  return secret;
}

export async function pendingSecret(userId: string): Promise<string | null> {
  const row = await UserSecurity.findOne({ where: { userId } });
  return row?.totpSecret && !row.totpConfirmedAt ? row.totpSecret : null;
}

export async function confirmTotp(userId: string, code: string): Promise<string[]> {
  const secret = await pendingSecret(userId);
  if (!secret) throw new ClientVisibleError('Start the authenticator setup again.');
  const step = await verifyTotp(secret, code, { now: clock.now() });
  if (step === null) throw new ClientVisibleError('That code is not right. Check the time on your device and try again.');
  const codes = generateRecoveryCodes();
  const now = new Date(clock.now());
  await UserSecurity.update({ userId, totpSecret: secret },
    { totpConfirmedAt: now, totpLastStep: step, recovery: await Promise.all(codes.map(hashRecoveryCode)), updatedAt: now });
  return codes;
}

export async function regenerateRecoveryCodes(userId: string): Promise<string[]> {
  if (!(await requiresCode(userId))) throw new ClientVisibleError('Set up an authenticator app first.');
  const codes = generateRecoveryCodes();
  await UserSecurity.update({ userId }, { recovery: await Promise.all(codes.map(hashRecoveryCode)), updatedAt: new Date(clock.now()) });
  return codes;
}

export async function disableTotp(userId: string): Promise<void> {
  await UserSecurity.delete({ userId });
}

export async function verifyCode(userId: string, code: string): Promise<'totp' | 'recovery' | null> {
  const row = await UserSecurity.findOne({ where: { userId } });
  if (!row?.totpSecret || !row.totpConfirmedAt) return null;
  const step = await verifyTotp(row.totpSecret, code, { now: clock.now(), afterStep: row.totpLastStep });
  if (step !== null) {
    const update = await sql`UPDATE user_security SET totp_last_step = ${step}
      WHERE user_id = ${userId} AND (totp_last_step IS NULL OR totp_last_step < ${step})`;
    return update.meta.rowsAffected === 1 ? 'totp' : null;
  }
  const hashes = row.recovery ?? [];
  const hash = await hashRecoveryCode(code);
  if (!hashes.includes(hash)) return null;
  const update = await sql`UPDATE user_security SET recovery = ${sql.json(hashes.filter(entry => entry !== hash))}, updated_at = ${new Date(clock.now())}
    WHERE user_id = ${userId} AND recovery = ${sql.json(hashes)}`;
  return update.meta.rowsAffected === 1 ? 'recovery' : null;
}

export async function addPasskey(
  userId: string,
  credential: { id: string; publicKey: string; counter: number; transports?: readonly string[]; deviceType?: string; backedUp?: boolean },
  name: string,
): Promise<void> {
  if ((await Passkey.count({ userId })) >= 20) throw new ClientVisibleError('A user can have at most 20 passkeys.');
  if (await Passkey.exists({ id: credential.id })) throw new ClientVisibleError('This passkey is already registered.');
  await Passkey.insert({
    id: credential.id, userId, name: name.trim().slice(0, 80) || 'Passkey', publicKey: credential.publicKey, signCount: credential.counter,
    transports: credential.transports ? [...credential.transports] : null, deviceType: credential.deviceType ?? null,
    backedUp: credential.backedUp === true, createdAt: new Date(clock.now()), lastUsedAt: null,
  });
}

export async function renamePasskey(userId: string, id: string, name: string): Promise<void> {
  await Passkey.update({ id, userId }, { name: name.trim().slice(0, 80) || 'Passkey' });
}

export async function removePasskey(userId: string, id: string): Promise<void> {
  // Without an ID, the delete matches every passkey of the user.
  if (typeof id !== 'string' || !id) return;
  await Passkey.delete({ id, userId });
}

export async function usePasskey(id: string, counter: number): Promise<void> {
  await Passkey.update({ id }, { signCount: counter, lastUsedAt: new Date(clock.now()) });
}

export async function reset(userId: string): Promise<void> {
  await UserSecurity.delete({ userId });
  await Passkey.delete({ userId });
}

export async function createChallenge(kind: ChallengeKind, userId: string | null, challenge: string, ttlMs = 5 * 60_000): Promise<string> {
  const id = randomToken(24);
  await AuthChallenge.insert({ id, kind, userId, challenge, attempts: 0, expiresAt: new Date(clock.now() + ttlMs) });
  return id;
}

export async function challenge(id: string, kind: ChallengeKind): Promise<{ userId: string | null; challenge: string; attempts: number } | null> {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(id)) return null;
  const row = await AuthChallenge.findOne({ where: { id, kind, expiresAt: MoreThan(new Date(clock.now())) } });
  return row ? { userId: row.userId, challenge: row.challenge, attempts: row.attempts } : null;
}

export async function takeChallenge(id: string, kind: ChallengeKind): Promise<boolean> {
  return (await AuthChallenge.delete({ id, kind, expiresAt: MoreThan(new Date(clock.now())) })).meta.rowsAffected === 1;
}

export async function secondFactorAttempt(id: string, userId: string): Promise<{ left: number } | 'expired' | 'locked'> {
  const counted = await sql`UPDATE auth_challenges SET attempts = attempts + 1
    WHERE id = ${id} AND kind = ${'signin'} AND user_id = ${userId} AND attempts < ${SIGN_IN_ATTEMPTS} AND expires_at > ${new Date(clock.now())}`;
  if (counted.meta.rowsAffected !== 1) return 'expired';
  if (!(await count(secondFactorKey(userId), SECOND_FACTOR_LOCK.windowMs, SECOND_FACTOR_LOCK.perAccount))) {
    await AuthChallenge.delete({ id });
    return 'locked';
  }
  const live = await AuthChallenge.findOne({ where: { id } });
  return { left: live ? SIGN_IN_ATTEMPTS - live.attempts : 0 };
}

export function codeAttempt(userId: string): Promise<boolean> {
  return count(secondFactorKey(userId), SECOND_FACTOR_LOCK.windowMs, SECOND_FACTOR_LOCK.perAccount);
}

export async function failChallenge(id: string): Promise<void> {
  await sql`DELETE FROM auth_challenges WHERE id = ${id} AND attempts >= ${SIGN_IN_ATTEMPTS}`;
}

export async function secondFactorSucceeded(userId: string): Promise<void> {
  await AuthAttempt.delete({ id: secondFactorKey(userId) });
}

export async function purgeExpired(): Promise<void> {
  await AuthChallenge.delete({ expiresAt: LessThanOrEqual(new Date(clock.now())) });
}

export async function purgeAttempts(): Promise<void> {
  await AuthAttempt.delete({ expiresAt: LessThanOrEqual(new Date(clock.now())) });
}

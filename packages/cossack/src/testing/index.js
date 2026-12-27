import { afterAll } from 'vitest';
import { createTestApp } from '@cossackframework/core/testing';
import { cloudflareBindings } from './bindings.js';

const one = modules => Object.values(modules)[0]?.();
const entry = () => one(import.meta.glob('/src/index.ts'));
const factory = () => one(import.meta.glob('/src/orm/factory.ts'));
const migrations = () => one(import.meta.glob('/src/migrations/index.ts'));

async function migrate(env) {
  const [orm, list] = await Promise.all([factory(), migrations()]);
  if (!orm || !list?.migrations) return;
  const { applyPendingMigrations } = await import('@cossackframework/database');
  await applyPendingMigrations(await (orm.getORM ? orm.getORM() : orm.createRequestORM(env)), list.migrations);
}

export async function testApp({ env: own, migrate: migrations = true, ...options } = {}) {
  const bindings = await cloudflareBindings(process.cwd());
  if (bindings) afterAll(() => bindings.dispose());
  const env = bindings ? { ...bindings.env, ...own } : own;
  const worker = await entry();
  if (!worker) throw new Error('[cossack] testApp() needs src/index.ts.');
  if (migrations) await migrate(env);
  return Object.assign(createTestApp(worker.app ?? worker.default, { ...options, env: bindings ? env : { ...await worker.createEnv?.(process.env), ...own } }), { env });
}

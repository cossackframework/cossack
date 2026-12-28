import type { Context } from 'hono';
import { missingTableHint } from '@cossackframework/core/internal';
import { describeFailure, type FailureError } from '@cossackframework/core/server-diagnostics';
import { routePath } from './hono-route.js';

export const REQUEST_STARTED_AT_KEY = 'cossack.requestStartedAt';

export interface ServerFailureContext {
  requestId: string;
  route: string;
  action: string;
  runtime: string;
  startedAt: number;
  c?: Context;
}
export interface ServerFailure {
  event: 'cossack.api.failure' | 'cossack.ssr.failure' | 'cossack.request.failure' | 'cossack.rpc.failure';
  requestId: string;
  route: string;
  action: string;
  runtime: string;
  durationMs: number;
  stage: string;
  code: string;
  error?: FailureError;
  causes?: FailureError[];
}
export type ServerFailureHandler = (failure: ServerFailure, error: unknown, c?: Context) => unknown;
let failureHandler: ServerFailureHandler | undefined;
export function setServerFailureHandler(handler: ServerFailureHandler | undefined): void {
  failureHandler = typeof handler === 'function' ? handler : undefined;
}
export function reportServerFailure(failure: ServerFailure, error: unknown, c?: Context): void {
  logDevelopmentCause(error);
  if (!failureHandler || error === undefined) return;
  try {
    const result = failureHandler(failure, error, c);
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      const settled = Promise.resolve(result).catch(() => {});
      try { c?.executionCtx.waitUntil(settled); } catch { }
    }
  } catch { }
}
export type ServerFailureKind = 'api' | 'ssr' | 'request';
export type ServerFailureStage = 'input' | 'authorize' | 'handler' | 'output' | 'render' | 'component-cleanup' | 'service-cleanup' | 'middleware';
export type ServerFailureCode = 'COSSACK_API_INTERNAL' | 'COSSACK_SSR_INTERNAL' | 'COSSACK_SSR_CLEANUP_FAILED' | 'COSSACK_REQUEST_INTERNAL' | 'COSSACK_TOOL_FAILED';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function label(value: unknown, max: number): string {
  if (typeof value !== 'string') return 'unknown';
  return value.replace(/[^a-zA-Z0-9_.$/\[\]:*-]/g, '_').slice(0, max) || 'unknown';
}
/** Before the response exists, reading `c.res` makes an empty one, and Hono then builds the real response twice. */
export function preparedHeader(c: Context, name: string): string | null {
  return (c.finalized ? c.res : c.body(null)).headers.get(name);
}
/** Hono adds the headers of `c.header()` to a raw Response only if `c.res` exists before it. */
export function keepPreparedHeaders(c: Context): void {
  void c.res;
}
export function createServerFailureContext(c: Context, options: { route?: string; action?: string; runtime?: string } = {}): ServerFailureContext {
  const existing = preparedHeader(c, 'X-Cossack-Request-Id');
  const requestId = existing && uuid.test(existing) ? existing : crypto.randomUUID();
  c.header('X-Cossack-Request-Id', requestId);
  c.set('cossack.requestId', requestId);
  const runtime = options.runtime ?? c.get('cossack.configContext')?.runtime ?? 'unknown';
  const startedAt = c.get(REQUEST_STARTED_AT_KEY);
  return { requestId, route: label(options.route ?? routePath(c), 160),
    action: label(options.action ?? 'unknown', 80), runtime: label(runtime, 40),
    startedAt: typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : performance.now(), c };
}
export function logServerFailure(context: ServerFailureContext, kind: ServerFailureKind, stage: ServerFailureStage, code: ServerFailureCode, error?: unknown): void {
  const elapsed = performance.now() - context.startedAt;
  const failure: ServerFailure = { event: `cossack.${kind}.failure`, requestId: uuid.test(context.requestId) ? context.requestId : 'unavailable',
    route: label(context.route, 160), action: label(context.action, 80), runtime: label(context.runtime, 40),
    durationMs: Number.isFinite(elapsed) ? Math.max(0, Math.round(elapsed)) : 0, stage, code, ...describeFailure(error) };
  console.error(failure);
  reportServerFailure(failure, error, context.c);
}

export function logDevelopmentCause(error: unknown): void {
  if (error === undefined || !import.meta.env?.DEV) return;
  const hint = missingTableHint(error);
  console.error('[cossack] caused by:', hint ?? error);
}

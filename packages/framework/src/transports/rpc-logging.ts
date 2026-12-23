export interface RpcFailureContext {
  requestId: string;
  route: string;
  action: string;
  runtime: string;
  startedAt: number;
}

export type RpcFailureStage =
  | 'action'
  | 'request'
  | 'stream'
  | 'response-stream'
  | 'cleanup'
  | 'response'
  | 'response-cleanup'
  | 'coordinator-action'
  | 'coordinator-cancellation'
  | 'coordinator-stream';

export type RpcFailureCode = 'COSSACK_RPC_INTERNAL_ERROR' | 'COSSACK_RPC_CLEANUP_FAILED' | 'COSSACK_RPC_RESPONSE_TOO_LARGE'
  | 'COSSACK_RPC_REQUEST_TOO_LARGE' | 'COSSACK_RPC_UPLOAD_TOO_LARGE';

const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function boundedLabel(value: string, maxLength: number): string {
  return value.replace(/[^a-zA-Z0-9_.$/\[\]-]/g, '_').slice(0, maxLength) || 'unknown';
}

/** What a `cossack.rpc.failure` line says. */
export interface RpcFailure {
  event: 'cossack.rpc.failure';
  requestId: string;
  route: string;
  action: string;
  runtime: string;
  durationMs: number;
  stage: RpcFailureStage;
  code: RpcFailureCode;
  bytes?: number;
  limitBytes?: number;
}

/**
 * Emit searchable RPC failure metadata without retaining application error data. Returns
 * the line, for the application's failure handler.
 */
export function logRpcFailure(
  context: RpcFailureContext | undefined,
  stage: RpcFailureStage,
  code: RpcFailureCode = 'COSSACK_RPC_INTERNAL_ERROR',
  /** Sizes of a request or response over its limit; a request's `bytes` is known when it declared its length. */
  size?: { bytes?: number; limitBytes: number },
): RpcFailure {
  const elapsed = context ? performance.now() - context.startedAt : 0;
  const failure: RpcFailure = {
    event: 'cossack.rpc.failure',
    requestId: context && requestIdPattern.test(context.requestId) ? context.requestId : 'unavailable',
    route: boundedLabel(context?.route ?? 'unknown', 160),
    action: boundedLabel(context?.action ?? 'unknown', 80),
    runtime: boundedLabel(context?.runtime ?? 'unknown', 40),
    durationMs: Number.isFinite(elapsed) ? Math.max(0, Math.round(elapsed)) : 0,
    stage,
    code,
    ...(size?.bytes !== undefined ? { bytes: Math.max(0, Math.round(size.bytes)) } : {}),
    ...(size ? { limitBytes: Math.max(0, Math.round(size.limitBytes)) } : {}),
  };
  console.error(failure);
  return failure;
}

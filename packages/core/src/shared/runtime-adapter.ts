import type { Context } from 'hono';
import type { Cossack } from './cossack';
import type { PageOptions } from './decorators';

export interface RuntimeWebSocketUpgrade {
  target: string;
  componentId: string;
  pathname: string;
  user?: unknown;
  context?: Context;
  authorize?: (operation: (context: Context) => Promise<void>) => Promise<boolean>;
  rejectAuthorization?: boolean;
  env: Record<string, unknown>;
  createComponent(): Promise<Cossack>;
}

export interface CossackRuntimeAdapter {
  readonly name: string;
  readonly supportedTransports?: readonly PageOptions['transport'][];
  getClientMetadata?(): Record<string, unknown> | Promise<Record<string, unknown>>;
  handleWebSocketUpgrade?(
    context: Context,
    upgrade: RuntimeWebSocketUpgrade,
  ): Response | Promise<Response>;
}

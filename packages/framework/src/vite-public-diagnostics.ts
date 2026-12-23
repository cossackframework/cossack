import type { ViteDevServer } from 'vite';

export function installPublicReloadPrivacy(server: Pick<ViteDevServer, 'ws'>): () => void {
  const original = server.ws.send;
  const send = ((...args: unknown[]) => {
    const payload = args[0];
    if (payload && typeof payload === 'object' && 'type' in payload
      && payload.type === 'full-reload' && 'triggeredBy' in payload) {
      const publicPayload: Record<string, unknown> = { ...payload };
      delete publicPayload.triggeredBy;
      args[0] = publicPayload;
    }
    return Reflect.apply(original, server.ws, args);
  }) as typeof original;
  server.ws.send = send;
  return () => { if (server.ws.send === send) server.ws.send = original; };
}

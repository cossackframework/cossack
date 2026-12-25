/** The framework reads these names from `env`. Without a binding, they are the classes that the Worker exports. */
export const OWN_DURABLE_OBJECTS = { COSSACK_SSE: 'SseDurableObject', COSSACK_OBJECT: 'AppDurableObject' } as const;

export function bindOwnDurableObjects(env: Record<string, unknown> | undefined, exports: Record<string, unknown> | undefined): void {
  if (!env || !exports) return;
  for (const [binding, className] of Object.entries(OWN_DURABLE_OBJECTS)) env[binding] ??= exports[className];
}

export function getModuleDefault(module: unknown): unknown {
  return module !== null && typeof module === 'object'
    ? (module as { default?: unknown }).default
    : undefined;
}

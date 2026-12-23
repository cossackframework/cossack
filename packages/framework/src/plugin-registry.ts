import registry from 'virtual:cossack-plugins';
import type { PluginIsolation } from './plugin-isolation.js';

export type { PluginIsolation };

export interface PluginManifestData {
  readonly name: string;
  readonly version: string;
  readonly [field: string]: unknown;
}

export interface PluginRegistration {
  readonly name: string;
  readonly version: string;
  readonly manifest?: PluginManifestData;
  readonly module?: Record<string, unknown> | null;
  readonly isolation?: PluginIsolation;
  readonly ui: Record<string, unknown> | null;
  readonly templates: Readonly<Record<string, Record<string, unknown>>>;
  readonly assets: Readonly<Record<string, string>>;
}

// Export the binding itself. An import cycle can run this file before the registry is ready.
export { registry as plugins };

export function getPlugin(name: string): PluginRegistration | undefined {
  return registry.find(plugin => plugin.name === name);
}

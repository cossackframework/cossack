import type { Plugin, UserConfig } from 'vite';
import type { IconStyleName } from './icons';

export function xmlSafe(markup: string): string;

export function iconSprite(style: IconStyleName, group: string): Promise<string | undefined>;

export function cossackCmsIcons(): Plugin;

export function cossackVite(context: { root: string; runtime: string; mode: string; command: 'build' | 'serve' }): Promise<{
    setup: Plugin[];
    plugins: Plugin[];
    pluginPolicy: boolean;
    pages: Record<string, unknown>;
    cloudflare: Record<string, unknown>;
    config: UserConfig | undefined;
}>;

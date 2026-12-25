import { findCloudflareConfig, readCloudflareDeclarationConfig } from './config-preflight.js';
import { createRequire } from 'node:module';
import * as path from 'node:path';

/** Vitest replaces `node:fs` with a stub here, and createRequire gets the real module. */
const require = createRequire(import.meta.url);
const fs: typeof import('node:fs') = require('node:fs');

export const DEFAULT_SITE_URL = 'https://example.com';

export interface GetSiteUrlOptions {
  projectRoot?: string;
  mode?: string;
}

export async function getSiteUrl({ projectRoot: root = process.cwd(), mode = 'production' }: GetSiteUrlOptions = {}): Promise<string> {
  if (process.env.APP_URL) return process.env.APP_URL;
  const config = await findCloudflareConfig(root);
  const configured = config && (await readCloudflareDeclarationConfig(root, config, mode)).vars?.APP_URL;
  return configured || readDotEnv(root, mode).APP_URL || DEFAULT_SITE_URL;
}

function parseDotEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();

    if (
      (value.startsWith('"') && !value.endsWith('"')) ||
      (value.startsWith("'") && !value.endsWith("'"))
    ) {
    } else if (value.startsWith('"') || value.startsWith("'")) {
      value = value.slice(1, -1);
    } else {
      const hash = value.indexOf(' #');
      if (hash !== -1) {
        value = value.slice(0, hash).trim();
      }
    }

    if (key) {
      result[key] = value;
    }
  }

  return result;
}

function readDotEnv(root: string, mode: string): Record<string, string> {
  const files = ['.env', `.env.${mode}`, '.env.local', `.env.${mode}.local`];
  const values: Record<string, string> = {};
  for (const file of files) {
    try {
      Object.assign(values, parseDotEnvFile(fs.readFileSync(path.join(root, file), 'utf-8')));
    } catch {
    }
  }
  return values;
}

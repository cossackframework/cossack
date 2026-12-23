import { cloudflareConfigCandidates } from './cloudflare-config-path.js';
import { createRequire } from 'node:module';
import * as path from 'node:path';

/** Vitest replaces `node:fs` with a stub here, and createRequire gets the real module. */
const require = createRequire(import.meta.url);
const fs: typeof import('node:fs') = require('node:fs');

export const DEFAULT_SITE_URL = 'https://example.com';

export interface GetSiteUrlOptions {
  projectRoot?: string;
  environment?: string;
  configPath?: string;
}

export function getSiteUrl(options?: GetSiteUrlOptions): string {
  const root = options?.projectRoot ?? process.cwd();
  const environment = options?.environment ?? process.env.CLOUDFLARE_ENV;

  if (process.env.APP_URL) {
    return process.env.APP_URL;
  }

  const source = cloudflareConfigCandidates(root, options?.configPath).find(file => fs.existsSync(file));
  const fromWrangler = source ? (source.endsWith('.toml') ? readWranglerToml(source, environment) : readWranglerJsonc(source, environment)) : undefined;
  if (fromWrangler) return fromWrangler;

  const dotEnv = readDotEnv(root, environment);
  if (dotEnv.APP_URL) {
    return dotEnv.APP_URL;
  }

  return DEFAULT_SITE_URL;
}

function stripJsonComments(str: string): string {
  let result = '';
  let i = 0;
  let inString = false;

  while (i < str.length) {
    const ch = str[i];
    const next = str[i + 1];

    if (inString) {
      if (ch === '\\') {
        result += ch + (next ?? '');
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      result += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      i += 1;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (
        j < str.length &&
        (str[j] === ' ' || str[j] === '\t' || str[j] === '\n' || str[j] === '\r')
      ) {
        j += 1;
      }
      if (j < str.length && (str[j] === '}' || str[j] === ']')) {
        i += 1;
        continue;
      }
    }

    if (ch === '/' && next === '/') {
      while (i < str.length && str[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < str.length && !(str[i] === '*' && str[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    result += ch;
    i += 1;
  }

  return result;
}

function readWranglerJsonc(filePath: string, environment?: string): string | undefined {
  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonComments(content));
  } catch {
    return undefined;
  }

  if (parsed && typeof parsed === 'object') {
    const config = parsed as { vars?: unknown; env?: Record<string, { vars?: unknown }> };
    const vars = environment ? config.env?.[environment]?.vars : config.vars;
    if (vars && typeof vars === 'object') {
      const value = (vars as Record<string, unknown>).APP_URL;
      if (typeof value === 'string' && value.length > 0) {
        return value;
      }
    }
  }
  return undefined;
}

function readWranglerToml(filePath: string, environment?: string): string | undefined {
  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return undefined;
  }

  const value = parseTomlVars(content, environment);
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return undefined;
}

function parseTomlVars(content: string, environment?: string): string | undefined {
  const lines = content.split(/\r?\n/);
  let inVarsTable = false;

  for (const rawLine of lines) {
    const line = stripTomlComment(rawLine).trim();
    if (line === '') continue;

    if (line.startsWith('[') && line.endsWith(']')) {
      const header = line.slice(1, -1).trim();
      inVarsTable = environment
        ? [`env.${environment}.vars`, `env.${JSON.stringify(environment)}.vars`,
          `env.'${environment}'.vars`].includes(header)
        : header === 'vars';
      continue;
    }

    if (!inVarsTable) continue;

    const eq = line.indexOf('=');
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    if (key !== 'APP_URL') continue;

    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    return value;
  }

  return undefined;
}

function stripTomlComment(line: string): string {
  let inDouble = false;
  let inSingle = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '#' && !inDouble && !inSingle) {
      return line.slice(0, i);
    }
  }
  return line;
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

function readDotEnv(root: string, environment?: string): Record<string, string> {
  const files = environment
    ? ['.env', `.env.${environment}`, '.env.local', `.env.${environment}.local`]
    : ['.env', '.env.local'];
  const values: Record<string, string> = {};
  for (const file of files) {
    try {
      Object.assign(values, parseDotEnvFile(fs.readFileSync(path.join(root, file), 'utf-8')));
    } catch {
    }
  }
  return values;
}

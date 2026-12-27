import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { STATIC_ASSET_DIRECTORY, clientOutputDirectory } from '@cossackframework/framework/deployment-artifact';

export const CLIENT_FILES_LIST = `${STATIC_ASSET_DIRECTORY}/cossack-files.json`;
const KEEP_MS = 24 * 60 * 60 * 1000;
/** The limit of Workers Free for one version. */
const MAX_FILES = 20_000;
const REQUEST_MS = 15_000;
const TOTAL_MS = 60_000;
const PARALLEL = 16;
const RETRY_DELAYS_MS = [250, 1000];

const sha256 = body => createHash('sha256').update(body).digest('hex');
const isName = name => name.startsWith(`${STATIC_ASSET_DIRECTORY}/`) && name !== CLIENT_FILES_LIST && !/[\\\0-\x1f]/.test(name) &&
  name.split('/').every(part => part && !part.startsWith('.'));

async function listFiles(directory) {
  const entries = await fs.readdir(directory, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter(entry => entry.isFile())
    .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
}

function siteOrigin(config) {
  try {
    const url = new URL(config.vars?.APP_URL);
    return url.protocol === 'https:' ? url.origin : undefined;
  } catch { return undefined; }
}

/** Without redirects, a sign-in page or another site cannot answer for the file. */
async function downloadOnce(origin, name, signal) {
  const address = `${origin}/${name.split('/').map(encodeURIComponent).join('/')}`;
  // Caches can keep the list, and also a 404, for a year.
  const response = await fetch(`${address}?deploy=${Date.now()}`, {
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]) });
  if (response.status === 404) return undefined;
  if (!response.ok) {
    const error = new Error(`${address} answered ${response.status}`);
    error.final = response.status < 500 && response.status !== 429;
    throw error;
  }
  return Buffer.from(await response.arrayBuffer());
}

async function download(origin, name, signal) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await downloadOnce(origin, name, signal);
    } catch (error) {
      if (error.final || signal.aborted || attempt === RETRY_DELAYS_MS.length) throw error;
      await delay(RETRY_DELAYS_MS[attempt]);
    }
  }
}

async function readLiveList(origin, worker, signal) {
  const body = await download(origin, CLIENT_FILES_LIST, signal);
  if (!body) return [];
  const list = JSON.parse(body.toString('utf8'));
  if (list?.worker !== worker) throw new Error(`${origin} is not the Worker ${worker}`);
  return Object.entries(list.files ?? {}).filter(([name, file]) => isName(name) && typeof file?.sha256 === 'string');
}

/**
 * Adds the client files that this build replaces to its output, because Cloudflare can send a page of the
 * previous build during a deployment. A failed download is only a warning.
 */
export async function keepPreviousClientFiles(root, config, { keep = true, now = Date.now() } = {}) {
  const result = { kept: 0, diagnostics: [] };
  if (!config.assets) return result;
  const directory = clientOutputDirectory(root, 'cloudflare');
  const warn = reason => result.diagnostics.push({ code: 'COSSACK_DEPLOY_PREVIOUS_FILES', severity: 'warning',
    message: `${reason} During this deployment, a page of the previous build can miss its scripts.` });

  const built = await listFiles(directory);
  const files = {};
  for (const name of built.filter(isName)) files[name] = { sha256: sha256(await fs.readFile(path.join(directory, name))) };

  const origin = siteOrigin(config);
  if (keep && !origin) warn('Set APP_URL to the https address of the application, so that the files of the previous build can stay available.');
  if (keep && origin) {
    const signal = AbortSignal.timeout(TOTAL_MS);
    try {
      const replaced = (await readLiveList(origin, config.name, signal))
        .filter(([name]) => !files[name] && !name.endsWith('.map'))
        .map(([name, file]) => ({ name, sha256: file.sha256, replacedAt: Number(file.replacedAt) || now }))
        .filter(file => now - file.replacedAt < KEEP_MS)
        .sort((a, b) => b.replacedAt - a.replacedAt)
        .slice(0, Math.max(0, MAX_FILES - built.length - 1));
      let failed = 0;
      const queue = replaced.values();
      await Promise.all(Array.from({ length: PARALLEL }, async () => {
        for (const { name, ...file } of queue) {
          try {
            const body = await download(origin, name, signal);
            if (!body || sha256(body) !== file.sha256) throw new Error('The file is not the one in the list.');
            const target = path.join(directory, name);
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, body);
            files[name] = file;
            result.kept++;
          } catch { failed++; }
        }
      }));
      if (failed) warn(`${failed} of ${replaced.length} files of earlier builds could not be read from ${origin}.`);
    } catch (error) {
      warn(`The files of the previous build could not be read from ${origin} (${error.cause?.code ?? error.message}).`);
    }
  }

  const list = path.join(directory, CLIENT_FILES_LIST);
  await fs.mkdir(path.dirname(list), { recursive: true });
  await fs.writeFile(list, JSON.stringify({ worker: config.name, files }));
  return result;
}

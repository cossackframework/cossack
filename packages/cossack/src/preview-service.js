import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { inspectDeployment } from './deployment.js';
import { runProjectToolCaptured } from './project-tools.js';

// The first field identifies the resource for a preview. cf does not create one, so the name of a database is not enough.
const RESOURCES = { d1_databases: ['database_id', 'database_name'], kv_namespaces: ['id'], r2_buckets: ['bucket_name'],
  hyperdrive: ['id'], vectorize: ['index_name'], services: ['service'], workflows: ['name'], queues: ['queue'] };

const fail = (code, message) => { throw Object.assign(new Error(message), { code: `COSSACK_PREVIEW_${code}` }); };

function resources(config) {
  return Object.entries(RESOURCES).flatMap(([type, fields]) =>
    ((type === 'queues' ? config.queues?.producers : config[type]) ?? []).map(binding => ({
      type, name: binding.binding, found: Boolean(binding[fields[0]]), references: fields.map(field => binding[field]).filter(Boolean) })));
}

/** The bindings that would let a preview read or change production data. */
export function sharedResources(preview, production) {
  const live = resources(production);
  const shared = resources(preview).filter(({ type, found, references }) => !found ||
    live.some(item => item.type === type && item.references.some(reference => references.includes(reference))));
  // An env binding reaches the objects of the deployed Worker, also when it names the Worker itself.
  const objects = (preview.durable_objects?.bindings ?? []).filter(({ class_name, script_name = production.name }) =>
    (production.durable_objects?.bindings ?? []).some(item => item.class_name === class_name && (item.script_name ?? production.name) === script_name));
  return [...shared, ...objects.map(({ name }) => ({ type: 'durable_objects', name }))];
}

function stateFile(root, selected = '.cossack/preview.json') {
  const file = path.resolve(root, selected);
  if (!file.startsWith(path.join(root, '.cossack') + path.sep) || !file.endsWith('.json')) {
    fail('STATE_PATH_INVALID', 'Keep the preview state in a .json file under .cossack.');
  }
  return file;
}

async function readState(file) {
  let state;
  try { state = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    fail('STATE_INVALID', `${file} is not valid JSON.`);
  }
  if (state?.schemaVersion !== 2 || ![state.accountId, state.worker, state.name].every(value => typeof value === 'string' && value)) {
    fail('STATE_INVALID', `${file} does not describe a preview.`);
  }
  return state;
}

async function writeState(file, state) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
}

async function cf(root, accountId, args, run) {
  const result = await run(root, 'cf', args, { env: { CLOUDFLARE_ACCOUNT_ID: accountId } });
  if (result.code) fail('CLOUDFLARE_FAILED', `cf ${args.slice(0, 2).join(' ')} failed: ${result.stderr.trim().slice(-2000)}`);
  return result.stdout;
}

async function checkSecrets(root, file, required) {
  if (!file && !required.length) return [];
  if (!file) fail('SECRETS_REQUIRED', `Pass --secrets-file with a JSON object that has: ${required.join(', ')}.`);
  const filename = path.resolve(root, file);
  let values;
  try { values = JSON.parse(await fs.readFile(filename, 'utf8')); } catch { fail('SECRETS_INVALID', 'The secrets file is not readable JSON.'); }
  const names = Object.keys(values ?? {});
  if (names.length !== required.length || !required.every(name => typeof values[name] === 'string' && values[name])) {
    fail('SECRETS_INVALID', `The secrets file must have exactly these names, with text values: ${required.join(', ') || '(none)'}.`);
  }
  return ['--secrets-file', filename];
}

export async function createPreview(root, { accountId, name, state: selected, smokePath = '/', dryRun = false, secretsFile, mode, run = runProjectToolCaptured, request = fetch }) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name ?? '')) fail('NAME_INVALID', 'Pass --name with at most 40 lowercase letters, digits and hyphens.');
  if (!/^\/(?![/\\])/.test(smokePath)) fail('SMOKE_PATH_INVALID', '--smoke must be a path of the application, such as /.');
  const file = stateFile(root, selected);
  const { config, summary, diagnostics } = await inspectDeployment(root, mode, { isPreview: true });
  const production = (await inspectDeployment(root, mode)).config;
  const invalid = diagnostics.find(item => item.severity === 'error');
  if (invalid) fail('CONFIG_INVALID', `${invalid.code}: ${invalid.message}`);
  const shared = sharedResources(config, production);
  if (shared.length) fail('SHARED_RESOURCE', `With isPreview, cloudflare.config.ts must not bind production resources. Give the ID or name of another resource, and leave out Durable Object bindings: ${shared.map(item => item.name).join(', ')}.`);
  const secrets = await checkSecrets(root, secretsFile, summary.requiredSecrets);
  if ((await readState(file))?.status) fail('STATE_EXISTS', 'The state file already describes a preview. Run cossack preview cleanup first, or pass another --state.');

  // The random part makes sure that cleanup cannot delete a preview that someone else named the same.
  const state = { schemaVersion: 2, status: 'creating', accountId, worker: config.name, name: `${name}-${randomBytes(4).toString('hex')}` };
  if (dryRun) return { ...state, status: 'planned' };
  await writeState(file, state);
  const output = JSON.parse(await cf(root, accountId, ['previews', 'deploy', '--preview-name', state.name, ...(mode ? ['--mode', mode] : []), ...secrets], run));
  Object.assign(state, { status: 'deployed', previewId: output.preview_id, url: output.preview_urls?.[0] });
  await writeState(file, state);
  if (!state.url) fail('URL_MISSING', 'Cloudflare returned no preview URL. Set previewUrls or workersDev in cloudflare.config.ts.');

  let status;
  for (let attempt = 0; attempt < 10; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 3000));
    try { status = (await request(new URL(smokePath, state.url), { redirect: 'manual', signal: AbortSignal.timeout(15_000) })).status; } catch { status = undefined; }
    if (status >= 200 && status < 400) break;
  }
  if (!(status >= 200 && status < 400)) fail('SMOKE_FAILED', `${smokePath} answered ${status ?? 'nothing'}. The preview still exists: run cossack preview cleanup to delete it.`);
  state.status = 'ready';
  await writeState(file, state);
  return state;
}

export async function cleanupPreview(root, { accountId, state: selected, run = runProjectToolCaptured }) {
  const file = stateFile(root, selected);
  const state = await readState(file);
  if (!state) fail('STATE_MISSING', 'No preview state file was found.');
  if (accountId && accountId.toLowerCase() !== state.accountId.toLowerCase()) fail('ACCOUNT_MISMATCH', 'The state file belongs to another account.');
  try { await cf(root, state.accountId, ['previews', 'delete', state.name, '--worker', state.worker, '--force'], run); }
  catch (error) {
    // The deployment can stop before Cloudflare creates the preview.
    if (state.status !== 'creating' || !/\b404\b|not found|does not exist/i.test(error.message)) throw error;
  }
  await fs.rm(file);
  return { ...state, status: 'deleted' };
}

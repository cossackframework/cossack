import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { exists, readJsonIfExists } from './fs-utils.js';

const SUPPORTED_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const EXEC_PATH_ORDER = ['pnpm', 'yarn', 'bun', 'npm'];

export function normalizePackageManager(value) {
  const manager = String(value ?? '').trim().toLowerCase().split(/[/@]/)[0];
  return SUPPORTED_MANAGERS.has(manager) ? manager : undefined;
}

export function detectInvokedPackageManager({
  env = process.env,
  versions = process.versions,
  execPath = process.execPath,
} = {}) {
  const userAgent = String(env.npm_config_user_agent ?? '').trim().split(/\s+/)[0];
  const fromUserAgent = normalizePackageManager(userAgent);
  if (fromUserAgent) return fromUserAgent;

  const execAgent = String(env.npm_execpath ?? '').toLowerCase();
  for (const manager of EXEC_PATH_ORDER) {
    if (execAgent.includes(manager)) return manager;
  }

  if (versions?.bun || env.BUN_INSTALL) return 'bun';
  return 'npm';
}

export function packageManagerCommands(manager) {
  switch (normalizePackageManager(manager)) {
    case 'pnpm':
      return {
        install: 'pnpm install',
        dev: 'pnpm dev',
        migrate: 'pnpm migrate',
        upgrade: 'pnpm exec cossack upgrade',
      };
    case 'yarn':
      return {
        install: 'yarn install',
        dev: 'yarn dev',
        migrate: 'yarn migrate',
        upgrade: 'yarn cossack upgrade',
      };
    case 'bun':
      return {
        install: 'bun install',
        dev: 'bun run dev',
        migrate: 'bun run migrate',
        upgrade: 'bun run cossack upgrade',
      };
    default:
      return {
        install: 'npm install',
        dev: 'npm run dev',
        migrate: 'npm run migrate',
        upgrade: 'npx cossack upgrade',
      };
  }
}

/** The folder of the workspace that `root` is a member of, or null. */
export async function findWorkspaceRoot(root) {
  if (await exists(path.join(root, 'pnpm-workspace.yaml'))) return null;
  for (let folder = path.dirname(path.resolve(root)); folder !== path.dirname(folder); folder = path.dirname(folder)) {
    const settings = await readFile(path.join(folder, 'pnpm-workspace.yaml'), 'utf8').catch(() => '');
    if (/^packages\s*:/m.test(settings) || (await readJsonIfExists(path.join(folder, 'package.json')))?.workspaces) return folder;
  }
  return null;
}

export async function detectProjectPackageManager(root) {
  if (await exists(path.join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (await exists(path.join(root, 'yarn.lock'))) return 'yarn';
  if (await exists(path.join(root, 'bun.lock')) ||
      await exists(path.join(root, 'bun.lockb'))) return 'bun';
  if (await exists(path.join(root, 'package-lock.json'))) return 'npm';

  const pkg = await readJsonIfExists(path.join(root, 'package.json'));
  const declared = normalizePackageManager(pkg?.packageManager);
  if (declared) return declared;
  const workspace = await findWorkspaceRoot(root);
  return workspace ? detectProjectPackageManager(workspace) : 'npm';
}

const SCRIPT_ENTRY = /\.[cm]?js$/i;
const WINDOWS_SHIM = /\.(?:cmd|bat|ps1)$/i;
const SHELL_SAFE_ARGUMENT = /^[\w@./:=+~-]+$/;

/** On Windows, Node refuses to run `pnpm.cmd` without a shell (CVE-2024-27980). */
export function packageManagerInvocation(manager, args, {
  platform = process.platform,
  env = process.env,
  execPath = process.execPath,
} = {}) {
  const name = normalizePackageManager(manager);
  if (!name) throw new Error(`Unsupported package manager: ${manager}`);
  if (platform !== 'win32') return { command: name, args: [...args], shell: false };
  const entry = String(env.npm_execpath ?? '');
  const entryName = entry.split(/[\\/]/).at(-1)?.toLowerCase() ?? '';
  if (entry && entryName.startsWith(name) && !WINDOWS_SHIM.test(entryName)) {
    if (SCRIPT_ENTRY.test(entryName)) return { command: execPath, args: [entry, ...args], shell: false };
    return { command: entry, args: [...args], shell: false };
  }
  const unsafe = args.find(argument => !SHELL_SAFE_ARGUMENT.test(argument));
  if (unsafe !== undefined) {
    throw new Error(`Refusing to pass ${JSON.stringify(unsafe)} to ${name} through the Windows shell.`);
  }
  return { command: `${name}.cmd`, args: [...args], shell: true };
}

const execFileP = promisify(execFile);

export function execPackageManager(manager, args, options = {}) {
  const invocation = packageManagerInvocation(manager, args);
  return execFileP(invocation.command, invocation.args, { ...options, shell: invocation.shell, windowsHide: true });
}

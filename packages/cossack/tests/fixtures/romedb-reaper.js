// Stops `romedb serve` processes that earlier test runs left behind.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export const TEST_FOLDER_PREFIXES = ['cossack-runtime-build-', 'cossack-romedb-'];

export async function staleServices(processes, { tmpdir = os.tmpdir(), exists = folderExists } = {}) {
  const stale = [];
  const checked = new Map();
  for (const { pid, args } of processes) {
    if (!/^(\S*[\\/])?romedb(\.exe)?\s+serve(\s|$)/.test(args)) continue;
    const folder = testFolder(args, tmpdir);
    if (!folder) continue;
    if (!checked.has(folder)) checked.set(folder, exists(folder));
    if (!(await checked.get(folder))) stale.push({ pid, folder });
  }
  return stale;
}

export function testFolder(args, tmpdir = os.tmpdir()) {
  const base = path.resolve(tmpdir);
  for (const token of args.split(/\s+/)) {
    if (!token.startsWith(base + path.sep)) continue;
    const name = token.slice(base.length + 1).split(/[\\/]/)[0];
    if (TEST_FOLDER_PREFIXES.some(prefix => name.startsWith(prefix) && name.length > prefix.length)) return path.join(base, name);
  }
  return undefined;
}

export async function reapStaleRomeDBServices({ list = listProcesses, exists = folderExists, kill = terminate, tmpdir = os.tmpdir() } = {}) {
  const stale = await staleServices(await list(), { tmpdir, exists });
  for (const { pid } of stale) {
    try { await kill(pid); }
    catch (error) { if (error?.code !== 'ESRCH') throw error; }
  }
  return stale;
}

async function listProcesses() {
  if (process.platform === 'win32') return [];
  const { stdout } = await promisify(execFile)('ps', ['-eo', 'pid=,args='], { maxBuffer: 16 * 1024 * 1024 });
  return stdout.split('\n').flatMap(line => {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    return match ? [{ pid: Number(match[1]), args: match[2] }] : [];
  });
}

async function folderExists(folder) {
  return fs.access(folder).then(() => true, () => false);
}

function terminate(pid) {
  process.kill(pid, 'SIGTERM');
}

import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

export async function writeFile(target, content, ctx = {}) {
  if (ctx.dryRun) {
    return 'dry-run';
  }
  const alreadyExists = await exists(target);
  if (alreadyExists && !ctx.force) {
    return 'skipped';
  }
  await ensureDir(path.dirname(target));
  await fs.writeFile(target, content, 'utf8');
  return alreadyExists ? 'overwrote' : 'wrote';
}

export async function removeIfEmptyDir(dir) {
  if (!(await exists(dir))) return false;
  let entries;
  try {
    entries = await fs.readdir(dir);
  } catch {
    return false;
  }
  if (entries.length === 0) {
    await fs.rmdir(dir);
    return true;
  }
  return false;
}

export async function readJsonIfExists(p) {
  if (!(await exists(p))) return null;
  try {
    const txt = await fs.readFile(p, 'utf8');
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

export async function hashFile(p) {
  try {
    const buf = await fs.readFile(p);
    return createHash('sha256').update(buf).digest('hex');
  } catch {
    return null;
  }
}

export async function findProjectRoot(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    if (await exists(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(start);
    dir = parent;
  }
}

export async function listFiles(root) {
  const out = [];
  if (!(await exists(root))) return out;
  async function walk(dir, prefix) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      // Dirent types come from lstat, so a symlinked directory is not a directory here.
      if (e.isDirectory()) {
        await walk(path.join(dir, e.name), rel);
      } else if (e.isFile()) {
        out.push(rel);
      }
    }
  }
  await walk(root, '');
  return out;
}

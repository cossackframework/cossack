import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { run, runCaptured } from './spawn.js';

export async function resolveProjectTool(root, name, binary = name) {
  const require = createRequire(path.join(root, 'package.json'));
  let manifestPath;
  try {
    manifestPath = require.resolve(`${name}/package.json`);
  } catch {
    throw Object.assign(new Error(`Cannot find the project's ${name} package. Install the project dependencies first.`),
      { code: 'COSSACK_PROJECT_TOOL_MISSING' });
  }
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.[binary];
  if (!bin) throw Object.assign(new Error(`The installed ${name} package has no ${binary} executable.`),
    { code: 'COSSACK_PROJECT_TOOL_MISSING' });
  return { command: process.execPath, args: [path.resolve(path.dirname(manifestPath), bin)] };
}

async function invokeProjectTool(root, name, args, options, execute) {
  const { bin, ...rest } = options;
  const tool = await resolveProjectTool(root, name, bin);
  return execute(tool.command, [...tool.args, ...args], { ...rest, cwd: root });
}

export function runProjectTool(root, name, args, options = {}) {
  return invokeProjectTool(root, name, args, options, run);
}
export function runProjectToolCaptured(root, name, args, options = {}) {
  return invokeProjectTool(root, name, args, options, runCaptured);
}

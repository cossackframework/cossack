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

const OUTPUT = 4000;

/** The error that Vite printed, as a diagnostic. */
export function toolFailure(root, { stdout = '', stderr = '' }, code) {
  const [errors, output] = [stderr, stdout].map(text => text.replace(/\x1b\[[0-9;]*m/g, '').replaceAll(`${root}${path.sep}`, ''));
  const find = text => text.search(/error during build:|Build failed with|^\S*Error: /m);
  const text = find(errors) >= 0 ? errors : `${output}\n${errors}`;
  const start = find(text);
  const message = (start < 0 ? text.trim().slice(-OUTPUT) : text.slice(start).replace(/^error during build:\s*/, '')).split('\n')
    .filter(line => !/^\s+at |^\s*$/.test(line)).join('\n').trim().slice(0, OUTPUT);
  const place = /(?:^|[\s([])((?:src|scripts)\/[^\s:?]+)(?:\?[^\s:]*)?:(\d+)(?::(\d+))?/.exec(message);
  return { code: /\b(?:COSSACK|CMS)_[A-Z0-9_]+\b/.exec(message)?.[0] ?? code, severity: 'error', message: message || 'Vite failed without a message.',
    ...(place ? { file: place[1], line: Number(place[2]), ...(place[3] ? { column: Number(place[3]) } : {}), source: place.slice(1).filter(Boolean).join(':') } : {}) };
}

import fs from 'node:fs/promises';
import path from 'node:path';
import { dependencyBaseline, planDependencyChanges } from '@cossackframework/scaffold';
import { compareVersions } from './upgrade-handoff.js';

export const COSSACK_PACKAGE = /^(@cossackframework\/.+|cossack)$/;
// Version 1 of the plugin does not read cloudflare.config.ts. Cossack does not support Hono 4.
const REQUIRED_MAJOR = ['@cloudflare/vite-plugin', 'hono'];
const PLAIN_RANGE = /^([~^]?)\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;
const majorOf = range => Number(/^[\s~^>=v]*(\d+)/.exec(range ?? '')?.[1] ?? NaN);
const sectionsWith = (pkg, name) => Object.keys(pkg).filter(section => Object.hasOwn(pkg[section], name));
const rangeOf = (pkg, name) => pkg[sectionsWith(pkg, name)[0]]?.[name];

/** The packages of the S3 provider that the sources need and package.json does not have. */
export async function missingS3Packages(root, pkg, packages = {}) {
  const missing = Object.entries(packages).filter(([name]) => !sectionsWith(dependencyBaseline(pkg), name).length);
  if (!missing.length) return {};
  for (const entry of await fs.readdir(path.join(root, 'src'), { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name)) continue;
    if ((await fs.readFile(path.join(entry.parentPath, entry.name), 'utf8')).includes('@cossackframework/framework/storage/s3')) return Object.fromEntries(missing);
  }
  return {};
}

async function commandsOf(root, name) {
  const fallback = name.split('/').at(-1);
  try {
    const { bin } = JSON.parse(await fs.readFile(path.join(root, 'node_modules', name, 'package.json'), 'utf8'));
    return bin && typeof bin === 'object' ? Object.keys(bin) : [fallback];
  } catch { return [fallback]; }
}

function scriptsThatRun(scripts, commands) {
  return Object.entries(scripts ?? {}).filter(([, script]) => typeof script === 'string' &&
    script.split(/[\s;&|()"'`]+/).some(word => commands.includes(word) || commands.some(command => word.endsWith(`node_modules/.bin/${command}`))))
    .map(([name]) => name);
}

/** Plans the dependencies of a project with a recipe. `scripts` are the scripts that the project has after the upgrade. */
export async function planUpgradeDependencies(root, project, desired, prior, { version, scripts, resolveVersion }) {
  const current = dependencyBaseline(project), target = dependencyBaseline(desired), previous = dependencyBaseline(prior);
  const adopt = name => { for (const section of Object.keys(current)) {
    if (Object.hasOwn(current[section], name)) previous[section][name] = current[section][name];
    else delete previous[section][name];
  } };

  const names = new Set(Object.values(current).flatMap(Object.keys));
  await Promise.all([...names].filter(name => COSSACK_PACKAGE.test(name) && !sectionsWith(previous, name).length).map(async name => {
    const sections = sectionsWith(current, name).filter(section => section !== 'peerDependencies');
    if (!sections.length || !sections.every(section => PLAIN_RANGE.test(current[section][name]))) return;
    if (!sectionsWith(target, name).length) {
      if (await resolveVersion(name, version) !== version) return;
      for (const section of sections) target[section][name] = PLAIN_RANGE.exec(current[section][name])[1] + version;
      if (Object.hasOwn(current.peerDependencies, name)) target.peerDependencies[name] = current.peerDependencies[name];
    }
    adopt(name);
  }));
  // A project can declare a package of the release in another form, such as an exact version.
  for (const name of names) {
    if (!COSSACK_PACKAGE.test(name) || !sectionsWith(previous, name).length) continue;
    const sections = sectionsWith(current, name).filter(section => section !== 'peerDependencies');
    const [wanted, prefix] = PLAIN_RANGE.exec(rangeOf(target, name) ?? '') ?? [];
    if (!sections.length || !wanted || sections.join() !== sectionsWith(target, name).join()) continue;
    const next = wanted.slice(prefix.length);
    if (!sections.every(section => PLAIN_RANGE.test(current[section][name]) && compareVersions(current[section][name].replace(/^[~^]/, ''), next) <= 0)) continue;
    for (const section of sections) if (current[section][name] !== previous[section]?.[name]) target[section][name] = PLAIN_RANGE.exec(current[section][name])[1] + next;
    adopt(name);
  }
  for (const name of REQUIRED_MAJOR) if (majorOf(rangeOf(current, name)) < majorOf(rangeOf(target, name))) adopt(name);

  const plan = planDependencyChanges(project, target, previous);
  const styles = await fs.readFile(path.join(root, 'src/style.css'), 'utf8').catch(() => '');
  const used = [];
  for (const { name } of plan.removals) {
    if (sectionsWith(target, name).length || used.some(entry => entry.name === name)) continue;
    if (['tailwindcss', '@tailwindcss/vite'].includes(name) && /@import\s+["']tailwindcss/.test(styles)) {
      used.push({ name, reason: 'used-by-style', sections: sectionsWith(current, name) });
      continue;
    }
    const users = scriptsThatRun(scripts, await commandsOf(root, name));
    if (!users.length) continue;
    used.push({ name, reason: 'used-by-script', sections: sectionsWith(current, name), scripts: users });
  }
  if (!used.length) return plan;
  for (const { name, sections } of used) for (const section of sections) target[section][name] = current[section][name];
  const kept = planDependencyChanges(project, target, previous);
  return { ...kept, preserved: [...kept.preserved, ...used] };
}

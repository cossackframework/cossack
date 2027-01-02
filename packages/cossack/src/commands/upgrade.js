import { commandSpecs } from '../command-specs.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MANIFEST_SCHEMA_VERSION,
  readManifest,
  recipeRecord,
  dropFileRecords,
  resolveRecipe,
} from '@cossackframework/scaffold';
import { hostFilesSince, hostStepsSince, mountedPackages, projectTemplate, versionBelow } from '@cossackframework/framework/package-mounts';
import { readPluginState, upgradePlugin } from '@cossackframework/scaffold/plugins';
import { loadUpgradeScaffold, resolveOwnRelease, resolveRegistryVersion, resolveUpgradeVersion } from '../upgrade-scaffold.js';
import { mergeEjected } from '../eject.js';
import { compareVersions, runReleaseUpgrade } from '../upgrade-handoff.js';
import { readPackageVersion } from '../pkg.js';
import { COSSACK_PACKAGE, missingS3Packages, planUpgradeDependencies } from '../upgrade-dependencies.js';
import { applyWranglerMigration, planWranglerMigration } from '../wrangler-migration.js';
import { LAST_RELEASE_WITH_COMPONENT_TAGS, planComponentTags } from '../component-tag-migration.js';
import { LAST_RELEASE_WITH_SECOND_PATHS, planPaths } from '../path-migration.js';
import { currentScript } from '../removed-names.js';
import { applySourceMigration, planSourceMigration, LAST_RELEASE_BEFORE_SETTING_CHANGES, LAST_RELEASE_BEFORE_SOURCE_CHANGES } from '../source-migration.js';

import {
  findProjectRoot,
  readJsonIfExists,
  hashFile,
} from '../fs-utils.js';
import { flagString } from '../flags.js';
import { detectProjectPackageManager, execPackageManager, findWorkspaceRoot } from '../package-manager.js';


import { runWithSpec, createCommandOutput } from '../command-spec.js';

const spec = commandSpecs.upgrade;
const supportedManifest = manifest => manifest.schemaVersion === 3 || manifest.schemaVersion === MANIFEST_SCHEMA_VERSION;
const safeRelative = value => typeof value === 'string' && value.length > 0 &&
  !path.isAbsolute(value) && !/^(?:[a-z]:|\\)/i.test(value) && !value.includes('\0') && !value.includes('\\') &&
  !value.split(/[\\/]/).some(part => part === '..' || part === '.');
const publicVersion = value => typeof value === 'string' && /^(?:workspace:)?(?:[*xX]|[~^<>=\s]*\d[\dA-Za-z.*+~^<>=| -]*)$/.test(value)
  ? value : value == null ? value : '[custom specifier]';
const publicChange = change => ({ ...change,
  ...(Object.hasOwn(change, 'from') ? { from: publicVersion(change.from) } : {}),
  ...(Object.hasOwn(change, 'to') ? { to: publicVersion(change.to) } : {}),
});

function refusal(ctx, data, diagnostics) {
  if (ctx.flags.json !== true) for (const { message } of diagnostics) console.error(message);
  return { exitCode: 1, data: ctx.out.data(data), diagnostics };
}

async function assertOwnedPath(root, relative) {
  let current = root;
  for (const segment of relative.split('/')) {
    current = path.join(current, segment);
    let entry;
    try { entry = await fs.lstat(current); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    if (entry.isSymbolicLink()) throw Object.assign(new Error(`Upgrade cannot replace ownership through a symbolic link: ${relative}.`),
      { code: 'COSSACK_UPGRADE_PATH_UNSAFE' });
  }
}

export async function upgradeCommand(args, ctx) {
  ctx.out ??= createCommandOutput(ctx);
  return runWithSpec(spec, args, ctx, async () => {
    try { return await upgradeCommandInner(args, ctx); }
    catch (error) {
      if (ctx.flags.json !== true && error.cause) {
        ctx.out.warn(error.cause.stderr || error.cause.stdout || error.cause.message);
      }
      throw error;
    }
  }, upgradeHelp);
}

async function upgradeCommandInner(args, ctx) {
  const tag = flagString(ctx.flags.tag) || 'latest';
  const root = await findProjectRoot(args[0] || ctx.cwd);
  for (const relative of ['package.json', 'pnpm-workspace.yaml', '.cossack/scaffold.json']) await assertOwnedPath(root, relative);
  const projectPkg = await readJsonIfExists(path.join(root, 'package.json'));
  if (!projectPkg) throw Object.assign(new Error('No package.json found. Is this a Cossack project?'),
    { code: 'COSSACK_PROJECT_MISSING' });
  const version = await resolveUpgradeVersion(tag);
  const newer = compareVersions(version, readPackageVersion());
  if (newer < 0 && version !== tag) throw Object.assign(new Error(
    `The tag "${tag}" is Cossack ${version}, which is older than this CLI (${readPackageVersion()}). For a release candidate, use --tag next. To go back, name the exact version.`),
    { code: 'COSSACK_UPGRADE_OLDER' });
  if (newer > 0) {
    ctx.out.line(`Running the upgrade command of Cossack ${version}...`);
    return runReleaseUpgrade(root, version, { conflicts: flagString(ctx.flags.conflicts), dryRun: ctx.dryRun,
      force: ctx.force, yes: ctx.flags.yes, json: ctx.flags.json });
  }
  const stored = await fs.readFile(path.join(root, '.cossack/scaffold.json'), 'utf8')
    .then(source => {
      const value = JSON.parse(source);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid manifest');
      return value;
    }).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw Object.assign(new Error('Cannot read .cossack/scaffold.json. Restore valid JSON before upgrading.'),
        { code: 'COSSACK_UPGRADE_MANIFEST_INVALID' });
    });
  if (stored && !supportedManifest(stored)) throw unsupportedManifestError(stored);
  if (stored?.files && Object.hasOwn(stored.files, 'src/cms/index.ts')) throw Object.assign(new Error(
    'This project holds a copied CMS (src/cms/, src/pages/dashboard/(cms)/, ...), which this release no longer updates. ' +
    'Create a new project with cossack create --features cms, then copy your plugins (src/plugins/<name>), content and seed scripts into it. ' +
    'See docs/upgrading.md.'), { code: 'COSSACK_UPGRADE_CMS_COPIED' });
  const found = await readManifest(root);
  const record = found?.recordsFiles === false ? found : null;
  const expected = new Map();
  for (const relative of ['package.json', 'pnpm-workspace.yaml', '.cossack/scaffold.json']) expected.set(relative, await hashFile(path.join(root, relative)));
  const wrangler = await planWranglerMigration(root);
  const installedRelease = declaredRelease(projectPkg);
  const sources = installedRelease && compareVersions(installedRelease, LAST_RELEASE_BEFORE_SETTING_CHANGES) <= 0
    ? await planSourceMigration(root, wrangler?.writes, { settingsOnly: compareVersions(installedRelease, LAST_RELEASE_BEFORE_SOURCE_CHANGES) > 0 }) : { writes: new Map(), notes: [] };
  sources.deletes = [];
  if (installedRelease && compareVersions(installedRelease, LAST_RELEASE_WITH_COMPONENT_TAGS) <= 0) {
    const tags = await planComponentTags(root, new Map([...wrangler?.writes ?? [], ...sources.writes]));
    for (const [file, text] of tags.writes) sources.writes.set(file, text);
    sources.notes.push(...tags.notes);
  }
  if (installedRelease && compareVersions(installedRelease, LAST_RELEASE_WITH_SECOND_PATHS) <= 0) {
    const installed = new Set(Object.keys((await readPluginState(root).catch(() => ({ plugins: {} }))).plugins));
    const paths = await planPaths(root, new Map([...wrangler?.writes ?? [], ...sources.writes]), installed);
    for (const file of paths.deletes) sources.writes.delete(file);
    for (const [file, text] of paths.writes) sources.writes.set(file, text);
    sources.deletes.push(...paths.deletes);
    sources.notes.push(...paths.notes);
  }
  const moved = new Set(sources.deletes.map(file => file.replace(/\.ts$/, '/index.ts')));
  const deleted = [...wrangler?.deletes ?? [], ...sources.deletes];
  const scripts = renamedScripts(projectPkg.scripts);
  const workflowNotes = (await outdatedWorkflows(root)).map(file => `${file} runs cossack commands with removed names. Each command prints the name to write.`);
  const edited = [...new Set([...wrangler?.writes.keys() ?? [], ...sources.writes.keys()])];
  const target = await loadUpgradeScaffold(version);
  let original;
  try {
    const projectName = projectPkg.name || path.basename(root);
    const s3Packages = await missingS3Packages(root, projectPkg, target.api.s3Dependencies?.());
    let rendered = null;
    let merged = null;
    if (record) {
      const declared = declaredRelease(projectPkg) ?? record.templateVersion;
      if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(declared ?? '')) throw Object.assign(
        new Error('The project must declare an exact Cossack release (its @cossackframework/framework dependency, or cossack.template) before its dependencies can be planned.'),
        { code: 'COSSACK_UPGRADE_BASELINE_MISSING' });
      original = declared === target.version ? target : await loadUpgradeScaffold(declared);
      // An older release refuses a recipe that holds this release's defaults.
      const baseline = original === target ? record : await ownReading(original.api, root) ?? record;
      const prior = await renderRelease(original, baseline, projectName);
      rendered = await renderRelease(target, record, projectName);
      for (const rel of rendered.keys()) if (!safeRelative(rel)) throw Object.assign(new Error('Target scaffold contains an invalid relative path.'),
        { code: 'COSSACK_UPGRADE_TEMPLATE_INVALID' });
      const migratedPkg = wrangler?.writes.get('package.json');
      const desired = JSON.parse(rendered.get('package.json').content.toString());
      desired.dependencies = { ...desired.dependencies, ...s3Packages };
      merged = await planUpgradeDependencies(root, projectPkg, desired,
        JSON.parse(prior.get('package.json').content.toString()),
        { version: target.version, scripts: (migratedPkg ? JSON.parse(migratedPkg) : projectPkg).scripts, resolveVersion: resolveRegistryVersion });
    }
    const resolved = merged ?? { ...await resolveVersions(collectCossackDeps(projectPkg), version),
      additions: Object.entries(s3Packages).map(([name, to]) => ({ name, section: 'dependencies', to })) };
    const unresolved = resolved.updates.filter(update => !update.to);
    const markers = flagString(ctx.flags.conflicts) === 'markers';
    const ejectedPreview = await mergeEjected(root, { markers, dryRun: true });
    const unresolvedConflicts = ejectedPreview.filter(entry => entry.status === 'unresolved').map(entry => entry.path);
    if (unresolvedConflicts.length) return refusal(ctx, { status: 'unresolved-conflicts', files: unresolvedConflicts },
      unresolvedConflicts.map(relative => ({ code: 'COSSACK_UPGRADE_UNRESOLVED_CONFLICT', severity: 'error', path: relative,
        message: `${relative} still has conflict markers from an earlier upgrade. Resolve them and remove the marker lines, then run upgrade again.` })));
    // pnpm reads its settings only from the root of a workspace.
    const ownsSettings = !await findWorkspaceRoot(root);
    const migration = record && ownsSettings
      ? await target.api.migratePnpmBuildSettings(root, recipeFromManifest(record, target.api.resolveRecipe), { dryRun: true })
      : { changed: false, packageChanged: false, workspaceChanged: false };
    let workspace = null;
    if (record && ownsSettings && !migration.workspaceChanged && rendered.has('pnpm-workspace.yaml') && typeof target.api.upgradedPnpmWorkspace === 'function') {
      const next = Buffer.from(await target.api.upgradedPnpmWorkspace(root, rendered.get('pnpm-workspace.yaml').content));
      const current = await fs.readFile(path.join(root, 'pnpm-workspace.yaml')).catch(() => null);
      if (!current || !current.equals(next)) workspace = next;
    }
    const dependencies = {
      updates: resolved.updates.map(update => publicChange({ ...update, changed: !!update.to && update.from !== update.to })),
      additions: (resolved.additions ?? []).map(publicChange), removals: (resolved.removals ?? []).map(publicChange),
      preserved: resolved.preserved ?? [], conflicts: resolved.conflicts ?? [], ownershipSource: record ? 'recipe' : 'unmanaged',
    };
    const packageManager = await detectPackageManager(root);
    const dependencyChanges = dependencies.updates.some(update => update.changed) ||
      dependencies.additions.length > 0 || dependencies.removals.length > 0;
    const recordMoves = !!record && (!Array.isArray(projectPkg.cossack?.features) || (!!stored && (stored.files !== undefined || stored.explicitFeatures !== undefined)));
    const nextActions = [
      ...(wrangler?.notes ?? []),
      ...sources.notes,
      ...workflowNotes,
      ...(dependencies.conflicts.length ? ['Review preserved dependency edits in package.json before changing their versions.'] : []),
      ...ejectedPreview.filter(entry => entry.status === 'conflict').map(entry => `Resolve ${entry.path}: cossack eject --diff ${entry.path} shows both sides.`),
    ];
    const plan = {
      root, tag, templateVersion: target.version, adapter: record?.runtime ?? null,
      hasRecipe: !!record, dependencies, scripts, pnpmBuildSettings: migration,
      files: { writes: [...(workspace ? [{ path: 'pnpm-workspace.yaml', merged: true }] : []), ...edited.map(file => ({ path: file }))],
        deletes: deleted },
      ejected: ejectedPreview.map(({ text: _text, ...entry }) => entry),
      recipe: { moves: recordMoves, path: 'package.json' },
      install: { packageManager, required: dependencyChanges }, nextActions,
    };
    ctx.out.line(`Upgrading ${projectPkg.name || 'project'} at ${root}`);
    ctx.out.line(`Tag: ${tag}${ctx.dryRun ? '  (dry-run)' : ''}\n`);
    ctx.out.line(record
      ? 'Project files: yours. The packages this project mounts serve what a release changes;\n  the upgrade changes dependencies only.\n'
      : 'No recipe in package.json#cossack: only the Cossack packages are planned.\n');
    ctx.out.line('Dependencies:');
    for (const item of dependencies.updates.filter(item => item.changed)) ctx.out.line(`  update ${item.name}: ${item.from} -> ${item.to}`);
    for (const item of dependencies.additions) ctx.out.line(`  add ${item.name}: ${item.to} (${item.section})`);
    for (const item of dependencies.removals) ctx.out.line(`  remove ${item.name}: ${item.from} (${item.section})`);
    for (const item of dependencies.conflicts) ctx.out.line(`  preserve ${item.name}: ${item.reason}`);
    for (const item of dependencies.preserved) {
      if (item.reason === 'used-by-style') ctx.out.line(`  preserve ${item.name}: src/style.css uses it.`);
      else if (item.reason === 'used-by-script') ctx.out.line(`  preserve ${item.name}: ${item.scripts.length > 1 ? 'the scripts' : 'the script'} ${item.scripts.join(', ')} in package.json ${item.scripts.length > 1 ? 'use' : 'uses'} it`);
      else if (item.reason === 'user-owned' && COSSACK_PACKAGE.test(item.name) && !dependencies.conflicts.some(conflict => conflict.name === item.name)) {
        ctx.out.line(`  preserve ${item.name}: it was not updated to ${target.version}. Check its version.`);
      }
    }
    if (!dependencyChanges) ctx.out.line('  No generated dependency changes.');
    if (wrangler) {
      ctx.out.line('Cloudflare configuration: wrangler.jsonc becomes cloudflare.config.ts.');
      for (const note of wrangler.notes) ctx.out.warn(note);
    }
    if (sources.writes.size) ctx.out.line(`Source code: ${sources.writes.size} ${sources.writes.size === 1 ? 'file' : 'files'} in src get the forms of this release. Review them with git diff.`);
    if (sources.deletes.length) ctx.out.line(`Pages: ${sources.deletes.length} ${sources.deletes.length === 1 ? 'page moves' : 'pages move'} into a folder of their own, such as about.ts to about/index.ts.`);
    for (const note of sources.notes) ctx.out.warn(note);
    for (const { name, to } of scripts) ctx.out.line(`Script ${name} in package.json is now: ${to}`);
    for (const note of workflowNotes) ctx.out.warn(note);
    if (unresolved.length) return refusal(ctx, { status: 'planning-failed', plan },
      unresolved.map(update => ({ code: 'COSSACK_UPGRADE_VERSION_UNRESOLVED', severity: 'error',
        message: `Could not resolve ${update.name}@${tag}. Check the registry and retry; no changes were applied.` })));
    if (ctx.dryRun) {
      if (dependencyChanges || migration.packageChanged || recordMoves || scripts.length) ctx.out.file('planned', path.join(root, 'package.json'));
      if (migration.workspaceChanged || workspace) ctx.out.file('planned', path.join(root, 'pnpm-workspace.yaml'));
      if (recordMoves && stored) ctx.out.file('planned-delete', path.join(root, '.cossack/scaffold.json'));
      for (const file of edited) ctx.out.file('planned', path.join(root, file));
      for (const file of deleted) ctx.out.file('planned-delete', path.join(root, file));
      return ctx.out.data({ status: 'dry-run', plan });
    }

    for (const [relative, baseline] of expected) {
      await assertOwnedPath(root, relative);
      if (await hashFile(path.join(root, relative)) !== baseline) return refusal(ctx, { status: 'stale-plan', plan },
        [{ code: 'COSSACK_UPGRADE_PLAN_STALE', severity: 'error',
          message: `File changed during planning: ${relative}. Re-run upgrade; no changes were applied.`, path: relative }]);
    }

    const applied = { dependencies: false, scripts: [], pnpmBuildSettings: false, files: [], recipe: false, installed: false, ejected: [], plugins: [], hostSteps: [] };
    try {
      if (wrangler) await applyWranglerMigration(root, wrangler);
      await applySourceMigration(root, sources);
      applied.files.push(...edited);
      for (const file of edited) ctx.out.file(['cloudflare.config.ts', 'src/env.d.ts'].includes(file) || moved.has(file) ? 'created' : 'overwritten', path.join(root, file));
      for (const file of deleted) ctx.out.file('deleted', path.join(root, file));
      if (dependencyChanges) {
        const next = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
        if (merged) Object.assign(next, merged.next);
        else {
          for (const update of dependencies.updates) if (update.changed) next[update.section][update.name] = update.to;
          for (const item of dependencies.additions) next[item.section] = { ...next[item.section], [item.name]: item.to };
        }
        await fs.writeFile(path.join(root, 'package.json'), JSON.stringify(next, null, 2) + '\n');
        applied.dependencies = true;
        ctx.out.file('overwritten', path.join(root, 'package.json'));
      }
      if (scripts.length) {
        const current = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
        for (const { name } of scripts) current.scripts[name] = currentScript(current.scripts[name]);
        await fs.writeFile(path.join(root, 'package.json'), JSON.stringify(current, null, 2) + '\n');
        applied.scripts = scripts.map(({ name }) => name);
        if (!dependencyChanges) ctx.out.file('overwritten', path.join(root, 'package.json'));
      }
      if (migration.changed) {
        await target.api.migratePnpmBuildSettings(root, recipeFromManifest(record, target.api.resolveRecipe));
        applied.pnpmBuildSettings = true;
        if (migration.packageChanged && !dependencyChanges) ctx.out.file('overwritten', path.join(root, 'package.json'));
        if (migration.workspaceChanged) ctx.out.file('overwritten', path.join(root, 'pnpm-workspace.yaml'));
      }
      if (workspace) {
        await fs.writeFile(path.join(root, 'pnpm-workspace.yaml'), workspace);
        applied.files.push('pnpm-workspace.yaml');
        ctx.out.file('overwritten', path.join(root, 'pnpm-workspace.yaml'));
      }
      if (recordMoves) {
        const current = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
        const recipe = recipeFromManifest(record);
        current.cossack = { ...current.cossack, runtime: recipe.adapter, ...recipeRecord(recipe),
          template: record.templateVersion ?? recipeRecord(recipe).template };
        await fs.writeFile(path.join(root, 'package.json'), JSON.stringify(current, null, 2) + '\n');
        await dropFileRecords(root, record);
        applied.recipe = true;
        if (!dependencyChanges) ctx.out.file('overwritten', path.join(root, 'package.json'));
      }
      if (dependencyChanges) {
        ctx.out.line(`Reinstalling with ${packageManager}...`);
        await runInstall(packageManager, root);
        applied.installed = true;
      }
      if (record) {
        let mounted = [];
        try { mounted = mountedPackages(root); } catch (error) { ctx.out.warn(error.message); }
        const template = projectTemplate(root).version;
        for (const entry of mounted) {
          const behind = versionBelow(template, entry.hostTemplate);
          // Template files go first, because a host module makes a missing folder look owned by the project.
          const wanted = [];
          if (behind) for (const file of hostFilesSince(entry, template)) {
            if (!file.endsWith('/')) wanted.push(file);
            else if (await holdsOnlyRendered(root, file, rendered)) {
              wanted.push(...[...rendered.keys()].filter(relative => relative.startsWith(file)).sort());
            }
          }
          wanted.push(...entry.host.map(module => `src/${module}`));
          const written = [];
          for (const relative of new Set(wanted)) {
            if (!rendered.has(relative) || await hashFile(path.join(root, relative)) !== null) continue;
            await assertOwnedPath(root, relative);
            await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
            await fs.writeFile(path.join(root, relative), rendered.get(relative).content);
            applied.files.push(relative);
            written.push(relative);
            ctx.out.file('created', path.join(root, relative));
          }
          if (!behind) continue;
          const steps = hostStepsSince(entry, template);
          applied.hostSteps.push({ package: entry.name, version: entry.version, template: entry.hostTemplate, steps, files: written });
          ctx.out.warn(`${entry.name} ${entry.version} needs changes in this project's own files (template ${entry.hostTemplate}; the project is at ${template}):`);
          for (const step of steps) ctx.out.warn(`  - ${step}`);
          if (!steps.length) ctx.out.warn(`  See the release notes of ${entry.name} ${entry.hostTemplate}.`);
          ctx.out.warn(`  Then set cossack.template to "${entry.hostTemplate}" in package.json. The build stops until then.`);
        }
      }
      applied.ejected = (await mergeEjected(root, { markers })).map(({ text: _text, ...entry }) => entry);
      for (const entry of applied.ejected) {
        if (['updated', 'merged', 'markers'].includes(entry.status)) ctx.out.file('overwritten', path.join(root, entry.path));
        if (entry.status === 'conflict') ctx.out.warn(`${entry.path} conflicts with ${entry.package} ${entry.to}: kept as it is. Run cossack eject --diff ${entry.path}, then edit it or rerun with --conflicts=markers.`);
        if (entry.status === 'removed-upstream') ctx.out.warn(`${entry.package} no longer serves ${entry.path}. The copy stays; remove it with cossack eject --restore ${entry.path} --force when it is not needed.`);
      }
      const plugins = await readPluginState(root).catch(() => ({ plugins: {} }));
      for (const [name, plugin] of Object.entries(plugins.plugins)) {
        if (plugin.source?.type !== 'npm') { applied.plugins.push({ name, status: 'skipped', reason: 'It was rendered from a local source: run cossack plugins upgrade with the new source.' }); continue; }
        try {
          const result = await upgradePlugin(root, name, { install: false, allowUnrestricted: plugin.unrestricted === true });
          applied.plugins.push({ name, status: result.status, from: result.from, version: result.version });
        } catch (error) {
          applied.plugins.push({ name, status: 'failed', code: error.code ?? null, message: error.message, ...(error.conflicts ? { conflicts: error.conflicts } : {}) });
          ctx.out.warn(`Plugin ${name} was not upgraded: ${error.message}`);
        }
      }
      return ctx.out.data({ status: 'completed', plan, applied });
    } catch (error) {
      const recovery = dependencyChanges && !applied.installed
        ? [`${packageManager} install`, ...nextActions] : nextActions;
      if (ctx.flags.json !== true) ctx.out.warn(error.message);
      return { exitCode: 1, data: ctx.out.data({ status: 'partial-failure', plan, applied, nextActions: recovery }),
        diagnostics: [{ code: error.code ?? 'COSSACK_UPGRADE_APPLY_FAILED', severity: 'error',
          message: error.code === 'COSSACK_UPGRADE_INSTALL_FAILED'
            ? `Dependency installation failed. Changes are recorded in applied; run ${packageManager} install to retry.`
            : 'Upgrade application failed. Review recorded applied changes before retrying.' }] };
    }
  } finally {
    if (original && original !== target) await original.close();
    await target.close();
  }
}

function renamedScripts(scripts) {
  return Object.entries(scripts ?? {}).filter(([, script]) => typeof script === 'string')
    .map(([name, from]) => ({ name, from, to: currentScript(from) })).filter(({ from, to }) => from !== to);
}

async function outdatedWorkflows(root) {
  const folder = '.github/workflows';
  const outdated = [];
  for (const file of await fs.readdir(path.join(root, folder)).catch(() => [])) {
    if (!/\.ya?ml$/.test(file)) continue;
    const text = await fs.readFile(path.join(root, folder, file), 'utf8').catch(() => '');
    if (currentScript(text) !== text) outdated.push(`${folder}/${file}`);
  }
  return outdated.sort();
}

async function holdsOnlyRendered(root, folder, rendered) {
  let entries;
  try { entries = await fs.readdir(path.join(root, folder), { recursive: true, withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return true; throw error; }
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    const absolute = path.join(entry.parentPath, entry.name);
    const file = rendered.get(path.relative(root, absolute).split(path.sep).join('/'));
    if (!file || !entry.isFile() || !Buffer.from(file.content).equals(await fs.readFile(absolute))) return false;
  }
  return true;
}

function declaredRelease(pkg) {
  const range = pkg.dependencies?.['@cossackframework/framework'] ?? pkg.dependencies?.cossack ?? pkg.devDependencies?.cossack;
  return /^[~^]?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)$/.exec(range ?? '')?.[1];
}

export function collectCossackDeps(pkg) {
  const out = {};
  for (const section of ['dependencies', 'devDependencies']) {
    const deps = pkg[section] || {};
    for (const name of Object.keys(deps)) {
      if (COSSACK_PACKAGE.test(name)) {
        out[name] = { range: deps[name], section };
      }
    }
  }
  return out;
}

async function resolveVersions(deps, tag) {
  const updates = [];
  const added = [];
  await Promise.all(Object.entries(deps).map(async ([name, { range, section }], index) => {
    const version = await resolveRegistryVersion(name, tag);
    let to = version ? `^${version}` : null;
    if (!to) {
      const own = await resolveOwnRelease(name, tag);
      const current = /^[~^]?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)$/.exec(range)?.[1];
      if (own) to = current && compareVersions(current, own) >= 0 ? range : `^${own}`;
    }
    updates[index] = { name, from: range, to, section };
  }));
  return { updates, added };
}

export async function detectPackageManager(root) {
  return detectProjectPackageManager(root);
}

async function runInstall(pm, cwd) {
  try {
    // With CI set, pnpm and Yarn refuse to update the lockfile.
    await execPackageManager(pm, pm === 'pnpm' ? ['install', '--no-frozen-lockfile'] : ['install'], { cwd, timeout: 120_000, maxBuffer: 1024 * 1024,
      env: { ...process.env, YARN_ENABLE_IMMUTABLE_INSTALLS: 'false' } });
  } catch (err) {
    const output = `${err.stdout ?? ''}\n${err.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(line => line.trimEnd()).filter(line => line && !/^Progress:/.test(line));
    throw Object.assign(new Error([`Dependency installation with ${pm} failed.`, ...output.slice(-15), `Correct the problem, then run ${pm} install.`].join('\n')),
      { code: 'COSSACK_UPGRADE_INSTALL_FAILED' });
  }
}

async function ownReading(api, root) {
  if (typeof api.readManifest !== 'function') return null;
  try {
    const found = await api.readManifest(root);
    return Array.isArray(found?.explicitFeatures ?? found?.resolvedFeatures) ? found : null;
  } catch { return null; }
}

async function renderRelease(release, manifest, projectName) {
  try { return await release.api.renderRecipe(recipeFromManifest(manifest, release.api.resolveRecipe), { projectName }); }
  catch (error) {
    throw Object.assign(new Error(`Cossack ${release.version} cannot render this project's recipe: ${error.message}`),
      { code: 'COSSACK_UPGRADE_RECIPE_REFUSED' });
  }
}

function recipeFromManifest(manifest, resolve = resolveRecipe) {
  const adapter = manifest.runtime ?? manifest.adapter;
  return resolve({
    adapter,
    preset: 'minimal',
    features: manifest.explicitFeatures ?? manifest.resolvedFeatures,
    database: manifest.config?.database,
    authMethods: manifest.config?.authMethods,
    oauth: manifest.config?.oauth,
    theme: manifest.config?.theme,
    dashboardModules: manifest.dashboardModules,
  });
}

function unsupportedManifestError(manifest) {
  if (manifest.schemaVersion === 2) {
    return Object.assign(new Error(
      'Scaffold manifest schema 2 uses the removed legacy Kysely database API. ' +
      'Back up the database, convert models and queries to the Active Record ' +
      '@cossackframework/database API, ' +
      'run `cossack schema check`, and baseline migration history before upgrading.',
    ), { code: 'COSSACK_UPGRADE_MANIFEST_UNSUPPORTED' });
  }
  return Object.assign(new Error(
    `Unsupported scaffold manifest schema ${manifest.schemaVersion ?? '(missing)'}. ` +
    'Recreate the project with the current alpha CLI.',
  ), { code: 'COSSACK_UPGRADE_MANIFEST_UNSUPPORTED' });
}

export function upgradeHelp() {
  return commandSpecs.upgrade.help(`cossack upgrade [directory]

Upgrade the project to the release selected by --tag (default: latest).
For a release newer than this CLI, the command fetches that release's CLI with
pnpm into temporary storage and runs its upgrade.
The dependencies the recipe owns and the Cossack packages you added follow the
release. Local pins and deleted dependencies are preserved and reported, except
for hono and @cloudflare/vite-plugin below the major version that the release needs.
A project whose sources import @cossackframework/framework/storage/s3 gets the AWS SDK packages.
Other packages you added are preserved, and so is a package that a script in
package.json uses. Scripts in package.json get the current names of cossack commands and options.
The upgrade changes the project's own files only in two cases: a project with
wrangler.jsonc gets cloudflare.config.ts, and the Wrangler file is deleted; and a
project of 1.0.0-rc.4 or older gets the new forms of components in src. After the install, the upgrade writes a host module a package
needs and the project lacks, lists the changes a package asks of the project's
files (the build then requires them), and merges the copies cossack eject made
and the plugins that came from npm. A copy whose merge conflicts is left as it
is and listed; --conflicts=markers writes both versions into it instead.
Dry runs leave the application unchanged; target templates may be fetched with
pnpm into temporary storage and removed after planning.`);
}

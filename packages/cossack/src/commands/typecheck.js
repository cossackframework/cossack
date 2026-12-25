import fs from 'node:fs/promises';
import path from 'node:path';
import { generateRoutes } from '@cossackframework/framework/route-codegen';
import { generateConfigTypes } from '@cossackframework/framework/config-codegen';
import { hostContractProblems } from '@cossackframework/framework/package-mounts';
import { commandSpecs } from '../command-specs.js';
import { showCommandHelp, validateCommand } from '../command-spec.js';
import { buildEffectiveRouteModel } from '../scan-routes.js';
import { findProjectRoot } from '../fs-utils.js';
import { runProjectTool } from '../project-tools.js';

export async function typecheckCommand(args, ctx) {
  if (showCommandHelp(commandSpecs.typecheck, args, ctx, typecheckHelp)) return 0;
  if (!validateCommand(commandSpecs.typecheck, args, ctx)) return 1;
  const root = await findProjectRoot(ctx.cwd);
  const exists = file => fs.access(path.join(root, file)).then(() => true, () => false);
  const say = message => { if (ctx.flags.json !== true) console.log(message); };

  let problems;
  try { problems = hostContractProblems(root); }
  catch (error) { problems = [error]; }
  if (problems.length) {
    for (const problem of problems) console.error(problem.message);
    return 1;
  }

  if (await exists('cloudflare.config.ts')) {
    const code = await runProjectTool(root, 'cf', ['workers', 'types', '--quiet'],
      { stdio: ctx.flags.json === true ? 'ignore' : 'inherit' });
    if (code !== 0) return code;
  }
  const effective = await buildEffectiveRouteModel(root);
  if (generateRoutes(root, { ...effective.discovery, write: true }).changed) say('Generated .cossack/routes.ts');
  if (generateConfigTypes(root, { write: true }).changed) say('Generated .cossack/config.d.ts');

  return runProjectTool(root, 'typescript', ['--noEmit'], { bin: 'tsc', stdio: 'inherit' });
}

export function typecheckHelp() {
  return commandSpecs.typecheck.help(`cossack typecheck

Check the files the mounted packages need, write the generated types, then run the
project's TypeScript compiler with --noEmit:

  1. The mounted packages' host files and template: a project behind a package's
     template gets the package's steps (COSSACK_PACKAGE_HOST_OUTDATED), as the build does.
  2. Cloudflare projects: cf workers types (.cloudflare/types/index.d.ts).
  3. .cossack/routes.ts: typed URLs of the project's and the mounted packages' pages.
  4. .cossack/config.d.ts: the keys and types of config().
  5. tsc --noEmit.

The project's "typecheck" script runs this command.`);
}

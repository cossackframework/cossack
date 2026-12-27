import fs from 'node:fs/promises';
import path from 'node:path';
import { generateRoutes } from '@cossackframework/framework/route-codegen';
import { generateConfigTypes } from '@cossackframework/framework/config-codegen';
import { hostContractProblems } from '@cossackframework/framework/package-mounts';
import { commandSpecs } from '../command-specs.js';
import { runWithSpec } from '../command-spec.js';
import { diagnosticCode, diagnosticMessage } from '../output.js';
import { buildEffectiveRouteModel } from '../scan-routes.js';
import { findProjectRoot } from '../fs-utils.js';
import { runProjectTool, runProjectToolCaptured } from '../project-tools.js';

const failed = diagnostics => ({ exitCode: 1, data: { errors: diagnostics.length }, diagnostics });
const problem = (code, message) => ({ code, severity: 'error', message });

function compilerDiagnostics(output) {
  const diagnostics = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^(?:(.+)\((\d+),(\d+)\): )?error (TS\d+): (.*)$/.exec(line);
    if (match) {
      const [, file, row, column, code, message] = match;
      diagnostics.push({ ...problem(code, message),
        ...(file ? { file, line: Number(row), column: Number(column), source: `${file}:${row}:${column}` } : {}) });
    } else if (/^\s+\S/.test(line) && diagnostics.length) diagnostics.at(-1).message += `\n${line}`;
  }
  return diagnostics;
}

/** Writes the generated types. Returns diagnostics when the project cannot be checked. */
export async function prepareTypes(root, { stdio = 'ignore', say = () => {} } = {}) {
  let problems;
  try { problems = hostContractProblems(root); }
  catch (error) { problems = [error]; }
  if (problems.length) return problems.map(error => problem(diagnosticCode(error), stdio === 'ignore' ? diagnosticMessage(error) : error.message));

  if (await fs.access(path.join(root, 'cloudflare.config.ts')).then(() => true, () => false)) {
    const code = await runProjectTool(root, 'cf', ['workers', 'types', '--quiet'], { stdio });
    if (code !== 0) return [problem('COSSACK_CLOUDFLARE_TYPES_FAILED', 'cf workers types failed. Check cloudflare.config.ts, or run pnpm exec cf workers types for its output.')];
  }
  const effective = await buildEffectiveRouteModel(root);
  if (generateRoutes(root, { ...effective.discovery, write: true }).changed) say('Generated .cossack/routes.ts');
  if (generateConfigTypes(root, { write: true }).changed) say('Generated .cossack/config.d.ts');
  return [];
}

/** Runs the project's TypeScript compiler, and returns its errors as diagnostics. */
export async function compileTypes(root) {
  const { code, stdout } = await runProjectToolCaptured(root, 'typescript', ['--noEmit', '--pretty', 'false'], { bin: 'tsc' });
  if (code === 0) return [];
  const diagnostics = compilerDiagnostics(stdout);
  return diagnostics.length ? diagnostics
    : [problem('COSSACK_TYPECHECK_FAILED', 'The TypeScript compiler failed without an error. Run cossack typecheck without --json for its output.')];
}

export function typecheckCommand(args, ctx) {
  return runWithSpec(commandSpecs.typecheck, args, ctx, async () => {
    const root = await findProjectRoot(ctx.cwd);
    const json = ctx.flags.json === true;
    const problems = await prepareTypes(root, json ? {} : { stdio: 'inherit', say: message => console.log(message) });
    if (problems.length) {
      if (json) return failed(problems);
      for (const { message } of problems) console.error(message);
      return 1;
    }
    if (!json) return await runProjectTool(root, 'typescript', ['--noEmit'], { bin: 'tsc', stdio: 'inherit' }) === 0 ? 0 : 1;
    const diagnostics = await compileTypes(root);
    return diagnostics.length ? failed(diagnostics) : { exitCode: 0, data: { errors: 0 } };
  }, typecheckHelp);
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
  5. tsc --noEmit. With --json, each compiler error is a diagnostic with its TS code, file, line and column.

The project's "typecheck" script runs this command.`);
}

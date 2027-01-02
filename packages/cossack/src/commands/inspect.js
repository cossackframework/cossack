import { explainRoute, checkRouteModel, inspectProject, reservedPathDiagnostics } from '../inspection-service.js';
import { commandSpecs, inspectRoutesSpec } from '../command-specs.js';
import { findProjectRoot } from '../fs-utils.js';
import { inspectProviders } from '../providers-inspection.js';
import { commandFailure, diagnosticCode, diagnosticMessage, writeResult } from '../output.js';
import { buildEffectiveRouteModel } from '../scan-routes.js';
import { routeDetails, summarizeRoutes } from '../route-summary.js';
import { showCommandHelp, validateCommand, runWithSpec } from '../command-spec.js';

const routesSpec = inspectRoutesSpec;

async function inspectRoutes(args, ctx, command) {
  const [target] = args;
  if (!target) {
    const root = await findProjectRoot(ctx.cwd);
    const effective = await buildEffectiveRouteModel(root, { mode: ctx.flags.mode });
    if (ctx.flags.json === true) {
      return { scope: 'routes', ...(ctx.flags.full === true ? routeDetails(effective) : summarizeRoutes(effective)) };
    }
    for (const page of effective.pages) {
      console.log(`${page.route.padEnd(34)} ${String(page.transport ?? 'http').padEnd(15)} ${page.source}`);
    }
    const owned = effective.layouts.filter(layout => layout.services.length);
    if (owned.length) {
      console.log('\nService ownership (layout -> declared services):');
      for (const layout of owned) console.log(`  ${layout.filePath} -> ${layout.services.join(', ')}`);
    }
    return 0;
  }
  const root = await findProjectRoot(ctx.cwd);
  const effective = await buildEffectiveRouteModel(root, { mode: ctx.flags.mode });
  const explanation = explainRoute(effective, target);
  if (!explanation) {
    throw Object.assign(new Error(`No route matches '${target}'. Run cossack inspect routes to list routes.`),
      { code: 'COSSACK_ROUTE_UNKNOWN' });
  }
  if (ctx.flags.json === true) {
    return { scope: 'routes', ...explanation };
  }
  console.log(`Route ${explanation.route} (${explanation.kind}) — ${explanation.source}`);
  for (const reason of explanation.reasons) console.log(`  - ${reason}`);
  return 0;
}

async function checkRoutes(ctx) {
  try {
    const root = await findProjectRoot(ctx.cwd);
    const effective = await buildEffectiveRouteModel(root, { mode: ctx.flags.mode });
    const { ok, data, diagnostics } = checkRouteModel(effective, await reservedPathDiagnostics(root), { full: ctx.flags.full === true });
    if (ctx.flags.json === true) writeResult('check', { ok, data, diagnostics });
    else {
      for (const diagnostic of diagnostics) console.error(`${diagnostic.code}: ${diagnostic.message} (${diagnostic.source})`);
      console.log(`Static route metadata: ${ok ? 'valid' : 'invalid'}. Inheritance and runtime behavior were not checked.`);
    }
    return ok ? 0 : 1;
  } catch (error) {
    const code = diagnosticCode(error, 'COSSACK_INSPECTION_FAILED');
    return commandFailure(ctx, 'check', code,
      ctx.flags.json === true ? diagnosticMessage(error, code) : error.message);
  }
}

async function inspectCloudflare(args, ctx, command) {
  try {
    const root = await findProjectRoot(ctx.cwd);
    const mode = ctx.flags.mode;
    const { ok, data, diagnostics } = await inspectProject(root, { scope: 'cloudflare', mode, check: command === 'check' });
    const summary = data;
    const valid = data.readiness.configuration === 'valid';
    if (ctx.flags.json === true) writeResult(command, { ok, data, diagnostics });
    else {
      console.log(`Worker: ${summary.worker ?? '(unnamed)'}\nMode: ${summary.mode}\nConfig: ${summary.configPath}`);
      for (const binding of summary.bindings) {
        const reference = binding.resource ?? binding.className;
        const target = reference ? `${binding.referenceKind ?? 'class'} ${reference}` : 'no resource reference';
        const status = binding.configuration === 'unresolved'
          ? `needs setup: ${binding.nextAction}; remote existence/access not checked`
          : `${target}; remote existence/access not checked`;
        console.log(`${binding.name}: ${binding.type} (${status})`);
      }
      console.log(`Required secrets: ${summary.requiredSecrets.join(', ') || '(none declared)'}`);
      for (const diagnostic of diagnostics) console.error(`${diagnostic.code}: ${diagnostic.message}`);
      console.log(`Local configuration: ${valid ? 'valid' : 'invalid'}. Build and remote readiness were not checked.`);
    }
    return ok ? 0 : 1;
  } catch (error) {
    const code = diagnosticCode(error, 'COSSACK_INSPECTION_FAILED');
    return commandFailure(ctx, command, code,
      ctx.flags.json === true ? diagnosticMessage(error, code) : error.message);
  }
}

async function inspectProviderDeclarations(ctx, command) {
  try {
    const root = await findProjectRoot(ctx.cwd);
    const { diagnostics, ...data } = await inspectProviders(root, ctx.flags.mode);
    const valid = !diagnostics.some(item => item.severity === 'error');
    const ok = command === 'inspect' || valid;
    if (ctx.flags.json === true) writeResult(command, { ok, data, diagnostics });
    else {
      console.log(`Providers (${data.runtime}, ${data.mode ?? 'production'}): ${data.inspectionScope}`);
      console.log(`Cache default: ${data.cache.default.name ?? 'unknown'}`);
      const show = (label, capabilities) => console.log(`${label}: ${capabilities.provider}; durations=${capabilities.durationUnit}; locality=${capabilities.locality}; persistence=${capabilities.persistence}; consistency=${capabilities.consistency}; atomicIncrement=${capabilities.atomicIncrement}; expiry=${capabilities.expiryPrecision}`);
      for (const store of data.cache.stores) show(`Cache ${store.name}`, store.capabilities);
      show('Rate limit', data.rateLimit.capabilities);
      for (const diagnostic of diagnostics) console.error(`${diagnostic.code}: ${diagnostic.message}`);
    }
    return ok ? 0 : 1;
  } catch (error) {
    const code = diagnosticCode(error, 'COSSACK_INSPECTION_FAILED');
    return commandFailure(ctx, command, code, diagnosticMessage(error, code));
  }
}

export function inspectCommand(args, ctx) {
  if (showCommandHelp(commandSpecs.inspect, args, ctx, inspectHelp)) return 0;
  if (!validateCommand(commandSpecs.inspect, args, ctx)) return 1;
  if (args[0] === 'workflows') return inspectWorkflowDeclarations(ctx, 'inspect');
  if (args[0] === 'schedules') return inspectScheduleDeclarations(ctx, 'inspect');
  if (args[0] === 'providers') return inspectProviderDeclarations(ctx, 'inspect');
  if (args[0] === 'routes') {
    return runWithSpec(routesSpec, args.slice(1), ctx, () => inspectRoutes(args.slice(1), ctx, 'inspect'));
  }
  return inspectCloudflare(args, ctx, 'inspect');
}
export function checkCommand(args, ctx) {
  if (showCommandHelp(commandSpecs.check, args, ctx, checkHelp)) return 0;
  if (!validateCommand(commandSpecs.check, args, ctx)) return 1;
  if (!args.length) return checkEverything(ctx);
  if (args[0] === 'workflows') return inspectWorkflowDeclarations(ctx, 'check');
  if (args[0] === 'schedules') return inspectScheduleDeclarations(ctx, 'check');
  if (args[0] === 'providers') return inspectProviderDeclarations(ctx, 'check');
  if (args[0] === 'routes') return checkRoutes(ctx);
  if (args[0] === 'templates') return checkTemplates(ctx);
  return inspectCloudflare(args, ctx, 'check');
}

async function checkEverything(ctx) {
  try {
    const root = await findProjectRoot(ctx.cwd);
    const { checkProject, formatDiagnostic } = await import('../check-service.js');
    const result = await checkProject(root, { mode: ctx.flags.mode, hints: ctx.flags.verbose === true });
    if (ctx.flags.json === true) writeResult('check', result);
    else {
      for (const diagnostic of result.diagnostics) console.error(formatDiagnostic(diagnostic));
      const { errors, warnings, checks } = result.data;
      console.log(`Checked ${Object.keys(checks).join(', ')}: ${errors} error(s), ${warnings} warning(s).`);
      const code = result.diagnostics.find(item => item.code.startsWith('COSSACK_'))?.code;
      if (code) console.log(`For help with a code, run cossack explain, for example: cossack explain ${code}`);
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    const code = diagnosticCode(error, 'COSSACK_INSPECTION_FAILED');
    return commandFailure(ctx, 'check', code, ctx.flags.json === true ? diagnosticMessage(error, code) : error.message);
  }
}

async function checkTemplates(ctx) {
  try {
    const root = await findProjectRoot(ctx.cwd);
    const { checkProjectTemplates, formatTemplateDiagnostic } = await import('../template-check.js');
    const { files, diagnostics } = checkProjectTemplates(root);
    const count = (severity) => diagnostics.filter(item => item.severity === severity).length;
    const counts = { errors: count('error'), warnings: count('warning'), hints: count('hint') };
    const ok = counts.errors === 0;
    if (ctx.flags.json === true) {
      const listed = diagnostics.filter(item => item.severity !== 'hint' || ctx.flags.verbose === true);
      writeResult('check', { ok, data: { scope: 'templates', files, ...counts }, diagnostics: listed.map(({ code, severity, message, file, line, column, source }) =>
        ({ code, severity: severity === 'hint' ? 'info' : severity, message, file, line, column, source })) });
    } else {
      for (const diagnostic of diagnostics) {
        if (diagnostic.severity !== 'hint' || ctx.flags.verbose === true) console.error(formatTemplateDiagnostic(diagnostic));
      }
      const hints = counts.hints && ctx.flags.verbose !== true ? ` ${counts.hints} hint(s); use --verbose to list them.` : '';
      console.log(`Templates in ${files} file(s): ${counts.errors} error(s), ${counts.warnings} warning(s).${hints}`);
    }
    return ok ? 0 : 1;
  } catch (error) {
    const code = diagnosticCode(error, 'COSSACK_INSPECTION_FAILED');
    return commandFailure(ctx, 'check', code, ctx.flags.json === true ? diagnosticMessage(error, code) : error.message);
  }
}

export function inspectHelp() {
  return commandSpecs.inspect.help(`cossack inspect <cloudflare|routes|providers|schedules|workflows> [route]

Read the project's resolved Worker, mode, bindings, required secret
names, and configuration diagnostics. Inspection succeeds when configuration
can be read, even if diagnostics identify deployment errors.
No builds, generated files, resource provisioning, or cloud requests.
Binding summaries distinguish configured references from unresolved setup and
mark remote existence/access as not checked.
Use cossack check cloudflare for a failing exit code on invalid configuration.
Use cossack inspect routes to list effective routes, or supply a route to
explain its options, layout ancestry, methods, and source locations.
Use cossack inspect providers for declared cache/limiter backends, millisecond
units, locality, persistence, consistency, atomicity and supported operations.
Dynamic configuration/overrides remain unknown; modules are never executed.`);
}

export function checkHelp() {
  return commandSpecs.check.help(`cossack check [scope] [--json]

Without a scope, write the generated types and run every check that applies to
the project. The result is one list with a code, a place and a message. An
error gives exit code 1. A warning does not.

  types          The TypeScript compiler.
  templates      html and svg templates: markup, bindings, attributes, event names, component props.
  browser-code   Code that the browser build refuses, event handlers without @Client() or @Server(),
                 server methods that take arguments without a schema, and names in
                 @Optimistic() and track that do not exist.
  routes         Page options, default exports, transports and reserved paths.
  providers      Cache stores and rate limiters.
  localization   Missing and unused translations, when src/lang exists.
  schedules      src/schedules.json, when it exists.
  workflows      src/workflows.json, when it exists.
  cloudflare     Bindings and settings of cloudflare.config.ts, when it exists.

With the scope routes, templates, providers, schedules, workflows or cloudflare,
only that check runs, and it writes no files. --mode <name> selects the values of
cloudflare.config.ts. --verbose also lists template hints.

The checks read local files. They do not build the project, and do not check
that a resource, a permission or a secret exists in your account.
cossack explain <code> describes a code.`);
}

async function inspectScheduleDeclarations(ctx, command) {
  try {
    const root = await findProjectRoot(ctx.cwd);
    const result = await inspectProject(root, { scope: 'schedules', mode: ctx.flags.mode, check: command === 'check' });
    if (ctx.flags.json === true) writeResult(command, result);
    else {
      for (const item of result.data.schedules) console.log(`${item.name}: ${item.cron} (UTC) -> ${item.job}`);
      for (const item of result.diagnostics) console.error(`${item.code}: ${item.message}`);
      console.log('Static schedule declarations only; handlers and remote execution were not checked.');
    }
    return result.ok ? 0 : 1;
  } catch { return commandFailure(ctx, command, 'COSSACK_SCHEDULES_INVALID', 'Schedule inspection failed. Check src/schedules.json and scheduler declarations.'); }
}

async function inspectWorkflowDeclarations(ctx, command) {
  try {
    const root = await findProjectRoot(ctx.cwd);
    const result = await inspectProject(root, { scope: 'workflows', mode: ctx.flags.mode, check: command === 'check' });
    if (ctx.flags.json === true) writeResult(command, result);
    else {
      for (const item of result.data.workflows) console.log(`${item.name} v${item.version}: ${item.binding} -> ${item.className}`);
      for (const item of result.diagnostics) console.error(`${item.code}: ${item.message}`);
      console.log('Static workflow declarations only; entry execution and remote readiness were not checked.');
    }
    return result.ok ? 0 : 1;
  } catch { return commandFailure(ctx, command, 'COSSACK_WORKFLOWS_INVALID', 'Workflow inspection failed. Check src/workflows.json and selected bindings.'); }
}

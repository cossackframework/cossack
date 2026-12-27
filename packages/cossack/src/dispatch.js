import { commandSpecs } from './command-specs.js';
import { FEATURES } from '@cossackframework/scaffold/registry';
import { renderBanner } from './banner.js';
import { parseFlags, requestsJSON, requestsHelp } from './flags.js';
import { commandFailure, diagnosticCode, diagnosticMessage, writeResult } from './output.js';

const LOADERS = {
  dev: [() => import('./commands/dev.js'), 'devCommand', 'devHelp'],
  build: [() => import('./commands/build.js'), 'buildCommand', 'buildHelp'],
  start: [() => import('./commands/start.js'), 'startCommand', 'startHelp'],
  deploy: [() => import('./commands/deploy.js'), 'deployCommand', 'deployHelp'],
  preview: [() => import('./commands/preview.js'), 'previewCommand', 'previewHelp'],
  resources: [() => import('./commands/resources.js'), 'resourcesCommand', 'resourcesHelp'],
  create: [() => import('./commands/create.js'), 'createCommand', 'createHelp'],
  generate: [() => import('./commands/generate.js'), 'generateCommand', 'generateHelp'],
  delete: [() => import('./commands/delete.js'), 'deleteCommand', 'deleteHelp'],
  add: [() => import('./commands/add.js'), 'addCommand', 'addHelp'],
  remove: [() => import('./commands/remove.js'), 'removeCommand', 'removeHelp'],
  plugins: [() => import('./commands/plugins.js'), 'pluginsCommand', 'pluginsHelp'],
  adapter: [() => import('./commands/adapter.js'), 'adapterCommand', 'adapterHelp'],
  lang: [() => import('./commands/lang.js'), 'langCommand', 'langHelp'],
  migration: [() => import('./commands/migration.js'), 'migrationCommand', 'migrationHelp'],
  seeder: [() => import('./commands/seeder.js'), 'seederCommand', 'seederHelp'],
  schema: [() => import('./commands/schema.js'), 'schemaCommand', 'schemaHelp'],
  studio: [() => import('./commands/studio.js'), 'studioCommand', 'studioHelp'],
  call: [() => import('./commands/call.js'), 'callCommand', 'callHelp'],
  logs: [() => import('./commands/logs.js'), 'logsCommand', 'logsHelp'],
  explain: [() => import('./commands/explain.js'), 'explainCommand', 'explainHelp'],
  docs: [() => import('./commands/docs.js'), 'docsCommand', 'docsHelp'],
  traces: [() => import('./commands/traces.js'), 'tracesCommand', 'tracesHelp'],
  'test-results': [() => import('./commands/test-results.js'), 'testResultsCommand', 'testResultsHelp'],
  cms: [() => import('./commands/cms.js'), 'cmsCommand', 'cmsHelp'],
  inspect: [() => import('./commands/inspect.js'), 'inspectCommand', 'inspectHelp'],
  check: [() => import('./commands/inspect.js'), 'checkCommand', 'checkHelp'],
  routes: [() => import('./commands/routes.js'), 'routesCommand', 'routesHelp'],
  config: [() => import('./commands/config.js'), 'configCommand', 'configHelp'],
  typecheck: [() => import('./commands/typecheck.js'), 'typecheckCommand', 'typecheckHelp'],
  specs: [() => import('./commands/specs.js'), 'specsCommand', 'specsHelp'],
  info: [() => import('./commands/info.js'), 'infoCommand', 'infoHelp'],
  version: [() => import('./commands/version.js'), 'versionCommand', 'versionHelp'],
  ssg: [() => import('./commands/ssg.js'), 'ssgCommand', 'ssgHelp'],
  upgrade: [() => import('./commands/upgrade.js'), 'upgradeCommand', 'upgradeHelp'],
  eject: [() => import('./commands/eject.js'), 'ejectCommand', 'ejectHelp'],
  image: [() => import('./commands/image.js'), 'imageCommand', 'imageHelp'],
};

const COMMANDS = {};
for (const [name, [importModule, runName, helpName]] of Object.entries(LOADERS)) {
  const spec = commandSpecs[name];
  let loaded;
  COMMANDS[name] = {
    spec,
    aliases: spec.aliases,
    load() {
      loaded ??= importModule().then(mod => ({ run: mod[runName], help: mod[helpName] }));
      return loaded;
    },
  };
}

function resolveCommand(name) {
  if (!name) return undefined;
  for (const [cmd, def] of Object.entries(COMMANDS)) {
    if (cmd === name || def.aliases.includes(name)) return cmd;
  }
  return undefined;
}

export async function dispatch(argv) {
  let [raw, ...rest] = argv;

  if (raw === '--help' || raw === '-h' || raw === 'help' || raw === 'h') {
    if (requestsJSON(rest)) writeResult('cossack', { data: { help: printHelp(true) } });
    else printHelp();
    return 0;
  }
  if (raw === '--version' || raw === '-V') {
    return dispatch(['version', ...rest]);
  }

  if (raw && raw.includes(':')) {
    const [head, ...tail] = raw.split(':');
    if (resolveCommand(head)) {
      raw = head;
      rest = [...tail, ...rest];
    }
  }

  const command = resolveCommand(raw);
  if (!command && raw?.includes(':')) {
    const { findPluginCommand, runPluginCommand } = await import('./plugin-commands.js');
    const found = await findPluginCommand(raw);
    if (found) return runPluginCommand(raw, rest, found);
  }
  if (!command) {
    if (requestsJSON(rest)) {
      return commandFailure({ flags: { json: true } }, raw ?? 'cossack', 'COSSACK_COMMAND_UNKNOWN',
        `Unknown command: ${raw || '(none)'}. Run cossack --help.`);
    }
    console.error(`Unknown command: ${raw || '(none)'}`);
    printHelp();
    return 1;
  }

  const def = COMMANDS[command];
  if (requestsHelp(rest)) {
    const loaded = await def.load();
    if (requestsJSON(rest)) writeResult(command, { data: { help: loaded.help() } });
    else console.log(loaded.help());
    return 0;
  }
  if (def.spec.forwardsArgs) {
    const toolArgs = [];
    let json = false;
    let forwarding = false;
    let mode;
    for (let index = 0; index < rest.length; index++) {
      const argument = rest[index];
      if (argument === '--') forwarding = true;
      if (!forwarding && def.spec.flags?.mode && /^(?:--mode|-m)(?:=|$)/.test(argument)) {
        const value = argument.includes('=') ? argument.slice(argument.indexOf('=') + 1) : rest[++index];
        if (!value?.trim() || value.startsWith('-')) {
          return commandFailure({ flags: { json: requestsJSON(rest) } }, command,
            'COSSACK_OPTION_VALUE_REQUIRED', '--mode requires a name.');
        }
        if (mode !== undefined) {
          return commandFailure({ flags: { json: requestsJSON(rest) } }, command,
            'COSSACK_OPTION_REPEATED', '--mode accepts one name.');
        }
        mode = value;
        continue;
      }
      if (!forwarding && (argument === '--json' || argument === '--json=true')) json = true;
      else if (!forwarding && argument === '--json=false') json = false;
      else if (!forwarding && argument.startsWith('--json=')) {
        return commandFailure({ flags: { json: requestsJSON(rest) } }, command,
          'COSSACK_OPTION_INVALID', '--json expects true or false.');
      } else toolArgs.push(argument);
    }
    const loaded = await def.load();
    return loaded.run(toolArgs, await buildCtx({ json, ...(mode === undefined ? {} : { mode }) }));
  }
  let parsed;
  try { parsed = parseFlags(rest, def.spec); }
  catch (error) {
    if (requestsJSON(rest)) {
      writeResult(command, { ok: false, diagnostics: error.diagnostics ?? [{
        code: error.code ?? 'COSSACK_OPTION_INVALID', severity: 'error', message: error.message,
        ...(error.supported ? { supported: error.supported } : {}),
      }] });
      return 1;
    }
    return commandFailure({ flags: { json: requestsJSON(rest) } }, command, error.code ?? 'COSSACK_OPTION_INVALID', error.message);
  }
  const { args, flags } = parsed;
  const ctx = await buildCtx(flags);
  try { return await (await def.load()).run(args, ctx); }
  catch (error) { return commandFailure(ctx, command, diagnosticCode(error),
    ctx.flags.json === true ? diagnosticMessage(error) : error.message); }
}

async function buildCtx(flags) {
  return {
    flags,
    cwd: process.cwd(),
    force: flags.force === true,
    dryRun: flags['dry-run'] === true,
  };
}

function wrapList(items, indent, width = 79) {
  const lines = [];
  let line = '';
  for (const [index, item] of items.entries()) {
    const word = item + (index < items.length - 1 ? ',' : '.');
    if (line && indent + line.length + 1 + word.length > width) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.map(entry => ' '.repeat(indent) + entry).join('\n');
}

function printHelp(asText = false) {
  const help = `${renderBanner()}

cossack <command> [args] [options]

Every day:
  dev                          Start the development server.
  build                        Build for production, with static pages.
  start                        Start the production build.
  deploy                       Build and deploy to Cloudflare.
  generate <type> <name> (g)   Create a page, component, layout, middleware, service, model,
                               migration or seeder.
  delete <type> <name>   (d)   Delete a generated file or folder.
  check                        Check types, templates, routes, browser code and configuration.
  explain <code>               Say what an error code means and how to fix it.
  call <path> [method] [args]  Open a page of the running app, or call its server method.
  logs [--errors]              Read the output of the development server.
  docs [page|search <words>]   Read the documentation of the installed version.
  typecheck                    Write the generated types, then check the types.
  routes                       List the routes.

Project:
  create <name>                Create a project.
  add <feature>                Add a feature and what it needs:
${wrapList(FEATURES, 31)}
  remove <feature>             Remove a feature and what depends on it.
  adapter <node|cloudflare>    Switch the runtime.
  upgrade [dir]                Update Cossack, and merge ejected files and plugins.
  eject <package> <path>       Copy a served page, config or plugin into the project.
  plugins <command>            Manage the plugins of the project.

Database:
  migration <sub> (migrate)    up, down, status, generate, check, plan, snapshot, squash,
                               rehash, baseline.
  schema <sub>                 inspect, pull, diff, check.
  seeder <sub> (seed)          list, run.
  studio                       Inspect the database in the browser.

Cloudflare:
  check cloudflare             Check the configuration without changes.
  inspect cloudflare           Show the resolved configuration.
  resources plan               List the resources of the Worker.
  preview <create|cleanup>     Deploy an isolated preview, or delete it.

Content:
  cms <command>                Manage a CMS site through its API.
  lang <sub>                   Translations: publish, add, extract, check, types.
  image <sub>                  optimize.
  ssg                          Render the static pages.

Tools:
  config                       List the configuration types.
  specs                        Print a JSON model of the application.
  traces                       Read development traces.
  test-results                 Read recorded test results.
  info                         Print details for a bug report.
  version (v)                  Print the version.

Options:
  --force, -f          Overwrite existing files / skip confirmation.
  --dry-run            Preview command effects (see command-specific help).
  --help, -h           Show this help.
  --version, -V        Print the CLI version.

Run \`cossack <command> --help\` for command-specific options.`;
  if (asText) return help;
  console.log(help);
}

export { COMMANDS, printHelp };

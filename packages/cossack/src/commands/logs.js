import { runWithSpec } from '../command-spec.js';
import { commandSpecs } from '../command-specs.js';
import { readDevLog, readDevServer } from '../dev-log.js';
import { findProjectRoot } from '../fs-utils.js';

export function devLogs(root, { limit, errors } = {}) {
  let server = null;
  try { server = readDevServer(root); } catch { /* The log of the last run stays. */ }
  return { ok: true, data: { running: !!server, ...(server ? { url: server.url } : {}), entries: readDevLog(root, { limit, errors }) }, diagnostics: [] };
}

export function logsCommand(args, ctx) {
  return runWithSpec(commandSpecs.logs, args, ctx, async () => {
    const { data } = devLogs(await findProjectRoot(ctx.cwd), { errors: ctx.flags.errors, limit: ctx.flags.limit && Number(ctx.flags.limit) });
    if (ctx.flags.json) return { exitCode: 0, data };
    console.log(data.entries.join('\n') || (ctx.flags.errors ? 'No errors.' : 'The log is empty.'));
    return 0;
  }, logsHelp);
}

export function logsHelp() {
  return commandSpecs.logs.help(`cossack logs [--errors] [--limit <number>] [--json]

Read the output of the development server: requests, console.log() of the
server, and the errors of the server, the build and the browser. The output of
the last run stays until the next start.`);
}

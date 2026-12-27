import { callApp } from '../app-client.js';
import { runWithSpec } from '../command-spec.js';
import { commandSpecs } from '../command-specs.js';
import { findProjectRoot } from '../fs-utils.js';

/** JSON, or the text itself: `cossack call /tasks add Milk` and `cossack call /tasks add '{"title":"Milk"}'`. */
function argument(text) {
  try { return JSON.parse(text); } catch { return text; }
}

export function callCommand(args, ctx) {
  return runWithSpec(commandSpecs.call, args, ctx, async () => {
    const [page, method, ...values] = args;
    const { visitor, url } = ctx.flags;
    const { ok, data, diagnostics } = await callApp(await findProjectRoot(ctx.cwd), { path: page, method, args: values.map(argument), visitor, url });
    if (ctx.flags.json) return { exitCode: ok ? 0 : 1, data, diagnostics };
    if (data.status) console.log(`${data.status} ${data.url}`);
    if (method === undefined) console.log(`\n${data.text}\n\nState: ${JSON.stringify(data.state ?? data.stateKeys, null, 2)}`);
    else if (ok) console.log(`\nResult: ${JSON.stringify(data.result, null, 2)}\nState: ${JSON.stringify(data.state ?? data.stateKeys, null, 2)}`);
    if (data.redirect) console.log(`Redirect: ${data.redirect}`);
    for (const { code, message, fieldErrors } of diagnostics) console.error(`${code}: ${message}${fieldErrors ? `\n${JSON.stringify(fieldErrors, null, 2)}` : ''}`);
    for (const entry of data.log ?? []) console.error(entry);
    return ok ? 0 : 1;
  }, callHelp);
}

export function callHelp() {
  return commandSpecs.call.help(`cossack call <path> [method] [arguments...] [--visitor <name>] [--json]

Open a page of the running development server, and call one of its server
methods as the browser does. An argument is JSON or a text.

  cossack call /tasks                      The status, text and state of the page.
  cossack call /tasks add Milk             Calls add('Milk'). Prints the result and state.
  cossack call /auth/login login '{"email":"ada@example.com","password":"..."}'
                                           Signs in. The next calls keep the cookies.

--visitor keeps the cookies of several people apart. --url calls another
server, for example the one of cossack start.`);
}

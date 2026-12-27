import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestApp } from '@cossackframework/core/testing';
import { DEV_FOLDER, devLogSize, readDevLog, readDevServer } from './dev-log.js';

const TEXT = 4000, STATE = 20_000;
const failure = (code, message) => Object.assign(new Error(message), { code });

/** Opens a page of the running application, and calls one of its server methods. */
export async function callApp(root, { path: target, method, args = [], visitor = 'default', url } = {}) {
  if (!/^\/(?!\/)/.test(target)) throw failure('COSSACK_CALL_INVALID', 'The page is a path that starts with /, such as /tasks?done=1.');
  const origin = url ? new URL(url).origin : readDevServer(root).url;
  const file = path.join(root, DEV_FOLDER, 'visitors.json');
  const visitors = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => ({}));
  const key = `${origin} ${visitor}`;
  const app = createTestApp({ fetch: request => fetch(request) }, { url: origin, cookies: visitors[key] });
  const from = devLogSize(root);
  let page, result, problem;
  try {
    page = await app.open(target);
    if (method !== undefined) result = await page.call(method, ...args);
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') throw failure('COSSACK_DEV_SERVER_MISSING', `${origin} does not answer.`);
    problem = error;
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ ...visitors, [key]: Object.fromEntries(app.cookies) }), { mode: 0o600 });
  let errors = [];
  if (!url && (problem || page.status >= 500)) {
    await new Promise(resolve => setTimeout(resolve, 200));
    errors = readDevLog(root, { errors: true, from, limit: 10 });
  }
  const text = page?.text ?? '';
  const state = page?.state ?? {};
  const large = JSON.stringify(state).length > STATE;
  const data = {
    ...(page ? { status: page.status, url: page.url, text: text.length > TEXT ? `${text.slice(0, TEXT)}…` : text,
      ...(large ? { stateKeys: Object.keys(state) } : { state }) } : {}),
    ...(method === undefined || problem ? {} : { result: result instanceof Response ? { status: result.status, type: result.headers.get('Content-Type') } : result }),
    ...(page?.redirect ? { redirect: page.redirect } : {}),
    ...(errors.length ? { log: errors } : {}),
  };
  if (problem) {
    return { ok: false, data, diagnostics: [{ code: problem.code ?? 'COSSACK_CALL_FAILED', severity: 'error', message: problem.message,
      ...(problem.status ? { status: problem.status } : {}), ...(problem.fieldErrors ? { fieldErrors: problem.fieldErrors } : {}) }] };
  }
  return { ok: page.status < 400, data, diagnostics: page.status < 400 ? []
    : [{ code: 'COSSACK_CALL_FAILED', severity: 'error', message: `${target} answered ${page.status}.` }] };
}

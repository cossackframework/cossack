import { DEVELOPMENT_TRACE_SESSION } from '@cossackframework/framework/development-traces';
import { testRunIdSchema } from '../test-results-service.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readInstalledPackage, COSSACK_PACKAGES } from '../installed-packages.js';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { readPackageVersion } from '../pkg.js';
import { InspectionRunner } from './inspection-runner.js';

const toolResultSchema = z.object({
  schemaVersion: z.literal(1),
  versions: z.object({ cli: z.string(), framework: z.string().nullable() }),
  ok: z.boolean(), data: z.unknown(),
  diagnostics: z.array(z.object({ code: z.string(), message: z.string(), severity: z.string() }).passthrough()),
});

export async function startMcpServer(project, options = {}) {
  const root = await fs.realpath(project);
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error('Invalid project package.json.');
  const versions = { cli: readPackageVersion(), framework: (await readInstalledPackage(root, '@cossackframework/framework').catch(() => null))?.manifest.version ?? null };
  const runner = new InspectionRunner(root);
  const handle = serveStdio(() => {
    const server = new McpServer({ name: 'cossack', version: versions.cli });
    const tool = (name, { description, input, annotations = {}, request, failure }) => server.registerTool(name, {
      description, inputSchema: input, outputSchema: toolResultSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false, ...annotations },
    }, async (value, ctx) => {
      let result;
      try { result = await runner.run(request(value), ctx.mcpReq.signal); }
      catch (error) {
        const [code, message] = failure(error);
        result = { ok: false, data: null, diagnostics: [{ code: error.code ?? code, severity: 'error', message }] };
      }
      const installed = await readInstalledPackage(root, '@cossackframework/framework').catch(() => null);
      const structuredContent = { schemaVersion: 1, versions: { ...versions, framework: installed?.manifest.version ?? null }, ...result };
      return { structuredContent, content: [{ type: 'text', text: JSON.stringify(structuredContent) }], isError: !result.ok };
    });
    const mode = z.string().min(1).max(128).optional();
    tool('check_project', {
      description: 'Check the whole project: types, html templates, code that must not reach the browser, routes, providers, translations, schedules, workflows and the Cloudflare configuration. Returns one list with a code, file, line and message. Run it after every change. It writes only the generated types in .cossack.',
      input: z.object({ mode }).strict(), annotations: { readOnlyHint: false },
      request: value => ({ operation: 'check', ...value }), failure: () => ['COSSACK_INSPECTION_FAILED', 'The check did not finish. Run cossack check in the project for its output.'],
    });
    tool('explain_code', {
      description: 'Say what a COSSACK_* or CMS_* error code means, how to fix it, and which page of the documentation describes it.',
      input: z.object({ code: z.string().trim().min(1).max(128) }).strict(),
      request: value => ({ operation: 'explain', ...value }), failure: () => ['COSSACK_CODE_UNKNOWN', 'The code could not be explained.'],
    });
    tool('read_documentation', {
      description: 'Read the documentation of the installed version, offline. Start with search. page returns one page or section, such as forms#show-errors. package lists the imports and guides of a package, with symbols its exported names, and with symbol the type and props of one export. Without input it returns the working guide and the list of pages.',
      input: z.object({
        search: z.string().trim().min(1).max(200).optional(), page: z.string().trim().min(1).max(200).optional(),
        package: z.enum(COSSACK_PACKAGES).optional(), symbols: z.boolean().default(false),
        symbol: z.string().min(1).max(256).refine(value => value.trim().length > 0).optional(),
      }).strict()
        .refine(value => [value.search, value.page, value.package].filter(item => item !== undefined).length < 2, { message: 'Use one of search, page and package.' })
        .refine(value => (!value.symbols && value.symbol === undefined) || value.package !== undefined, { message: 'symbols and symbol require package.' }),
      request: value => ({ operation: 'documentation', ...value, symbols: value.symbols || value.symbol !== undefined }),
      failure: error => ['COSSACK_DOCS_FAILED', error.code === 'COSSACK_MCP_RESULT_TOO_LARGE'
        ? 'The result is too large. Ask for one export with symbol.' : 'The documentation could not be read.'],
    });
    tool('call_app', {
      description: 'Open a page of the running development server, and optionally call one of its server methods as the browser does. Returns the status, the text and state of the page, the result, and the errors in the server log if it fails. visitor keeps cookies, so sign in with one call and use the page with the next. A method can change the data of the application.',
      input: z.object({
        path: z.string().min(1).max(2048).describe('Such as /tasks?done=1'), method: z.string().min(1).max(256).optional(), args: z.array(z.unknown()).max(32).optional(),
        visitor: z.string().min(1).max(64).optional(),
      }).strict().refine(value => value.args === undefined || value.method !== undefined, { message: 'args requires method.' }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      request: value => ({ operation: 'call', ...value }), failure: () => ['COSSACK_CALL_FAILED', 'The page could not be opened.'],
    });
    tool('read_app_log', {
      description: 'Read the last output of the development server: requests, console output of the server, and errors of the server, the build and the browser. Use errors for only the problems.',
      input: z.object({ errors: z.boolean().default(false), limit: z.number().int().min(1).max(500).default(50) }).strict(),
      request: value => ({ operation: 'logs', ...value }), failure: () => ['COSSACK_DEV_SERVER_MISSING', 'The log could not be read.'],
    });
    tool('read_database_schema', {
      description: 'List the tables of the configured database with their columns, types and indexes. It reads the database, not the models. It returns no rows.',
      input: z.object({ table: z.string().min(1).max(256).optional() }).strict(),
      request: value => ({ operation: 'database', ...value }), failure: () => ['COSSACK_ORM_UNAVAILABLE', 'The database could not be read.'],
    });
    tool('inspect_project', {
      description: 'List the routes, Cloudflare configuration, translations, schedules, workflows or cache and rate-limit providers of the project. The list of routes is short; pass route for every detail of one. With check, return only what is wrong. No build and no remote check. Every scope except localization can import cloudflare.config.ts.',
      input: z.object({
        scope: z.enum(['routes', 'cloudflare', 'providers', 'localization', 'schedules', 'workflows']), mode,
        route: z.string().min(1).max(2048).optional(), locale: z.string().min(1).max(64).optional(), check: z.boolean().default(false),
      }).strict().refine(value => value.route === undefined || value.scope === 'routes' && !value.check, { message: 'route requires routes inspection without check.' })
        .refine(value => value.locale === undefined || value.scope === 'localization', { message: 'locale requires localization inspection.' }),
      request: value => value, failure: () => ['COSSACK_INSPECTION_FAILED', 'Inspection did not complete.'],
    });
    tool('read_test_results', {
      description: 'Read the last recorded Vitest run of the project, and whether the source changed since then. It does not run tests. Missing, unfinished or outdated results do not mean that the tests pass.',
      input: z.object({ run: testRunIdSchema.optional() }).strict(),
      request: value => ({ operation: 'test-results', ...value }), failure: () => ['COSSACK_TEST_REPORT_FAILED', 'Stored test evidence could not be read.'],
    });
    tool('read_development_traces', {
      description: 'Read recorded browser traces of development: calls, renders and connections, without values.',
      input: z.object({ session: z.string().regex(DEVELOPMENT_TRACE_SESSION).optional() }).strict(),
      request: value => ({ operation: 'traces', ...value }), failure: () => ['COSSACK_TRACE_FAILED', 'Stored development trace could not be read.'],
    });
    return server;
  }, options);
  return { root, versions, async close() { await runner.close(); await handle.close(); } };
}

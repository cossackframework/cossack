import { spawn } from "node:child_process";
import { access, readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import type { ORMToolingContext } from "../config.js";
import type { Adapter } from "../adapter/types.js";
import { ConfigurationError } from "../errors.js";
import { d1, type D1DatabaseBinding, type D1PreparedStatement, type D1Result } from "../runtime/cloudflare.js";

type Binding = { type: string; id?: string; name?: string; value?: unknown; dev?: { connectionString?: string } };
interface CloudflareConfig {
  accountId?: string;
  worker?: { name: string; compatibilityDate: string; env?: Record<string, Binding> };
}
type ConfigContext = Pick<ORMToolingContext, "cwd" | "mode"> & Partial<Pick<ORMToolingContext, "target">>;

async function exists(file: string) { try { await access(file); return true; } catch { return false; } }

async function installedPackage(from: string, name: string): Promise<string | undefined> {
  for (let current = from; ; current = dirname(current)) {
    const candidate = join(current, "node_modules", name);
    if (await exists(join(candidate, "package.json"))) return realpath(candidate);
    if (dirname(current) === current) return undefined;
  }
}

/** The project depends on the Vite plugin, and only the plugin depends on these packages. */
async function pluginDependency(root: string, name: string): Promise<any> {
  const plugin = await installedPackage(root, "@cloudflare/vite-plugin");
  const directory = plugin && await installedPackage(plugin, name);
  if (!directory) throw new ConfigurationError("Install the project dependencies, including @cloudflare/vite-plugin 2 or later.");
  const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
  const entry = manifest.exports?.["."]?.import ?? manifest.main;
  const module = await import(pathToFileURL(join(directory, entry)).href);
  return module.default ?? module;
}

const selectedMode = (context: ConfigContext) => context.mode ?? (context.target === "remote" ? "production" : "development");

async function readCloudflareConfig(context: ConfigContext) {
  const file = join(context.cwd, "cloudflare.config.ts");
  if (!await exists(file)) throw new ConfigurationError("The project has no cloudflare.config.ts. For a project with wrangler.jsonc, run \"cossack upgrade\".");
  const { loadAndParseConfig } = await pluginDependency(context.cwd, "@cloudflare/config");
  let config: CloudflareConfig;
  try { ({ config } = await loadAndParseConfig(file, { mode: selectedMode(context), isPreview: false })); }
  catch { throw new ConfigurationError("Cannot load cloudflare.config.ts. Run \"cf workers types\" to see the error."); }
  if (!config.worker) throw new ConfigurationError("cloudflare.config.ts does not define a Worker.");
  const env = config.worker.env ?? {};
  const databases = Object.entries(env).filter(([, item]) => item.type === "d1").map(([binding, item]) => ({ binding,
    ...(config.accountId ? { accountId: config.accountId } : {}),
    ...(item.name ? { databaseName: item.name } : {}),
    ...(item.id ? { databaseId: item.id } : {}) }));
  return { accountId: config.accountId, worker: config.worker, env, databases };
}

export interface CloudflareToolingPlatform<Env = Record<string, unknown>> {
  readonly env: Env;
  dispose(): Promise<void>;
}

async function localVariables(context: ConfigContext): Promise<Record<string, string | undefined>> {
  const mode = selectedMode(context);
  const read = async (name: string) => parseEnv(await readFile(join(context.cwd, name), "utf8").catch(() => ""));
  const values: Record<string, string | undefined> = {};
  for (const name of [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`]) Object.assign(values, await read(name));
  const specific = `.dev.vars.${mode}`;
  return Object.assign(values, await read(await exists(join(context.cwd, specific)) ? specific : ".dev.vars"));
}

/** The variables, secrets and Hyperdrive connections of the Worker, for a command that runs outside it. */
export async function createCloudflareToolingPlatform<Env = Record<string, unknown>>(
  context: ORMToolingContext,
): Promise<CloudflareToolingPlatform<Env>> {
  const config = await readCloudflareConfig(context);
  const local = await localVariables(context);
  const env: Record<string, unknown> = {};
  for (const [name, binding] of Object.entries(config.env)) {
    if (binding.type === "text" || binding.type === "json") env[name] = local[name] ?? binding.value;
    else if (binding.type === "secret") env[name] = local[name] ?? process.env[name];
    else if (binding.type === "hyperdrive") {
      const variable = `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${name}`;
      const connectionString = process.env[variable] ?? local[variable] ?? binding.dev?.connectionString;
      if (connectionString) env[name] = { connectionString };
    }
  }
  return { env: env as Env, async dispose() {} };
}

export interface D1ToolingBinding {
  readonly binding: string;
  readonly accountId?: string;
  readonly databaseName?: string;
  readonly databaseId?: string;
}

/** @internal */
export async function readD1ToolingBindings(context: ConfigContext): Promise<readonly D1ToolingBinding[]> {
  return (await readCloudflareConfig(context)).databases;
}

/** Runs the project's `cf` CLI and returns the JSON that it prints. */
export type CloudflareCommand = (args: readonly string[]) => Promise<unknown>;

/** @internal */
export async function cloudflareCommand(root: string, accountId?: string): Promise<CloudflareCommand> {
  const directory = await installedPackage(root, "cf");
  if (!directory) throw new ConfigurationError("The cf CLI is not installed in this project. Add it to devDependencies.");
  const { bin } = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
  return args => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(directory, bin.cf), ...args], { cwd: root, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...(accountId ? { CLOUDFLARE_ACCOUNT_ID: accountId } : {}) } });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", code => {
      if (code) return reject(new Error(`cf ${args.slice(0, 2).join(" ")} failed: ${stderr.trim() || stdout.trim()}`));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error(`cf ${args.slice(0, 2).join(" ")} did not return JSON.`)); }
    });
  });
}

// Linux refuses a longer argument, and cf takes the request only as an argument.
const REQUEST_LIMIT = 128 * 1024 - 1;

interface RemoteStatement { readonly sql: string; readonly params: readonly unknown[] }

/** A D1 database in Cloudflare, with the interface of a Worker binding. @internal */
export function remoteD1(databaseId: string, command: CloudflareCommand): D1DatabaseBinding {
  const send = async (body: unknown) => {
    const text = JSON.stringify(body);
    if (Buffer.byteLength(text) > REQUEST_LIMIT) throw new ConfigurationError("The statement is larger than 128 KB. Split it, or run it in the Worker.");
    const results = await command(["d1", "query", databaseId, "--body", text]) as D1Result<any>[];
    const failed = results.find(result => !result.success);
    if (failed) throw new Error((failed as { error?: string }).error ?? "The remote D1 query failed.");
    return results;
  };
  const statements = new WeakMap<D1PreparedStatement, RemoteStatement>();
  const prepare = (sql: string, params: readonly unknown[] = []): D1PreparedStatement => {
    const run = async () => (await send({ sql, params }))[0]!;
    const statement: D1PreparedStatement = { bind: (...values) => prepare(sql, values), all: run, run };
    statements.set(statement, { sql, params });
    return statement;
  };
  return { prepare: sql => prepare(sql), batch: async items => items.length ? send({ batch: items.map(item => statements.get(item)) }) : [] };
}

/** The database ID of a binding. `cf deploy` creates a database without writing its ID to the configuration. @internal */
export async function remoteDatabaseId(database: D1ToolingBinding, command: CloudflareCommand): Promise<string> {
  if (database.databaseId) return database.databaseId;
  if (!database.databaseName) throw new ConfigurationError(`Set a name or an id for the D1 binding ${database.binding}.`);
  const found = (await command(["d1", "list", "--name", database.databaseName]) as { name: string; uuid: string }[])
    .find(item => item.name === database.databaseName);
  if (!found) throw new ConfigurationError(`Cloudflare has no D1 database "${database.databaseName}". Run "cossack deploy", or "cf d1 create ${database.databaseName}".`);
  return found.uuid;
}

export interface D1ToolingOptions {
  readonly binding?: string;
  readonly command?: CloudflareCommand;
}

export async function createD1ToolingAdapter(
  context: ORMToolingContext, options: D1ToolingOptions = {},
): Promise<Adapter> {
  const { accountId, worker, databases } = await readCloudflareConfig(context);
  const binding = options.binding ?? "DB";
  const database = databases.find(item => item.binding === binding);
  if (!database) throw new ConfigurationError(`cloudflare.config.ts has no D1 binding "${binding}".`);
  const tooling: NonNullable<Adapter["tooling"]> = { provider: "d1", target: context.target,
    ...(context.mode ? { mode: context.mode } : {}), ...database };
  if (context.target === "remote") {
    const command = options.command ?? await cloudflareCommand(context.cwd, accountId);
    const databaseId = await remoteDatabaseId(database, command);
    return { ...await d1(remoteD1(databaseId, command)), tooling: { ...tooling, databaseId } };
  }
  const { Miniflare } = await pluginDependency(context.cwd, "miniflare");
  // The development server names the local database the same way.
  const id = database.databaseId ?? `${binding}-${worker.name}`;
  const miniflare = new Miniflare({
    resourcePersistencePath: join(context.cwd, ".cloudflare/state/v3"),
    workers: [{ config: { name: worker.name, compatibilityDate: worker.compatibilityDate, env: { [binding]: { type: "d1", id } },
      manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: "export default {}" } } } } }],
  });
  try {
    const adapter = await d1(await miniflare.getD1Database(binding) as D1DatabaseBinding);
    const close = adapter.driver.close.bind(adapter.driver);
    let closed = false;
    adapter.driver.close = async () => {
      if (closed) return;
      closed = true;
      try { await close(); } finally { await miniflare.dispose(); }
    };
    return { ...adapter, tooling };
  } catch (cause) { await miniflare.dispose(); throw cause; }
}

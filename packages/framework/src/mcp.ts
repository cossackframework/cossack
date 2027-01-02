import type { Context } from 'hono';
import { getAuthorizationFailure, isClientVisibleError, type InputOf, type Schema } from '@cossackframework/core';
import { fieldErrorsOf, isSchema, jsonSchema, parseInput } from '@cossackframework/core/internal';
import { isSameOriginRequest } from './form-origin.js';
import { discardRequestBody, readBoundedBody } from './request-body.js';
import { createServerFailureContext, logServerFailure } from './server-logging.js';

export type JsonSchemaType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';

export interface JsonSchemaProperty {
    readonly type?: JsonSchemaType | readonly JsonSchemaType[];
    readonly description?: string;
    readonly enum?: readonly string[];
    readonly items?: JsonSchemaProperty;
    readonly properties?: { readonly [name: string]: JsonSchemaProperty };
    readonly additionalProperties?: boolean | JsonSchemaProperty;
    readonly minimum?: number;
    readonly maximum?: number;
    readonly default?: unknown;
}

export interface JsonSchema extends JsonSchemaProperty {
    readonly type: 'object';
    readonly properties: { readonly [name: string]: JsonSchemaProperty };
    readonly required?: readonly string[];
}

export interface McpToolAnnotations {
    readonly title?: string;
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint?: boolean;
}

export interface McpTool<C> {
    readonly name: string;
    readonly title?: string;
    readonly description: string;
    readonly inputSchema: JsonSchema;
    readonly annotations: McpToolAnnotations;
    /** Checks the arguments instead of `inputSchema`. */
    parse?(input: unknown): Promise<any>;
    run(input: { readonly [name: string]: unknown }, context: C): Promise<unknown>;
}

export interface McpServerOptions<C> {
    readonly name: string;
    readonly version: string;
    readonly instructions?: string;
    readonly tools: readonly McpTool<C>[];
    readonly context: C;
    readonly readOnly?: boolean;
    /** The answer for an error that the agent can act on. `null` hides the error. */
    readonly toolError?: (error: unknown) => { message: string; data?: unknown } | null;
    readonly onError?: (error: unknown, tool: string) => void;
}

/** @internal */
export const MCP_PROTOCOL_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

type Id = string | number | null;
interface Message { jsonrpc?: unknown; id?: Id; method?: unknown; params?: unknown; result?: unknown; error?: unknown }

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

function failure(id: Id, code: number, message: string, data?: unknown) {
    return { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
}

/** @internal */
export const MCP_MAX_BYTES = 1024 * 1024;
/** @internal */
export const MCP_MAX_BATCH = 20;

/** Answers one MCP request over HTTP, without sessions or streams. `defineMcp()` uses it. @internal */
export async function handleMcp<C>(request: Request, options: McpServerOptions<C>): Promise<Response> {
    if (request.method !== 'POST') {
        return json(failure(null, INVALID_REQUEST, request.method === 'GET' ? 'This server opens no streams: send JSON-RPC requests with POST.' : 'This server keeps no sessions.'), 405, { allow: 'POST' });
    }
    const tooLarge = new Error();
    const declared = Number(request.headers.get('content-length'));
    const text = declared > MCP_MAX_BYTES ? null
        : !request.body ? '' : await readBoundedBody(request.body, MCP_MAX_BYTES, () => tooLarge)
            .then(bytes => new TextDecoder().decode(bytes), error => { if (error === tooLarge) return null; throw error; });
    if (text === null) return json(failure(null, INVALID_REQUEST, `The request is larger than ${MCP_MAX_BYTES / 1024 / 1024} MiB.`), 413);
    let parsed: unknown;
    try { parsed = JSON.parse(text); }
    catch { return json(failure(null, PARSE_ERROR, 'The body is not JSON.'), 400); }
    const batch = Array.isArray(parsed);
    const messages = (batch ? parsed : [parsed]) as unknown[];
    if (!messages.length) return json(failure(null, INVALID_REQUEST, 'An empty batch.'), 400);
    if (messages.length > MCP_MAX_BATCH) return json(failure(null, INVALID_REQUEST, `A batch carries at most ${MCP_MAX_BATCH} messages.`), 400);
    const answers: unknown[] = [];
    for (const message of messages) {
        const reply = await handleMessage(message, options);
        if (reply !== undefined) answers.push(reply);
    }
    if (!answers.length) return new Response(null, { status: 202 });
    return json(batch ? answers : answers[0]);
}

async function handleMessage<C>(raw: unknown, options: McpServerOptions<C>): Promise<unknown> {
    const message = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Message : null;
    if (!message || message.jsonrpc !== '2.0') return failure(idOf(message), INVALID_REQUEST, 'Send JSON-RPC 2.0 messages.');
    if (message.method === undefined) return undefined;
    if (typeof message.method !== 'string') return failure(idOf(message), INVALID_REQUEST, 'method is a string.');
    const notification = message.id === undefined;
    const id = idOf(message);
    const params = message.params && typeof message.params === 'object' && !Array.isArray(message.params) ? message.params as { [name: string]: unknown } : {};
    if (notification) return undefined;
    switch (message.method) {
        case 'initialize': {
            const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
            return {
                jsonrpc: '2.0', id, result: {
                    protocolVersion: MCP_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0],
                    capabilities: { tools: { listChanged: false } },
                    serverInfo: { name: options.name, version: options.version },
                    ...(options.instructions ? { instructions: options.instructions } : {}),
                },
            };
        }
        case 'ping': return { jsonrpc: '2.0', id, result: {} };
        case 'tools/list': return { jsonrpc: '2.0', id, result: { tools: listedTools(options).map(tool => ({
            name: tool.name, ...(tool.title ? { title: tool.title } : {}), description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations,
        })) } };
        case 'tools/call': return callTool(id, params, options);
        default: return failure(id, METHOD_NOT_FOUND, `Unknown method ${message.method}.`);
    }
}

function idOf(message: Message | null): Id {
    return message && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : null;
}

function listedTools<C>(options: McpServerOptions<C>): readonly McpTool<C>[] {
    return options.readOnly ? options.tools.filter(tool => tool.annotations.readOnlyHint) : options.tools;
}

async function callTool<C>(id: Id, params: { [name: string]: unknown }, options: McpServerOptions<C>): Promise<unknown> {
    const name = typeof params.name === 'string' ? params.name : '';
    const tool = options.tools.find(entry => entry.name === name);
    if (!tool) return failure(id, INVALID_PARAMS, `Unknown tool ${name || '(none)'}.`);
    if (options.readOnly && !tool.annotations.readOnlyHint) return failure(id, INVALID_PARAMS, 'This token can only read.');
    const input = params.arguments === undefined ? {} : params.arguments;
    const problem = tool.parse ? null : validateInput(tool.inputSchema, input);
    if (problem) return failure(id, INVALID_PARAMS, `Invalid arguments for ${name}: ${problem}`);
    try {
        const result = await tool.run(tool.parse ? await tool.parse(input) : input as { [name: string]: unknown }, options.context);
        const structured = result === undefined ? { ok: true } : result;
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(structured) }], ...(structured && typeof structured === 'object' && !Array.isArray(structured) ? { structuredContent: structured } : {}), isError: false } };
    } catch (error) {
        const known = options.toolError?.(error) ?? null;
        if (!known) {
            if (options.onError) options.onError(error, name);
            else console.error(`[cossack] The MCP tool ${name} failed.`, error);
            return failure(id, INTERNAL_ERROR, 'The tool failed.');
        }
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: known.message }], ...(known.data === undefined ? {} : { structuredContent: known.data }), isError: true } };
    }
}

/** @internal */
export function validateInput(schema: JsonSchemaProperty, input: unknown, path = 'arguments'): string | null {
    if (schema.type === 'object' || schema.properties) {
        if (!input || typeof input !== 'object' || Array.isArray(input)) return `${path} is an object.`;
        const record = input as { [name: string]: unknown };
        const properties = schema.properties ?? {};
        for (const name of (schema as JsonSchema).required ?? []) {
            if (record[name] === undefined) return `${name} is required.`;
        }
        for (const [name, value] of Object.entries(record)) {
            if (value === undefined) continue;
            const property = properties[name];
            if (!property) {
                if (schema.additionalProperties === false) return `${name} is not an argument.`;
                if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
                    const problem = validateInput(schema.additionalProperties, value, `${path}.${name}`);
                    if (problem) return problem;
                }
                continue;
            }
            const problem = validateInput(property, value, name);
            if (problem) return problem;
        }
        return null;
    }
    const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
    if (types.length && !types.some(type => matches(type, input))) return `${path} is ${types.map(article).join(' or ')}.`;
    if (schema.enum && !schema.enum.includes(input as string)) return `${path} is one of ${schema.enum.join(', ')}.`;
    if (typeof input === 'number') {
        if (schema.minimum !== undefined && input < schema.minimum) return `${path} is at least ${schema.minimum}.`;
        if (schema.maximum !== undefined && input > schema.maximum) return `${path} is at most ${schema.maximum}.`;
    }
    if (Array.isArray(input) && schema.items) {
        for (const [index, item] of input.entries()) {
            const problem = validateInput(schema.items, item, `${path}[${index}]`);
            if (problem) return problem;
        }
    }
    return null;
}

function matches(type: JsonSchemaType, value: unknown): boolean {
    switch (type) {
        case 'string': return typeof value === 'string';
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        case 'integer': return typeof value === 'number' && Number.isInteger(value);
        case 'boolean': return typeof value === 'boolean';
        case 'array': return Array.isArray(value);
        case 'object': return !!value && typeof value === 'object' && !Array.isArray(value);
    }
}

function article(type: JsonSchemaType): string {
    return type === 'integer' || type === 'object' || type === 'array' ? `an ${type}` : `a ${type}`;
}

export interface ToolContext<Input = {}> { input: Input; c: Context; signal: AbortSignal }

export interface ToolDefinition<S extends Schema<any, any> = Schema<any, any>> {
    title?: string;
    /** What the tool does and when to use it. The model chooses a tool by this text. */
    description: string;
    /** An object schema. Use `.describe()` on its fields. */
    input?: S;
    /** The tool changes nothing. Default: `false`. */
    readOnly?: boolean;
    /** The tool can delete or overwrite data, so a client asks first. Default: the opposite of `readOnly`. */
    destructive?: boolean;
    /** A second call with the same input changes nothing more. Default: the value of `readOnly`. */
    idempotent?: boolean;
    /** Who can see and call this tool. Default: everyone who can use the server or the chat. */
    authorize?: (context: { c: Context }) => boolean | Promise<boolean>;
    /** The returned value is the answer, as JSON. */
    run(context: ToolContext<InputOf<S>>): unknown;
}

export type Tools = Record<string, ToolDefinition>;

export interface McpDefinition {
    name: string;
    version?: string;
    /** How to use the tools together. The agent reads it once. */
    instructions?: string;
    /** Who can use the server, such as `bearerToken(...)`. Write `true` for everyone. */
    authorize: true | ((context: { c: Context }) => boolean | Promise<boolean>);
    /** From `defineTool()`, by name. */
    tools: Tools;
}

/** A function of the application that a model can call, through `defineMcp()` or `modelTools()`. */
export function defineTool<S extends Schema<any, any> = Schema<{}, {}>>(definition: ToolDefinition<S>): ToolDefinition<S> { return definition; }

function visibleError(error: unknown): { message: string; data?: unknown } | null {
    const denial = getAuthorizationFailure(error);
    if (denial) return { message: denial.message, data: { code: denial.code } };
    const fields = fieldErrorsOf(error);
    if (fields) {
        return { message: `Invalid input. ${Object.entries(fields).map(([field, message]) => field === '_' ? message : `${field}: ${message}`).join(' ')}`, data: { fieldErrors: fields } };
    }
    return isClientVisibleError(error) ? { message: error.message } : null;
}

function reportToolFailure(c: Context, tool: string, error: unknown): void {
    logServerFailure(createServerFailureContext(c, { action: tool }), 'api', 'handler', 'COSSACK_TOOL_FAILED', error);
}

function toolSchema(name: string, input: Schema | undefined): JsonSchema {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw new TypeError(`[Cossack] The tool name '${name}' can only have letters, digits, _ and -, and at most 64 of them.`);
    if (!input) return { type: 'object', properties: {}, additionalProperties: false };
    if (!isSchema(input)) throw new TypeError(`[Cossack] The input of the tool ${name} is not a schema. Use input.object({ ... }).`);
    let schema: unknown;
    try { schema = jsonSchema(input); }
    catch (cause) { throw new TypeError(`[Cossack] The input of the tool ${name} has no JSON Schema. ${cause instanceof Error ? cause.message : cause}`, { cause }); }
    if ((schema as JsonSchema).type !== 'object') throw new TypeError(`[Cossack] The input of the tool ${name} must be an object, such as input.object({ id: input.string() }).`);
    return schema as JsonSchema;
}

async function allowedTools(c: Context, tools: Tools): Promise<[string, ToolDefinition][]> {
    const entries = Object.entries(tools);
    const allowed = await Promise.all(entries.map(([, tool]) => !tool.authorize || tool.authorize({ c })));
    return entries.filter((_, index) => allowed[index] === true);
}

export interface ModelTool {
    name: string;
    description: string;
    /** JSON Schema. */
    inputSchema: { type: 'object' };
    run(input: unknown, context?: { signal?: AbortSignal | null }): Promise<string>;
}

/**
 * The tools that this visitor can use, for a request to a model. Pass each one
 * to `betaTool()` of the Anthropic SDK, or map it to the tool type of another SDK.
 */
export async function modelTools(c: Context, tools: Tools): Promise<ModelTool[]> {
    return (await allowedTools(c, tools)).map(([name, { description, input, run }]) => ({
        name, description, inputSchema: { ...toolSchema(name, input) },
        async run(value, context) {
            try {
                const result = await run({ input: input ? await parseInput(input, value) : {}, c, signal: context?.signal ?? c.req.raw.signal });
                return JSON.stringify(result === undefined ? { ok: true } : result);
            } catch (error) {
                const known = visibleError(error);
                if (!known) reportToolFailure(c, name, error);
                // The model reads this message, so it must not have the private error.
                throw new Error(known?.message ?? 'The tool failed.');
            }
        },
    }));
}

async function digest(value: string): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** Allows a request with `Authorization: Bearer <token>`. Without a token on the server, it refuses every request. */
export function bearerToken(token: string | undefined | (() => string | undefined)): (context: { c: Context }) => Promise<boolean> {
    return async ({ c }) => {
        const expected = typeof token === 'function' ? token() : token;
        const sent = /^Bearer +(\S+) *$/i.exec(c.req.header('authorization') ?? '')?.[1];
        if (!expected || !sent) return false;
        // Equal lengths and no early exit, so the time does not tell how much of the token is right.
        const [left, right] = await Promise.all([digest(expected), digest(sent)]);
        return left.reduce((difference, byte, index) => difference | byte ^ right[index]!, 0) === 0;
    };
}

/**
 * A server that offers functions of the application to agents. Export it as
 * the default of an API route, such as `src/pages/api/mcp.ts`.
 */
export function defineMcp(definition: McpDefinition): (c: Context) => Promise<Response> {
    const { name, version = '1', instructions, authorize, tools } = definition;
    if (authorize !== true && typeof authorize !== 'function') {
        throw new TypeError('[Cossack] defineMcp() needs authorize: a function that returns true for the right callers, or true for everyone.');
    }
    const listed = Object.fromEntries(Object.entries(tools).map(([tool, { title, description, input, readOnly = false, destructive = !readOnly, idempotent = readOnly, run }]) => [tool, {
        name: tool, ...(title ? { title } : {}), description, inputSchema: toolSchema(tool, input),
        annotations: { readOnlyHint: readOnly, destructiveHint: destructive, idempotentHint: idempotent },
        parse: async value => input ? parseInput(input, value) : {},
        run: async (value, { c }) => run({ input: value, c, signal: c.req.raw.signal }),
    } satisfies McpTool<{ c: Context }>]));
    return async (c: Context) => {
        // A page of another site can send the cookies of a visitor.
        if (!isSameOriginRequest(c.req.raw)) {
            await discardRequestBody(c.req.raw, MCP_MAX_BYTES);
            return c.json({ error: 'A page on another site cannot use this server.', code: 'COSSACK_CROSS_SITE_REQUEST' }, 403);
        }
        if (authorize !== true && await authorize({ c }) !== true) {
            await discardRequestBody(c.req.raw, MCP_MAX_BYTES);
            const known = c.req.header('authorization') !== undefined;
            return c.json({ error: known ? 'Forbidden' : 'Send a token: Authorization: Bearer <token>.', code: known ? 'COSSACK_AUTH_FORBIDDEN' : 'COSSACK_AUTH_UNAUTHENTICATED' },
                known ? 403 : 401, known ? {} : { 'WWW-Authenticate': `Bearer realm="${name.replace(/[^\w .-]/g, '')}"` });
        }
        return handleMcp(c.req.raw, {
            name, version, ...(instructions ? { instructions } : {}), context: { c }, toolError: visibleError,
            tools: (await allowedTools(c, tools)).map(([tool]) => listed[tool]!),
            onError: (error, tool) => reportToolFailure(c, tool, error),
        });
    };
}

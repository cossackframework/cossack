import { Hono } from 'hono';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { ActionValidationError, ClientVisibleError, input } from '@cossackframework/core';
import { bearerToken, defineMcp, defineTool, modelTools } from '../src/mcp';

const tasks: string[] = [];
const tools = {
  list_tasks: defineTool({ description: 'Lists the tasks.', readOnly: true, run: () => ({ tasks }) }),
  add_task: defineTool({
    description: 'Adds a task.', destructive: false,
    input: input.object({
      title: input.string({ minLength: 2 }).describe('What to do'),
      due: input.date({ coerce: true }).optional(),
      kind: input.enum(['home', 'work']).nullable().optional(),
    }),
    run: ({ input, c }) => {
      expectTypeOf(input).toEqualTypeOf<{ title: string } & { due?: Date; kind?: 'home' | 'work' | null }>();
      if (input.title === 'full') throw new ClientVisibleError('The list is full.');
      if (input.title === 'field') throw new ActionValidationError({ title: 'Choose another title.' });
      if (input.title === 'crash') throw new Error('secret');
      tasks.push(input.title);
      return { count: tasks.length, due: input.due instanceof Date, path: c.req.path };
    },
  }),
  clear: defineTool({ description: 'Deletes all tasks.', authorize: ({ c }) => c.req.header('authorization') === 'Bearer admin', run: () => { tasks.length = 0; } }),
};
const server = defineMcp({
  name: 'tasks',
  instructions: 'List before you add.',
  authorize: ({ c }) => c.req.header('authorization') === 'Bearer ada' || c.req.header('authorization') === 'Bearer admin',
  tools,
});
const app = new Hono().all('/api/mcp', server);
const send = async (method: string, params?: unknown, headers: Record<string, string> = { authorization: 'Bearer ada' }) => {
  const response = await app.request('http://app.test/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: response.status, headers: response.headers, body: await response.json() as any };
};
const call = async (name: string, args?: unknown, headers?: Record<string, string>) => (await send('tools/call', { name, arguments: args }, headers)).body;

describe('defineMcp()', () => {
  it('describes the tools with JSON Schema', async () => {
    const { result } = (await send('tools/list')).body;
    expect(result.tools).toEqual([
      { name: 'list_tasks', description: 'Lists the tasks.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } },
      { name: 'add_task', description: 'Adds a task.', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        inputSchema: { type: 'object', additionalProperties: false, required: ['title'], properties: {
          title: { type: 'string', minLength: 2, description: 'What to do' }, due: { type: 'string', format: 'date-time' },
          kind: { anyOf: [{ type: 'string', enum: ['home', 'work'] }, { type: 'null' }] },
        } } },
    ]);
    expect((await send('initialize', { protocolVersion: '2025-11-25' })).body.result).toMatchObject({ serverInfo: { name: 'tasks' }, instructions: 'List before you add.' });
  });

  it('gives a tool parsed input and returns its answer', async () => {
    expect((await call('add_task', { title: 'Write', due: '2027-01-01T00:00:00.000Z' })).result).toMatchObject({ isError: false, structuredContent: { count: 1, due: true, path: '/api/mcp' } });
    expect((await call('list_tasks')).result.structuredContent).toEqual({ tasks: ['Write'] });
  });

  it('tells the agent what is wrong, and hides other errors', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call('add_task', { title: 'x' })).result).toMatchObject({ isError: true, content: [{ text: 'Invalid input. title: Minimum length is 2 characters' }] });
    expect((await call('add_task', { title: 'full' })).result).toMatchObject({ isError: true, content: [{ text: 'The list is full.' }] });
    expect((await call('add_task', { title: 'field' })).result.structuredContent).toEqual({ fieldErrors: { title: 'Choose another title.' } });
    expect(log).not.toHaveBeenCalled();
    const crashed = await call('add_task', { title: 'crash' });
    expect(crashed.error.message).toBe('The tool failed.');
    expect(JSON.stringify(crashed)).not.toContain('secret');
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'COSSACK_TOOL_FAILED', action: 'add_task' }));
    log.mockRestore();
  });

  it('refuses strangers, other sites and tools of other people', async () => {
    const anonymous = await send('tools/list', undefined, {});
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('www-authenticate')).toBe('Bearer realm="tasks"');
    expect((await send('tools/list', undefined, { authorization: 'Bearer eve' })).status).toBe(403);
    expect((await send('tools/list', undefined, { authorization: 'Bearer ada', origin: 'https://evil.test' })).status).toBe(403);
    expect((await call('clear')).error.message).toBe('Unknown tool clear.');
    expect((await call('clear', {}, { authorization: 'Bearer admin' })).result.structuredContent).toEqual({ ok: true });
  });

  it('names the mistake in a definition', () => {
    const tools = { a: defineTool({ description: '', input: input.object({ when: input.date() }), run: () => 1 }) };
    expect(() => defineMcp({ name: 'x', authorize: true, tools })).toThrow('The input of the tool a has no JSON Schema. when: [Cossack] JSON has no value for this input.');
    expect(() => defineMcp({ name: 'x', tools: {} } as never)).toThrow('needs authorize');
    expect(() => defineMcp({ name: 'x', authorize: true, tools: { 'a b': defineTool({ description: '', run: () => 1 }) } })).toThrow("The tool name 'a b'");
    expect(() => defineMcp({ name: 'x', authorize: true, tools: { a: defineTool({ description: '', input: input.string(), run: () => 1 }) } })).toThrow('must be an object');
  });
});

describe('modelTools()', () => {
  const chat = async (authorization: string, use: (tools: Awaited<ReturnType<typeof modelTools>>) => unknown) => {
    let result: unknown;
    await new Hono().get('/', async c => { result = await use(await modelTools(c, tools)); return c.text(''); }).request('/', { headers: { authorization } });
    return result;
  };

  it('gives the tools of this visitor with the schema and the answer as text', async () => {
    expect(await chat('Bearer ada', list => list.map(tool => tool.name))).toEqual(['list_tasks', 'add_task']);
    expect(await chat('Bearer admin', list => list.map(tool => tool.name))).toContain('clear');
    expect(await chat('Bearer ada', list => list[1]!.inputSchema)).toMatchObject({ type: 'object', required: ['title'] });
    tasks.length = 0;
    expect(await chat('Bearer ada', list => list[1]!.run({ title: 'Read' }))).toBe('{"count":1,"due":false,"path":"/"}');
    expect(await chat('Bearer admin', list => list[2]!.run({}))).toBe('{"ok":true}');
  });

  it('throws only what the model may read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await chat('Bearer ada', async list => {
      await expect(list[1]!.run({ title: 'x' })).rejects.toThrow('Invalid input. title: Minimum length is 2 characters');
      await expect(list[1]!.run({ title: 'full' })).rejects.toThrow('The list is full.');
      expect(log).not.toHaveBeenCalled();
      await expect(list[1]!.run({ title: 'crash' })).rejects.toThrow(/^The tool failed\.$/);
    });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'COSSACK_TOOL_FAILED', action: 'add_task' }));
    log.mockRestore();
  });
});

describe('bearerToken()', () => {
  it('allows only the token, and nobody without a token on the server', async () => {
    const status = async (expected: string | undefined, authorization?: string) =>
      (await new Hono().get('/', async c => c.text('', await bearerToken(() => expected)({ c }) ? 200 : 401)).request('/', { headers: authorization ? { authorization } : {} })).status;
    expect(await status('secret', 'Bearer secret')).toBe(200);
    expect(await status('secret', 'bearer secret')).toBe(200);
    for (const wrong of ['Bearer secre', 'Bearer secrets', 'Basic secret', 'secret', undefined]) expect(await status('secret', wrong)).toBe(401);
    for (const missing of ['', undefined]) for (const sent of ['Bearer ', 'Bearer undefined', undefined]) expect(await status(missing, sent)).toBe(401);
  });
});

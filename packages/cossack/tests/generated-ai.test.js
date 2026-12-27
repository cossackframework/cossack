import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { chromium, expect as browserExpect } from '@playwright/test';
import { afterEach, expect, it } from 'vitest';
import { productionServer, sharedApps, typecheck, vite } from './fixtures/generated-app.js';

const project = sharedApps();
const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

/** Answers like the Messages API: first a call of `current_time`, then a text with the result of the tool. */
async function modelApi() {
  const requests = [];
  const state = { status: 200, requests, hold: undefined };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const message = JSON.parse(body);
    requests.push({ url: request.url, key: request.headers.authorization, beta: request.headers['anthropic-beta'], body: message });
    if (state.status !== 200) {
      response.writeHead(state.status, { 'content-type': 'application/json', 'x-should-retry': 'false' });
      return response.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'private upstream text' } }));
    }
    const result = message.messages.at(-1).content?.[0]?.type === 'tool_result' ? message.messages.at(-1).content[0] : undefined;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = event => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    send({ type: 'message_start', message: { id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: message.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    if (!result) {
      send({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'current_time', input: {} } });
      send({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"timeZone":"Asia/Tokyo"}' } });
    } else {
      send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'In Tokyo: ' } });
      await state.hold;
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: JSON.stringify(result.content) } });
    }
    send({ type: 'content_block_stop', index: 0 });
    send({ type: 'message_delta', delta: { stop_reason: result ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } });
    send({ type: 'message_stop' });
    response.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return Object.assign(state, { origin: `http://127.0.0.1:${server.address().port}` });
}

async function checkMcp(origin, token, log) {
  const mcp = (method, params, authorization = `Bearer ${token}`) => fetch(`${origin}/api/mcp`, { method: 'POST',
    headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  expect((await mcp('tools/list', {}, '')).status, log()).toBe(401);
  expect((await mcp('tools/list', {}, 'Bearer wrong')).status).toBe(403);
  const listed = await mcp('tools/list');
  expect(listed.status).toBe(200);
  expect((await listed.json()).result.tools).toMatchObject([{ name: 'current_time', annotations: { readOnlyHint: true }, inputSchema: { properties: { timeZone: { type: 'string', description: expect.stringContaining('IANA') } } } }]);
  expect((await (await mcp('tools/call', { name: 'current_time', arguments: { timeZone: 'Asia/Tokyo' } })).json()).result.structuredContent.time).toMatch(/GMT\+9|JST/);
  expect((await (await mcp('tools/call', { name: 'current_time', arguments: { timeZone: 'Mars' } })).json()).result).toMatchObject({ isError: true, content: [{ text: 'Mars is not a time zone.' }] });
}

it('answers in the browser with the tools of a Node application', async () => {
  const root = await project('node', ['ai', 'turnstile']);
  await typecheck(root, 'node ai');
  await vite(root, []);
  const api = await modelApi();
  const server = await productionServer(root, { APP_SECRET: 'a'.repeat(43), ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: api.origin, MCP_TOKEN: 'agent-token',
    TURNSTILE_SITE_KEY: 'x', TURNSTILE_SECRET_KEY: 'x', TURNSTILE_HOSTNAME: 'localhost' });
  cleanup.push(() => server.close());
  await checkMcp(server.origin, 'agent-token', server.diagnostics);

  const clientCode = (await Promise.all((await fs.readdir(path.join(root, 'dist/client/assets'))).filter(name => name.endsWith('.js')).map(name => fs.readFile(path.join(root, 'dist/client/assets', name), 'utf8')))).join('\n');
  expect(clientCode).not.toMatch(/anthropic|claude-|current_time/i);

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`${server.origin}/assistant`, { waitUntil: 'networkidle' });
  const message = page.getByLabel('Message', { exact: true });
  const conversation = page.locator('#assistant-messages');
  let release;
  api.hold = new Promise(resolve => { release = resolve; });
  await message.fill('What time is it in Tokyo?');
  await message.press('Enter');
  await browserExpect(conversation).toContainText('In Tokyo:');
  await browserExpect(conversation).not.toContainText('GMT+9');
  await browserExpect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  release();
  await browserExpect(conversation).toContainText('GMT+9');
  await browserExpect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await browserExpect(message).toHaveValue('');
  expect(api.requests).toHaveLength(2);
  expect(api.requests[0]).toMatchObject({ key: 'Bearer test-key', body: { model: 'claude-opus-5-6', stream: true, fallbacks: 'default', messages: [{ role: 'user', content: 'What time is it in Tokyo?' }],
    tools: [{ name: 'current_time', input_schema: { type: 'object', additionalProperties: false } }] } });
  expect(api.requests[0].beta).toContain('server-side-fallback-2026-07-01');

  api.hold = new Promise(() => {});
  await message.fill('And now?');
  await page.getByRole('button', { name: 'Send' }).click();
  await browserExpect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await browserExpect(conversation.getByText('In Tokyo:')).toHaveCount(2);
  await page.getByRole('button', { name: 'Stop' }).click();
  await browserExpect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await browserExpect(page.getByRole('alert')).toHaveText('');
  expect(api.requests[2].body.messages.map(entry => entry.role)).toEqual(['user', 'assistant', 'user']);

  api.status = 529;
  await message.fill('Once more');
  await message.press('Enter');
  await browserExpect(page.getByRole('alert')).toHaveText('The assistant is busy. Try again in a minute.', { timeout: 20_000 });
  await browserExpect(message).toHaveValue('Once more');
}, 120_000);

it('serves the page and the tools of a Cloudflare application with sign-in', async () => {
  const root = await project('cloudflare', ['ai', 'auth'], { database: 'd1' });
  await typecheck(root, 'cloudflare ai');
  await vite(root, []);
  const token = /^MCP_TOKEN=(.+)$/m.exec(await fs.readFile(path.join(root, '.dev.vars'), 'utf8'))[1];
  const child = spawn(process.execPath, [path.join(root, 'node_modules/cossack/bin/cossack.js'), 'dev', '--port', '0'],
    { cwd: root, env: { ...process.env, VITEST: '', NODE_ENV: '', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
  cleanup.push(() => new Promise(resolve => { child.once('close', resolve); child.kill('SIGTERM'); }));
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  const file = path.join(root, '.cossack/dev/server.json');
  await expect.poll(() => { if (child.exitCode !== null) throw new Error(output); return fs.access(file).then(() => true, () => false); }, { timeout: 60_000 }).toBe(true);
  const { url: origin } = JSON.parse(await fs.readFile(file, 'utf8'));
  await checkMcp(origin, token, () => output);
  const page = await fetch(new URL('/assistant', origin));
  expect(page.status, output).toBe(200);
  expect(await page.text()).toContain('to use the assistant.');
}, 150_000);

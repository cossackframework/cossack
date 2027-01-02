// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { describeFailure, logRuntimeFailure } from '../src/shared/server-diagnostics';

afterEach(() => vi.restoreAllMocks());

class QueryError extends Error { code = 'QUERY_FAILED'; }
// The runtime can write the stack at its first read, so read it before the message changes.
const changed = (message: unknown) => { const error = new Error(hostile); void error.stack; return Object.assign(error, { message }); };
const hostile = 'PRIVATE_SECRET=1\nPRIVATE_LINE\n    at PRIVATE_FRAME (/PRIVATE_PATH.js:1:2)\n    at PRIVATE_TAIL (/PRIVATE_TAIL.js:3:4)';

it('keeps the class, the code and the frames, and drops a message with newlines and lines like frames', () => {
  const { error, causes } = describeFailure(new QueryError(hostile));
  expect(error).toMatchObject({ name: 'QueryError', code: 'QUERY_FAILED' });
  const lines = error!.stack!.split('\n');
  expect(lines[0]).toMatch(/^at .*failure-details\.test\.ts:\d+:\d+\)?$/);
  expect(lines.length).toBeLessThanOrEqual(10);
  expect(lines.every(line => line.startsWith('at '))).toBe(true);
  expect(causes).toBeUndefined();
  expect(JSON.stringify(error)).not.toContain('PRIVATE_');
});

it.each([['COSSACK_ENV_MISSING', 'variableName'], ['COSSACK_BINDING_MISSING', 'bindingName']])('names the setting of %s', (code, property) => {
  expect(describeFailure(Object.assign(new Error(hostile), { code, [property]: 'SEARCH_URL' })).error).toMatchObject({ code, setting: 'SEARCH_URL' });
  expect(describeFailure(Object.assign(new Error(hostile), { code, [property]: 'not a name' })).error).not.toHaveProperty('setting');
  expect(describeFailure(Object.assign(new Error(hostile), { code: 'OTHER', [property]: 'SEARCH_URL' })).error).not.toHaveProperty('setting');
});

it('describes at most three causes, and stops at a cycle', () => {
  const deep = [5, 4, 3, 2, 1].reduce<Error | undefined>((cause, depth) => new QueryError(`${hostile} ${depth}`, { cause }), undefined);
  const details = describeFailure(deep);
  expect(details.causes).toHaveLength(3);
  expect(details.causes!.every(cause => cause.name === 'QueryError' && cause.stack)).toBe(true);
  expect(JSON.stringify(details)).not.toContain('PRIVATE_');

  const loop = new Error('PRIVATE_LOOP');
  loop.cause = loop;
  expect(describeFailure(loop).causes).toBeUndefined();
  expect(describeFailure(new Error('x', { cause: 'PRIVATE_TEXT' })).causes).toEqual([{ name: 'string' }]);
});

it.each([
  ['a message replaced later', () => changed('other')],
  ['a message cleared later', () => changed('')],
  ['a message cut later', () => changed('PRIVATE_SECRET')],
  ['a message that only a frame contains', () => changed('failure-details')],
  ['a message that is no text', () => changed({ text: hostile })],
])('omits the stack for %s', (_name, create) => {
  expect(describeFailure(create())).toEqual({ error: { name: 'Error' } });
});

it('keeps the frames of an error without a message', () => {
  expect(describeFailure(new Error()).error!.stack).toMatch(/^at .*failure-details\.test\.ts:\d+:\d+/);
});

it('removes query strings and text that is not a frame', () => {
  const error = new Error('PRIVATE_MESSAGE');
  error.stack = ['Error: PRIVATE_MESSAGE', '    at load (file:///app/page.js?token=PRIVATE_A:b?c=1:10:5)',
    '    at https://example.com/a.js?PRIVATE_B:1:2', '    at PRIVATE_TEXT', '    at Array.map (<anonymous>)',
    '    at async Promise.all (index 0)', '    at Page.#save (/app/save.js:7:8)', 'Caused by: PRIVATE_CAUSE', '    at PRIVATE_AFTER (/a.js:1:1)'].join('\n');
  expect(describeFailure(error).error!.stack!.split('\n')).toEqual(['at load (file:///app/page.js:10:5)', 'at https://example.com/a.js:1:2',
    'at Array.map (<anonymous>)', 'at async Promise.all (index 0)', 'at Page.#save (/app/save.js:7:8)']);
  error.stack = 'Error: PRIVATE_MESSAGE\n' + '    at f (/a.js:1:1)\n'.repeat(50);
  expect(describeFailure(error).error!.stack!.split('\n')).toHaveLength(10);
});

it('accepts only codes and names that are identifiers, and survives getters that throw', () => {
  for (const code of ['private value', 'ab', 'lower_case', 'A'.repeat(65), 23505]) {
    expect(describeFailure(Object.assign(new Error('x'), { code })).error).not.toHaveProperty('code');
  }
  const broken = { get stack() { throw new Error('PRIVATE'); }, get code() { throw new Error('PRIVATE'); }, get cause() { throw new Error('PRIVATE'); }, constructor: { name: 'PRIVATE name' } };
  expect(describeFailure(broken)).toEqual({ error: { name: 'Error' } });
  expect(describeFailure('PRIVATE_TEXT')).toEqual({ error: { name: 'string' } });
  expect(describeFailure(null)).toEqual({ error: { name: 'null' } });
  expect(describeFailure(undefined)).toEqual({});
});

it('adds the details to a runtime failure line', () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  logRuntimeFailure({ runtime: 'node' }, 'dispatch', 'COSSACK_RUNTIME_FAILED', new QueryError(hostile, { cause: new TypeError(hostile) }));
  expect(logged.mock.calls[0][0]).toMatchObject({ event: 'cossack.runtime.failure', code: 'COSSACK_RUNTIME_FAILED',
    error: { name: 'QueryError', code: 'QUERY_FAILED', stack: expect.stringMatching(/^at /) }, causes: [{ name: 'TypeError', stack: expect.stringMatching(/^at /) }] });
  expect(JSON.stringify(logged.mock.calls)).not.toContain('PRIVATE_');
});

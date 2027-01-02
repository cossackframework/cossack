// @vitest-environment node
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseSync } from 'vite';
import { findEndpointMistake, inspectApiContractsFromAst, isHttpHandlerModule } from '../src/page-inspection';
import { cossackSecurityPlugin } from '../src/vite-security-plugin';

const IMPORT = "import { defineApi } from '@cossackframework/framework/api';";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it.each([
    `import {defineApi as endpoint} from '@cossackframework/framework/api'; export const POST = endpoint({input:{body:privateSchema},output:privateOutput,authorize:privateGuard,handler:privateHandler});`,
    `import * as api from '@cossackframework/framework/api'; const definition={input:{body:privateSchema},output:privateOutput,authorize:privateGuard,handler:privateHandler}; const handler=api.defineApi(definition); export {handler as POST};`,
    `import {defineApi} from '@cossackframework/framework/api'; const make=defineApi; const handler=make({input:{body:privateSchema},output:privateOutput,authorize:privateGuard,handler:privateHandler}); const alias=handler; export const POST=(alias satisfies unknown);`,
    `import {defineApi} from '@cossackframework/framework/api'; import {RateLimit} from '@cossackframework/core'; const limited=RateLimit({max:3},defineApi({input:{body:privateSchema},output:privateOutput,authorize:privateGuard,handler:privateHandler})); export {limited as POST};`,
])('resolves API factory aliases without evaluating contracts (%#)', async source => {
    expect(await isHttpHandlerModule(source)).toBe(true);
    const facts = await inspectApiContractsFromAst(source, '/src/pages/api/save.ts');
    expect(facts.status).toBe('resolved'); expect(facts.methods).toEqual([expect.objectContaining({ method: 'POST', declaration: 'defineApi',
        inputLocations: ['body'], output: 'json', authorization: 'declared', source: { file: '/src/pages/api/save.ts', line: 1 } })]);
});

it('models named export aliases', async () => {
    const source = `import {defineApi as api} from '@cossackframework/framework/api';
        const get=api({handler: () => new Response()}); export {get as GET};
        export const POST=api({input:{params:p,query:q},output:o,handler:save});`;
    const named = await inspectApiContractsFromAst(source);
    expect(named.methods).toEqual([expect.objectContaining({ method: 'GET', declaration: 'defineApi', inputLocations: [], output: 'response', authorization: 'none' }),
        expect.objectContaining({ method: 'POST', inputLocations: ['params', 'query'], output: 'json' })]);
});

it.each(['privateDefinition', '{...privateDefinition}', '{input:privateInput,handler:save}', '{input:{...privateInput},handler:save}'])('reports dynamic contract details as unknown (%s)', async definition => {
    const source = `import {defineApi} from '@cossackframework/framework/api'; export const POST=defineApi(${definition});`;
    expect(await isHttpHandlerModule(source)).toBe(true);
    const facts = await inspectApiContractsFromAst(source);
    expect(facts.methods[0]).toMatchObject({ declaration: 'defineApi', inputLocations: null, reason: expect.stringContaining('unknown') });
});

it.each([
    `import type {defineApi} from '@cossackframework/framework/api'; export default defineApi({handler:save});`,
    `import {type defineApi} from '@cossackframework/framework/api'; export default defineApi({handler:save});`,
    `import {defineApi} from 'another-library'; export default defineApi({handler:save});`,
    `function defineApi(x){return x;} export default defineApi({handler:save});`,
    `import {defineApi} from '@cossackframework/framework/api'; export default class Component {}`,
])('does not invent declarations for foreign factories or type imports (%#)', async source => {
    expect(await isHttpHandlerModule(source)).toBe(false);
    expect((await inspectApiContractsFromAst(source)).status).toBe('unknown');
});

it('keeps named handlers with exported helper classes and ignores type-only HTTP names', async () => {
    expect(await isHttpHandlerModule('export class Helper {} export const GET = (c) => c.text("ok");')).toBe(true);
    expect(await isHttpHandlerModule('import { defineMcp } from "@cossackframework/framework/mcp"; export default defineMcp({ name: "x", authorize: true, tools: {} });')).toBe(true);
    expect(await isHttpHandlerModule('import * as core from "@cossackframework/core"; const all = core.RateLimit((c) => c.text("ok")); export { all as default };')).toBe(true);
    expect(await isHttpHandlerModule('import { defineMcp } from "./mine"; export default defineMcp({});')).toBe(false);
    expect(await isHttpHandlerModule('export type GET = string; export interface POST {}')).toBe(false);
});

it.each([
    ['export default c => c.text("x");', 'as default'],
    ['async function handler(c) {} export { handler as default };', 'as default'],
    [`${IMPORT} export default defineApi({ handler });`, 'as default'],
    ['export async function POST(c) {}', 'POST is a plain function'],
    ['const save = c => c.text("x"); export { save as PUT };', 'PUT is a plain function'],
    ['import { RateLimit } from "@cossackframework/core"; export const GET = RateLimit({ max: 1 }, c => c.text("x"));', 'GET is a plain function'],
    ['import { Cossack as Base } from "@cossackframework/core"; export default class Feed extends Base { init() {} }', 'Feed has no render()'],
])('finds a route file that the router refuses: %s', (source, message) => {
    expect(findEndpointMistake(parseSync('page.ts', source).program)?.message).toContain(message);
});

it.each([
    `${IMPORT} export const GET = defineApi({ handler });`,
    'import { cmsRead } from "@/cms"; export const GET = cmsRead(() => 1); export const POST = auth.createLoginHandler({});',
    'export { GET } from "./other";',
    'import { Cossack } from "@cossackframework/core"; export default class Home extends Cossack { render() {} }',
    'import { Cossack } from "@cossackframework/core"; export default class Home extends Cossack { render = () => 1; }',
    'import { Base } from "./base"; export default class Home extends Base { init() {} }',
    'export const load = () => 1; export type GET = string;',
])('leaves a route file to the router that its source does not decide: %s', source => {
    expect(findEndpointMistake(parseSync('page.ts', source).program)).toBeNull();
});

it('keeps mutable named exports server-only without asserting their initial contract', async () => {
    const source = `import {defineApi} from '@cossackframework/framework/api';
        export let POST=defineApi({input:{body:schema},output:schema,handler:save}); POST=otherHandler;`;
    expect(await isHttpHandlerModule(source)).toBe(true);
    expect((await inspectApiContractsFromAst(source)).methods[0]).toMatchObject({ declaration: 'unknown', inputLocations: null,
        output: 'unknown', authorization: 'unknown' });
});

it('strips API factories and all private initializers before the client dependency graph loads', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cossack-api-security-')); roots.push(root);
    const directory = join(root, 'src/pages/(private)/api'); mkdirSync(directory, { recursive: true });
    const file = join(directory, 'save.ts');
    const source = `import * as api from '@cossackframework/framework/api';
        import {schema} from './private-schema'; import {connect} from 'node:net';
        const privateKey='private-api-key'; const dependency=connect(privateKey);
        const handler=api.defineApi({input:{body:schema},output:schema,handler:()=>dependency}); export {handler as GET};`;
    writeFileSync(file, source);
    const plugin = cossackSecurityPlugin();
    const stub = await (plugin.load as Function).call({ environment: { name: 'client' } }, file + '?import');
    expect(stub).toContain('as "GET"');
    for (const privateText of ['private-api-key', 'private-schema', 'node:net', 'defineApi']) expect(stub).not.toContain(privateText);
    expect(await (plugin.load as Function).call({ environment: { name: 'ssr' } }, file)).toBeUndefined();
});

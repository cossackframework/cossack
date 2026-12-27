// @vitest-environment node
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import * as v from 'valibot';
import { enforceActionInput } from '../src/shared/action-input';
import { Server } from '../src/shared/decorators';
import { ActionValidationError, fieldErrorsOf } from '../src/shared/errors';
import { input } from '../src/shared/input-schema';
import { isSchema, parseInput, validate, validateSync, type InputOf, type RawInputOf, type Schema, type StandardSchemaV1 } from '../src/shared/standard-schema';

const zod = z.object({
    email: z.email('Bad email.'),
    age: z.coerce.number<string | number>().min(18, 'Too young.'),
    items: z.array(z.object({ name: z.string().min(1, 'Name it.') })),
});
const valibot = v.object({
    email: v.pipe(v.string(), v.email('Bad email.')),
    age: v.pipe(v.union([v.string(), v.number()]), v.toNumber(), v.minValue(18, 'Too young.')),
    items: v.array(v.object({ name: v.pipe(v.string(), v.minLength(1, 'Name it.')) })),
});
const own = input.object({
    email: input.string({ email: true, message: 'Bad email.' }),
    age: input.number({ coerce: true, min: 18, message: 'Too young.' }),
    items: input.array(input.object({ name: input.string({ minLength: 1, message: 'Name it.' }) })),
});

describe.each<[string, Schema]>([['zod', zod], ['valibot', valibot], ['input', own]])('%s', (_name, schema) => {
    class Actions { @Server({ input: schema }) save(value: unknown) { return value; } }
    const good = { email: 'ada@example.com', age: '21', items: [{ name: 'a' }] };
    const bad = { email: 'x', age: '3', items: [{ name: 'a' }, { name: '' }] };
    const errors = { email: 'Bad email.', age: 'Too young.', 'items.1.name': 'Name it.' };

    it('gives the same data and the same error shape', async () => {
        expect(isSchema(schema)).toBe(true);
        expect(await validate(schema, good)).toEqual({ valid: true, data: { ...good, age: 21 } });
        expect(await validate(schema, bad)).toEqual({ valid: false, errors });
        expect(validateSync(schema, bad)).toEqual({ valid: false, errors });
    });

    it('checks the input of a server method', async () => {
        expect(await enforceActionInput(Actions, 'save', [good])).toEqual([{ ...good, age: 21 }]);
        const failure = await enforceActionInput(Actions, 'save', [bad]).catch(error => error);
        expect(failure).toBeInstanceOf(ActionValidationError);
        expect(fieldErrorsOf(failure)).toEqual(errors);
    });

    it('works inside input.object(), input.array() and input.args()', async () => {
        class Mixed { @Server({ input: input.args(input.string(), schema) }) save(id: string, value: unknown) { return [id, value]; } }
        expect(await enforceActionInput(Mixed, 'save', ['1', good])).toEqual(['1', { ...good, age: 21 }]);
        expect(await enforceActionInput(Mixed, 'save', ['1', bad]).catch(fieldErrorsOf))
            .toEqual({ '1.email': 'Bad email.', '1.age': 'Too young.', '1.items.1.name': 'Name it.' });
        expect(await validate(input.object({ people: input.array(schema) }), { people: [good, bad] }))
            .toEqual({ valid: false, errors: { 'people.1.email': 'Bad email.', 'people.1.age': 'Too young.', 'people.1.items.1.name': 'Name it.' } });
    });
});

it('gives the types before and after the check', () => {
    type Expected = { email: string; age: number; items: { name: string }[] };
    expectTypeOf<InputOf<typeof zod>>().toEqualTypeOf<Expected>();
    expectTypeOf<InputOf<typeof valibot>>().toEqualTypeOf<Expected>();
    expectTypeOf<InputOf<typeof own>['age']>().toEqualTypeOf<number>();
    expectTypeOf<RawInputOf<typeof zod>['age']>().toEqualTypeOf<string | number>();
    expectTypeOf<RawInputOf<typeof own>['age']>().toEqualTypeOf<string | number>();
    class Typed {
        @Server({ input: zod }) save(value: z.output<typeof zod>) { return value; }
        // @ts-expect-error The method takes another type than the schema gives.
        @Server({ input: zod }) wrong(value: { email: number }) { return value; }
    }
    expect(Typed).toBeTypeOf('function');
});

it('accepts a schema that is a function', async () => {
    const schema = Object.assign(() => {}, { '~standard': { version: 1, vendor: 'callable', validate: (value: unknown) => ({ value }) } }) as unknown as StandardSchemaV1<string>;
    expect(isSchema(schema)).toBe(true);
    expect(await parseInput(schema, 'x')).toBe('x');
});

it('waits for an asynchronous schema, and refuses it where it cannot wait', async () => {
    const schema = z.string().refine(async value => value === 'free', 'Taken.');
    expect(await validate(schema, 'used')).toEqual({ valid: false, errors: { _: 'Taken.' } });
    expect(await validate(input.object({ name: schema }), { name: 'used' })).toEqual({ valid: false, errors: { name: 'Taken.' } });
    const own = input.string().refine(async () => true);
    expect(() => validateSync(own, 'x')).toThrow(/must be synchronous/);
});

it('reads path segments, keeps the first message of a path and bounds the count', async () => {
    const issues: StandardSchemaV1.Issue[] = [{ message: 'first', path: [{ key: 'a' }, 0] }, { message: 'second', path: ['a', '0'] }, { message: 'root' },
        ...Array.from({ length: 300 }, (_, index) => ({ message: 'x', path: ['many', index] }))];
    const schema: StandardSchemaV1<string> = { '~standard': { version: 1, vendor: 'test', validate: () => ({ issues }) } };
    const result = await validate(schema, null);
    expect(result.errors).toMatchObject({ 'a.0': 'first', _: 'root' });
    expect(Object.keys(result.errors!)).toHaveLength(128);
});

it('does not use __proto__ of an error path as a prototype', async () => {
    const schema: StandardSchemaV1<string> = { '~standard': { version: 1, vendor: 'test', validate: () => ({ issues: [{ message: 'x', path: ['__proto__'] }] }) } };
    const { errors } = await validate(schema, null);
    expect(Object.keys(errors!)).toEqual(['__proto__']);
    expect(({} as any).x).toBeUndefined();
});

it('refuses a value that is not a schema', async () => {
    for (const value of [undefined, null, {}, { parse() {} }, { '~standard': { version: 2, validate() {} } }]) {
        expect(isSchema(value)).toBe(false);
        await expect(validate(value as never, 1)).rejects.toThrow(/Standard Schema/);
    }
});

it('reads field errors only from a validation failure', () => {
    expect(fieldErrorsOf({ code: 'COSSACK_VALIDATION_FAILED', fieldErrors: { a: 'x', b: { c: 'y' } } })).toEqual({ a: 'x' });
    for (const error of [undefined, 'x', new Error('x'), { fieldErrors: { a: 'x' } }]) expect(fieldErrorsOf(error)).toBeUndefined();
});

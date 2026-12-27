import { isUploadStream, type UploadStream } from './upload-stream';
import { isSchema, parseInput, type InputOf, type InputParseOptions, type RawInputOf, type Schema, type StandardSchemaV1 } from './standard-schema';

const INVALID = Symbol('invalid-input');
const FIELD = /^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WEB_URL = /^https?:\/\/.+/;
const MAX_ITEMS = 1024;
const MAX_NODES = 4096;
const MAX_DEPTH = 32;
const MAX_ERRORS = 128;
const TEXT_RULES = ['required', 'minLength', 'maxLength', 'pattern', 'email', 'url', 'message'];
const NUMBER_RULES = ['min', 'max', 'message'];

/** A function runs at each check, so it can translate: `() => __('Enter a name.')`. */
export type RuleMessage = string | (() => string);
export interface TextRules {
    /** `true` refuses blank text. `false` accepts an empty string without the other rules. */
    required?: boolean;
    minLength?: number;
    maxLength?: number;
    pattern?: RegExp;
    email?: boolean;
    /** An http or https address. */
    url?: boolean;
    /** Replaces the message of each rule. */
    message?: RuleMessage;
}
export interface NumberRules {
    min?: number;
    max?: number;
    message?: RuleMessage;
}
export interface RefineOptions {
    message?: RuleMessage;
    /** The field that shows the error, such as `confirm`. Default: the value itself. */
    path?: string;
}

/** A schema from `input`. It works wherever a Standard Schema validator works. */
export interface InputSchema<Output = unknown, Raw = Output> extends StandardSchemaV1<Raw, Output> {
    /** Returns the parsed data, or throws an `ActionValidationError`. */
    parse(value: unknown, options?: InputParseOptions): Promise<Output>;
    /** Allows `undefined`. A number or date with `coerce` then also takes an empty field. */
    optional(): InputSchema<Output | undefined, Raw | undefined>;
    nullable(): InputSchema<Output | null, Raw | null>;
    /** Says what the value is. An agent that calls an MCP tool reads it. */
    describe(description: string): InputSchema<Output, Raw>;
    /** Your own check. Return `false` for an error. */
    refine(check: (value: Output, options: InputParseOptions) => boolean | Promise<boolean>, options?: RuleMessage | RefineOptions): InputSchema<Output, Raw>;
}
/** The JSON Schema of a value, as `defineMcp()` sends it to an agent. */
export type JsonSchemaObject = { [keyword: string]: unknown };
declare const ARGS_BRAND: unique symbol;
export interface ArgsSchema<Output extends unknown[] = unknown[], Raw extends unknown[] = Output> extends InputSchema<Output, Raw> {
    readonly [ARGS_BRAND]: true;
}
type ArgsOutput<S extends readonly Schema[]> = { -readonly [K in keyof S]: InputOf<S[K]> };
type ArgsRaw<S extends readonly Schema[]> = { -readonly [K in keyof S]: RawInputOf<S[K]> };
type Shape = Record<string, Schema>;
type OptionalKeys<S extends Shape> = { [K in keyof S]: undefined extends InputOf<S[K]> ? K : never }[keyof S];
type ObjectOutput<S extends Shape> = { [K in Exclude<keyof S, OptionalKeys<S>>]: InputOf<S[K]> }
    & { [K in OptionalKeys<S>]?: Exclude<InputOf<S[K]>, undefined> };
type ObjectRaw<S extends Shape> = { [K in Exclude<keyof S, OptionalKeys<S>>]: RawInputOf<S[K]> }
    & { [K in OptionalKeys<S>]?: Exclude<RawInputOf<S[K]>, undefined> };
interface State { nodes: number; issues: StandardSchemaV1.Issue[]; ancestors: Set<object>; signal?: AbortSignal; }
type Path = readonly string[];
type Reader = (value: unknown, state: State, path: Path, depth: number) => unknown;
const readers = new WeakMap<object, Reader>();
interface JsonShape { json?: () => JsonSchemaObject; optional?: boolean }
const shapes = new WeakMap<object, JsonShape>();

function fieldName(value: string): boolean {
    return FIELD.test(value) && !['_', '__proto__', 'prototype', 'constructor'].includes(value);
}
function configuration(problem: string): never { throw new TypeError(`[Cossack] Wrong input schema: ${problem}`); }
const shown = (value: unknown) => { try { return JSON.stringify(value) ?? String(value); } catch { return typeof value; } };
function optionsRecord(raw: unknown, keys: readonly string[]): Record<string, unknown> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) configuration('the options must be a plain object.');
    const result: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(raw)) {
        const descriptor = Object.getOwnPropertyDescriptor(raw, key)!;
        if (typeof key !== 'string' || !keys.includes(key) || !('value' in descriptor)) configuration(`the option ${String(key)} does not exist. Options: ${keys.join(', ')}.`);
        result[key] = descriptor.value;
    }
    return result;
}
function mediaTypeList(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 128 || value.some(type => typeof type !== 'string' || !type || type.length > 128)) configuration('mediaTypes must be a list of types such as image/png.');
    return [...value as string[]];
}
function cancelled(state: State): void {
    if (state.signal?.aborted) throw new DOMException('Input validation was cancelled.', 'AbortError');
}
function then<T>(value: unknown, next: (value: unknown) => T): T | Promise<T> {
    return value instanceof Promise ? value.then(next) : next(value);
}
function all(values: unknown[]): unknown[] | Promise<unknown[]> {
    return values.some(value => value instanceof Promise) ? Promise.all(values) : values;
}
async function refinement(pending: Promise<boolean>, state: State): Promise<boolean> {
    const signal = state.signal;
    if (!signal) return pending;
    let abort!: () => void;
    const interrupted = new Promise<never>((_resolve, reject) => {
        abort = () => reject(new DOMException('Input validation was cancelled.', 'AbortError'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
    });
    try { return await Promise.race([pending, interrupted]); }
    finally { signal.removeEventListener('abort', abort); }
}
function validMessage(value: unknown): value is RuleMessage {
    return typeof value === 'function' || typeof value === 'string' && value !== '' && value.length <= 1024;
}
function error(state: State, path: Path, message: RuleMessage): typeof INVALID {
    if (state.issues.length < MAX_ERRORS) state.issues.push({ message: typeof message === 'function' ? message() : message, path });
    return INVALID;
}
function schema<T, R = T>(reader: Reader, shape: JsonShape = {}, blank = false): InputSchema<T, R> {
    const result: InputSchema<T, R> = {
        '~standard': {
            version: 1,
            vendor: 'cossack',
            validate(value, options) {
                const signal = options?.libraryOptions?.signal;
                const state: State = { nodes: 0, issues: [], ancestors: new Set(), signal: signal instanceof AbortSignal ? signal : undefined };
                return then(visit(result, value, state, [], 0), output =>
                    state.issues.length ? { issues: state.issues } : { value: output as T });
            },
        },
        parse(value, options) { return parseInput(result, value, options) as Promise<T>; },
        optional() { return schema<T | undefined, R | undefined>((value, state, path, depth) =>
            value === undefined || blank && value === '' ? undefined : reader(value, state, path, depth), { ...shape, optional: true }, blank); },
        nullable() { return schema<T | null, R | null>((value, state, path, depth) =>
            value === null ? null : reader(value, state, path, depth), { ...shape, ...(shape.json ? { json: () => ({ anyOf: [shape.json!(), { type: 'null' }] }) } : {}) }, blank); },
        describe(description) { return schema<T, R>(reader, { ...shape, ...(shape.json ? { json: () => ({ ...shape.json!(), description }) } : {}) }, blank); },
        refine(check, options = {}) {
            const { message = 'Invalid value.', path: field } = typeof options === 'string' || typeof options === 'function' ? { message: options } : optionsRecord(options, ['message', 'path']) as RefineOptions;
            if (typeof check !== 'function' || !validMessage(message)
                || field !== undefined && (typeof field !== 'string' || !field)) configuration('refine() takes a function, and an object with a message and a field.');
            const target = field?.split('.') ?? [];
            const failed = (state: State, cause: unknown): never => {
                cancelled(state);
                // The error class of a callback must not decide what the client sees.
                throw new Error('[Cossack] Input refinement failed.', { cause });
            };
            return schema<T, R>((value, state, path, depth) => {
                const before = state.issues.length;
                return then(reader(value, state, path, depth), output => {
                    if (output === INVALID || state.issues.length !== before) return INVALID;
                    cancelled(state);
                    const decide = (accepted: unknown) => {
                        cancelled(state);
                        if (typeof accepted !== 'boolean') throw new Error('[Cossack] Input refinement must return a boolean.');
                        return accepted ? output : error(state, [...path, ...target], message);
                    };
                    let accepted: boolean | Promise<boolean>;
                    try { accepted = check(output as T, { signal: state.signal }); }
                    catch (cause) { return failed(state, cause); }
                    return accepted instanceof Promise
                        ? refinement(accepted, state).catch(cause => failed(state, cause)).then(decide) : decide(accepted);
                });
            }, shape, blank);
        },
    };
    readers.set(result, reader);
    shapes.set(result, shape);
    return Object.freeze(result);
}
function visit(node: Schema, value: unknown, state: State, path: Path, depth: number): unknown {
    cancelled(state);
    if (++state.nodes > MAX_NODES || depth > MAX_DEPTH || state.issues.length >= MAX_ERRORS) return error(state, path, 'Input exceeds validation limits.');
    const reader = readers.get(node);
    if (reader) return reader(value, state, path, depth);
    return then(node['~standard'].validate(value, state.signal ? { libraryOptions: { signal: state.signal } } : undefined), outcome => {
        const { issues, value: output } = outcome as StandardSchemaV1.SuccessResult<unknown> & Partial<StandardSchemaV1.FailureResult>;
        if (!issues) return output;
        for (const issue of issues as readonly StandardSchemaV1.Issue[]) {
            error(state, [...path, ...(issue.path ?? []).map(part => String(typeof part === 'object' && part !== null ? part.key : part))], issue.message);
        }
        return INVALID;
    });
}
function rulesSnapshot(value: unknown, allowed: readonly string[]): Record<string, unknown> {
    const copy = optionsRecord(value, allowed);
    for (const [key, entry] of Object.entries(copy)) {
        if (entry === undefined) { delete copy[key]; continue; }
        if (['minLength', 'maxLength'].includes(key) && (!Number.isSafeInteger(entry) || (entry as number) < 0)
            || ['min', 'max'].includes(key) && (typeof entry !== 'number' || !Number.isFinite(entry))
            || ['required', 'email', 'url'].includes(key) && typeof entry !== 'boolean'
            || key === 'pattern' && !(entry instanceof RegExp)
            || key === 'message' && !validMessage(entry)) configuration(`the option ${key} has the wrong value ${shown(entry)}.`);
        if (entry instanceof RegExp) copy[key] = new RegExp(entry.source, entry.flags);
    }
    if ((copy.min as number) > (copy.max as number) || (copy.minLength as number) > (copy.maxLength as number)) configuration('the smallest value is larger than the largest one.');
    return Object.freeze(copy);
}
function coercible(options: unknown): { coerce: boolean; message?: RuleMessage } {
    const { coerce = false, message } = optionsRecord(options, ['coerce', 'message']);
    if (typeof coerce !== 'boolean' || message !== undefined && !validMessage(message)) configuration('coerce must be true or false, and message a text or a function.');
    return { coerce, message: message as RuleMessage | undefined };
}
function textProblem(value: string, rules: TextRules): string | undefined {
    if (rules.required && !value.trim()) return 'This field is required';
    if (rules.required === false && value === '') return undefined;
    if (rules.minLength !== undefined && value.length < rules.minLength) return `Minimum length is ${rules.minLength} characters`;
    if (rules.maxLength !== undefined && value.length > rules.maxLength) return `Maximum length is ${rules.maxLength} characters`;
    if (rules.pattern) {
        rules.pattern.lastIndex = 0;
        if (!rules.pattern.test(value)) return 'Invalid format';
    }
    if (rules.email && !EMAIL.test(value)) return 'Please enter a valid email address';
    if (rules.url && !WEB_URL.test(value)) return 'Please enter a valid URL';
    return undefined;
}
function enter(value: unknown, state: State, path: Path, array: boolean): boolean {
    if (!value || typeof value !== 'object' || (array ? !Array.isArray(value) : Array.isArray(value)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))) {
        error(state, path, array ? 'Expected an array.' : 'Expected an object.'); return false;
    }
    if (state.ancestors.has(value)) { error(state, path, 'Cyclic input is not supported.'); return false; }
    state.ancestors.add(value); return true;
}
function compact(value: JsonSchemaObject): JsonSchemaObject {
    return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
}
function acceptsUndefined(node: Schema): boolean {
    const shape = shapes.get(node);
    if (shape) return !!shape.optional;
    const result = node['~standard'].validate(undefined);
    return !(result instanceof Promise) && !result.issues;
}
function nestedJson(node: Schema, name: string): JsonSchemaObject {
    try { return jsonSchema(node); }
    catch (cause) { throw new TypeError(`${name}: ${cause instanceof Error ? cause.message : cause}`, { cause }); }
}
/** The JSON Schema of an `input` schema, or of a validator with `~standard.jsonSchema` such as Zod 4.2. */
export function jsonSchema(node: Schema): JsonSchemaObject {
    const shape = shapes.get(node);
    if (shape?.json) return shape.json();
    const standard = (node['~standard'] as { jsonSchema?: { input(options: { target: string }): JsonSchemaObject } }).jsonSchema;
    if (!shape && standard) {
        const { $schema: _dialect, ...result } = standard.input({ target: 'draft-2020-12' });
        return result;
    }
    throw new TypeError(shape ? '[Cossack] JSON has no value for this input. Use input.date({ coerce: true }) for a date, and text for a file.'
        : `[Cossack] The ${node['~standard'].vendor} validator cannot describe itself as JSON Schema. Use input from @cossackframework/core.`);
}
const argsSchemas = new WeakSet<object>();
export function isArgsSchema(value: unknown): value is ArgsSchema<any, any> {
    return !!value && typeof value === 'object' && argsSchemas.has(value);
}
export const input = /* @__PURE__ */ Object.freeze({
    string(options: TextRules = {}): InputSchema<string> {
        const rules = rulesSnapshot(options, TEXT_RULES) as TextRules;
        return schema((value, state, path) => {
            if (typeof value !== 'string') return error(state, path, rules.message ?? 'Expected a string.');
            const problem = textProblem(value, rules);
            return problem === undefined ? value : error(state, path, rules.message ?? problem);
        }, { json: () => compact({ type: 'string', minLength: rules.minLength ?? (rules.required ? 1 : undefined), maxLength: rules.maxLength,
            pattern: rules.pattern?.source, format: rules.email ? 'email' : rules.url ? 'uri' : undefined }) });
    },
    number<const C extends boolean = false>(options: NumberRules & { coerce?: C; integer?: boolean } = {}): InputSchema<number, C extends true ? number | string : number> {
        const { coerce = false, integer = false, ...rest } = optionsRecord(options, [...NUMBER_RULES, 'coerce', 'integer']);
        if (typeof coerce !== 'boolean' || typeof integer !== 'boolean') configuration('coerce and integer must be true or false.');
        const { min, max, message } = rulesSnapshot(rest, NUMBER_RULES) as NumberRules;
        return schema((value, state, path) => {
            if (coerce && typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) value = Number(value);
            if (typeof value !== 'number' || !Number.isFinite(value) || integer && !Number.isSafeInteger(value)) return error(state, path, message ?? (integer ? 'Expected a safe integer.' : 'Expected a finite number.'));
            if (min !== undefined && value < min) return error(state, path, message ?? `Minimum value is ${min}`);
            if (max !== undefined && value > max) return error(state, path, message ?? `Maximum value is ${max}`);
            return value;
        }, { json: () => compact({ type: integer ? 'integer' : 'number', minimum: min, maximum: max }) }, coerce);
    },
    boolean<const C extends boolean = false>(options: { coerce?: C; message?: RuleMessage } = {}): InputSchema<boolean, C extends true ? boolean | string : boolean> {
        const { coerce, message } = coercible(options);
        return schema((value, state, path) => {
            if (coerce && typeof value === 'string') {
                const normalized = value.trim().toLowerCase();
                if (['true', '1', 'on', 'yes'].includes(normalized)) value = true;
                else if (['false', '0', 'off', 'no'].includes(normalized)) value = false;
            }
            return typeof value === 'boolean' ? value : error(state, path, message ?? 'Expected a boolean.');
        }, { json: () => ({ type: 'boolean' }) });
    },
    literal<const T extends string | number | boolean | null>(value: T): InputSchema<T> {
        if (value !== null && !['string', 'number', 'boolean'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value)) configuration(`literal() takes a text, a number, a boolean or null, not ${shown(value)}.`);
        return schema((candidate, state, path) => candidate === value ? candidate : error(state, path, 'Unexpected value.'), { json: () => ({ const: value }) });
    },
    enum<const Values extends readonly [string, ...string[]]>(values: Values): InputSchema<Values[number]> {
        if (!Array.isArray(values) || !values.length || values.length > 128) configuration('enum() takes a list of 1 to 128 texts.');
        const choices = Array.from({length:values.length}, (_, index) => values[index]);
        if (choices.some(value => typeof value !== 'string' || !value || value.length > 1024)) configuration('enum() takes a list of texts.');
        return schema((candidate, state, path) => typeof candidate === 'string' && choices.includes(candidate)
            ? candidate : error(state, path, 'Unexpected value.'), { json: () => ({ type: 'string', enum: choices }) });
    },
    date<const C extends boolean = false>(options: { coerce?: C; message?: RuleMessage } = {}): InputSchema<Date, C extends true ? Date | string : Date> {
        const { coerce, message } = coercible(options);
        return schema((value, state, path) => {
            if (coerce && typeof value === 'string' && value.length <= 32) {
                const candidate = new Date(value);
                // Only UTC ISO strings, so the time zone of the server does not matter.
                if (Number.isFinite(candidate.getTime()) && candidate.toISOString() === value) value = candidate;
            }
            return value instanceof Date && Number.isFinite(value.getTime()) ? new Date(value.getTime())
                : error(state, path, message ?? 'Expected a valid date.');
        }, coerce ? { json: () => ({ type: 'string', format: 'date-time' }) } : {}, coerce);
    },
    object<const S extends Shape>(shape: S, options: { unknownKeys?: 'reject' | 'strip' } = {}): InputSchema<ObjectOutput<S>, ObjectRaw<S>> {
        options = optionsRecord(options, ['unknownKeys']) as typeof options;
        if (!shape || typeof shape !== 'object' || Array.isArray(shape) || ![Object.prototype, null].includes(Object.getPrototypeOf(shape))
            || Object.keys(options).some(key => key !== 'unknownKeys') || !['reject', 'strip'].includes(options.unknownKeys === undefined ? 'reject' : options.unknownKeys)) configuration('object() has one option, unknownKeys, which is "reject" or "strip".');
        const policy = options.unknownKeys === undefined ? 'reject' : options.unknownKeys;
        const fields = Reflect.ownKeys(shape).map(key => {
            if (typeof key !== 'string') configuration('a field name must be a text.');
            const descriptor = Object.getOwnPropertyDescriptor(shape, key)!;
            if (!fieldName(key) || !('value' in descriptor) || !isSchema(descriptor.value)) configuration(`the field ${key} needs a schema, and a name that is not reserved.`);
            return [key, descriptor.value] as const;
        });
        if (fields.length > MAX_ITEMS) configuration(`an object can have at most ${MAX_ITEMS} fields.`);
        const known = new Set(fields.map(([key]) => key));
        return schema((value, state, path, depth) => {
            if (!enter(value, state, path, false)) return INVALID;
            try {
                const keys = Reflect.ownKeys(value as object);
                if (keys.length > MAX_ITEMS) return error(state, path, 'Object exceeds field limit.');
                for (const key of keys) {
                    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
                    if (!('value' in descriptor)) { error(state, path, 'Input accessors are not supported.'); continue; }
                    if (policy === 'reject' && (typeof key !== 'string' || !known.has(key))) {
                        error(state, typeof key === 'string' && fieldName(key) ? [...path, key] : path, 'Unknown field.');
                    }
                }
                const output = Object.create(null);
                const waiting: Promise<void>[] = [];
                for (const [key, node] of fields) {
                    const descriptor = Object.getOwnPropertyDescriptor(value, key);
                    if (descriptor && !('value' in descriptor)) continue;
                    const pending = then(visit(node, descriptor?.value, state, [...path, key], depth + 1), parsed => {
                        if (parsed !== undefined && parsed !== INVALID) output[key] = parsed;
                    });
                    if (pending) waiting.push(pending);
                }
                return waiting.length ? Promise.all(waiting).then(() => output) : output;
            } finally { state.ancestors.delete(value as object); }
        }, { json: () => {
            const required = fields.filter(([, node]) => !acceptsUndefined(node)).map(([key]) => key);
            return { type: 'object', properties: Object.fromEntries(fields.map(([key, node]) => [key, nestedJson(node, key)])),
                ...(required.length ? { required } : {}), ...(policy === 'reject' ? { additionalProperties: false } : {}) };
        } });
    },
    array<S extends Schema>(item: S, options: { minItems?: number; maxItems?: number; message?: RuleMessage } = {}): InputSchema<InputOf<S>[], RawInputOf<S>[]> {
        options = optionsRecord(options, ['minItems', 'maxItems', 'message']) as typeof options;
        const { minItems: min = 0, maxItems: max = MAX_ITEMS, message } = options;
        if (!isSchema(item) || message !== undefined && !validMessage(message)
            || !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < min || max > MAX_ITEMS) configuration(`array() takes a schema, and min and max from 0 to ${MAX_ITEMS}.`);
        return schema((value, state, path, depth) => {
            if (!enter(value, state, path, true)) return INVALID;
            try {
                const values = value as unknown[];
                if (values.length < min || values.length > max) return error(state, path, message ?? 'Array length is outside its limits.');
                if (Reflect.ownKeys(values).some(key => key !== 'length' && (typeof key !== 'string' || !/^(?:0|[1-9]\d*)$/.test(key) || Number(key) >= values.length))) return error(state, path, 'Unexpected array properties.');
                const output: unknown[] = [];
                for (let index = 0; index < values.length; index++) {
                    const descriptor = Object.getOwnPropertyDescriptor(values, String(index));
                    if (!descriptor || !('value' in descriptor)) { error(state, [...path, String(index)], 'Expected an array item.'); continue; }
                    output.push(visit(item, descriptor.value, state, [...path, String(index)], depth + 1));
                }
                return all(output);
            } finally { state.ancestors.delete(value as object); }
        }, { json: () => compact({ type: 'array', items: nestedJson(item, 'items'), minItems: min || undefined, maxItems: options.maxItems }) });
    },
    /** A plain object whose values are not checked. */
    record<T extends object = Record<string, unknown>>(): InputSchema<T> {
        return schema((value, state, path) => value && typeof value === 'object' && !Array.isArray(value)
            && [Object.prototype, null].includes(Object.getPrototypeOf(value)) ? value : error(state, path, 'Expected an object.'), { json: () => ({ type: 'object' }) });
    },
    /** For a method with several arguments: one schema for each. Extra arguments are refused. */
    args<const S extends readonly Schema[]>(...items: S): ArgsSchema<ArgsOutput<S>, ArgsRaw<S>> {
        if (items.length > 32 || items.some(item => !isSchema(item))) configuration('args() takes 1 to 32 schemas.');
        const result = schema<ArgsOutput<S>, ArgsRaw<S>>((value, state, path, depth) => {
            if (!Array.isArray(value)) return error(state, path, 'Expected the arguments as an array.');
            if (value.length > items.length) return error(state, path, `This action accepts at most ${items.length} argument${items.length === 1 ? '' : 's'}.`);
            const output: unknown[] = [];
            for (let index = 0; index < items.length; index++) output.push(visit(items[index]!, value[index], state, [...path, String(index)], depth + 1));
            return all(output);
        });
        argsSchemas.add(result);
        return result as ArgsSchema<ArgsOutput<S>, ArgsRaw<S>>;
    },
    file(options: { maxBytes?: number; mediaTypes?: readonly string[] } = {}): InputSchema<File> {
        options = optionsRecord(options, ['maxBytes', 'mediaTypes']) as typeof options;
        const max = options.maxBytes;
        if (Object.keys(options).some(key => !['maxBytes', 'mediaTypes'].includes(key)) || max !== undefined && (!Number.isSafeInteger(max) || max < 0)) configuration('file() has the options maxBytes, a whole number, and mediaTypes.');
        const types = mediaTypeList(options.mediaTypes);
        return schema((value, state, path) => {
            if (typeof File === 'undefined' || !(value instanceof File)) return error(state, path, 'Expected an uploaded file.');
            if (max !== undefined && value.size > max) return error(state, path, 'File exceeds its size limit.');
            if (types && !types.includes(value.type)) return error(state, path, 'File media type is not allowed.');
            return value;
        });
    },
    /** The file of a method with `@Server({ upload })`. */
    upload(options: { mediaTypes?: readonly string[] } = {}): InputSchema<UploadStream> {
        const types = mediaTypeList(optionsRecord(options, ['mediaTypes']).mediaTypes);
        return schema((value, state, path) => {
            if (!isUploadStream(value)) return error(state, path, 'Expected a streamed file.');
            if (types && !types.includes(value.type)) return error(state, path, 'File media type is not allowed.');
            return value;
        });
    },
});

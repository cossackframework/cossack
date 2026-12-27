import { ActionValidationError, type FieldErrors } from './errors';

/** Copied from https://standardschema.dev. Zod, Valibot, ArkType and `input` implement it. */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
    readonly '~standard': StandardSchemaV1.Props<Input, Output>;
}
export declare namespace StandardSchemaV1 {
    export interface Props<Input = unknown, Output = Input> {
        readonly version: 1;
        readonly vendor: string;
        readonly validate: (value: unknown, options?: Options | undefined) => Result<Output> | Promise<Result<Output>>;
        readonly types?: Types<Input, Output> | undefined;
    }
    export interface Options { readonly libraryOptions?: Record<string, unknown> | undefined; }
    export type Result<Output> = SuccessResult<Output> | FailureResult;
    export interface SuccessResult<Output> { readonly value: Output; readonly issues?: undefined; }
    export interface FailureResult { readonly issues: ReadonlyArray<Issue>; }
    export interface Issue {
        readonly message: string;
        readonly path?: ReadonlyArray<PropertyKey | PathSegment> | undefined;
    }
    export interface PathSegment { readonly key: PropertyKey; }
    export interface Types<Input = unknown, Output = Input> { readonly input: Input; readonly output: Output; }
}

/** Any validator with the Standard Schema interface. */
export type Schema<Output = any, Raw = any> = StandardSchemaV1<Raw, Output>;
/** The data after the check. */
export type InputOf<S extends Schema> = NonNullable<S['~standard']['types']>['output'];
/** The data before the check, such as the text of a number field. */
export type RawInputOf<S extends Schema> = NonNullable<S['~standard']['types']>['input'];

export interface InputParseOptions { signal?: AbortSignal; }
export type ValidationResult<Output> =
    | { valid: true; data: Output; errors?: undefined }
    | { valid: false; data?: undefined; errors: FieldErrors };

const MAX_ERRORS = 128;

export function isSchema(value: unknown): value is Schema {
    if (!value || typeof value !== 'object' && typeof value !== 'function') return false;
    const standard = (value as Partial<StandardSchemaV1>)['~standard'];
    return !!standard && standard.version === 1 && typeof standard.validate === 'function';
}

function issuePath(issue: StandardSchemaV1.Issue): string {
    const parts = (issue.path ?? []).map(part => String(typeof part === 'object' && part !== null ? part.key : part));
    return parts.join('.') || '_';
}

/** The first message of each path. `_` is an error of the whole value. */
export function fieldErrorsFrom(issues: ReadonlyArray<StandardSchemaV1.Issue>): FieldErrors {
    const errors: FieldErrors = Object.create(null);
    let count = 0;
    for (const issue of issues) {
        const path = issuePath(issue);
        if (path in errors) continue;
        errors[path] = issue.message;
        if (++count === MAX_ERRORS) break;
    }
    return errors;
}

function resultOf<Output>(result: StandardSchemaV1.Result<Output>): ValidationResult<Output> {
    return result.issues ? { valid: false, errors: fieldErrorsFrom(result.issues) } : { valid: true, data: result.value };
}

function run<S extends Schema>(schema: S, value: unknown, options: InputParseOptions) {
    if (!isSchema(schema)) throw new TypeError('[Cossack] Expected a Standard Schema validator, such as input.object().');
    return schema['~standard'].validate(value, options.signal ? { libraryOptions: { signal: options.signal } } : undefined);
}

/** Check a value. An invalid value does not throw. */
export async function validate<S extends Schema>(schema: S, value: unknown, options: InputParseOptions = {}): Promise<ValidationResult<InputOf<S>>> {
    const aborted = () => { if (options.signal?.aborted) throw new DOMException('Input validation was cancelled.', 'AbortError'); };
    aborted();
    const result = await run(schema, value, options);
    aborted();
    return resultOf(result);
}

/** For code that cannot wait. An asynchronous schema throws. */
export function validateSync<S extends Schema>(schema: S, value: unknown): ValidationResult<InputOf<S>> {
    const result = run(schema, value, {});
    if (result instanceof Promise) {
        void result.catch(() => {});
        throw new TypeError('[Cossack] This schema must be synchronous.');
    }
    return resultOf(result);
}

/** Check a value and return the parsed data. An invalid value throws an `ActionValidationError`. */
export async function parseInput<S extends Schema>(schema: S, value: unknown, options: InputParseOptions = {}): Promise<InputOf<S>> {
    const result = await validate(schema, value, options);
    if (!result.valid) throw new ActionValidationError(result.errors);
    return result.data;
}

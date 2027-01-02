import { checkConfigRequirements, planConfigRequirements, ConfigRequirementError, type ConfigRequirementCollection, type ConfigRequirementContext, type ConfigRequirementPlan, type ConfigRuntime } from './config-requirements.js';
export { ConfigRequirementError } from './config-requirements.js';
export type { ConfigRequirements, VariableRequirement, BindingRequirement } from './config-requirements.js';

import { AsyncLocalStorage } from 'node:async_hooks';
import type { RegisteredEnv } from '@cossackframework/core';
import type { InputOf, Schema } from '@cossackframework/core/input';

/** Reads a variable. Without a default, a missing or empty variable throws `COSSACK_ENV_MISSING`. */
export type EnvFunction = (name: string, defaultValue?: string) => string;

/** The default export of a file in src/config. It runs for each request. */
export type ConfigFactory = (ctx: { env: EnvFunction }) => Record<string, unknown>;

export class ConfigValueError extends Error {
    readonly code = 'COSSACK_CONFIG_INVALID';
    /** The first message of each path. */
    readonly errors: Readonly<Record<string, string>>;
    constructor(errors: Readonly<Record<string, string>>) {
        super(`[Cossack] A config file returned invalid values. ${Object.entries(errors).map(([path, message]) => `${path}: ${message}`).join(' ')}`);
        this.name = 'ConfigValueError';
        this.errors = errors;
    }
}

/** A config file whose values must match the schema. The check runs for each request and cannot be async. */
export function defineConfig<S extends Schema>(schema: S, factory: (ctx: { env: EnvFunction }) => Record<string, unknown>): (ctx: { env: EnvFunction }) => InputOf<S> {
    return ctx => {
        const result = schema['~standard'].validate(factory(ctx));
        if (result instanceof Promise) throw new TypeError('[Cossack] The schema of a config file cannot be async.');
        if (!result.issues) return result.value as InputOf<S>;
        const errors: Record<string, string> = {};
        for (const { path = [], message } of result.issues) {
            errors[path.map(part => String(typeof part === 'object' ? part.key : part)).join('.') || '_'] ??= message;
        }
        throw new ConfigValueError(errors);
    };
}

export interface ConfigStore {
    env: Record<string, unknown>;
    config: Record<string, unknown>;
}

export function buildConfig(
    factories: Record<string, unknown>,
    envFn: EnvFunction,
): Record<string, unknown> {
    const built: Record<string, unknown> = {};
    for (const [name, factory] of Object.entries(factories)) {
        if (typeof factory !== 'function') {
            console.warn(
                `[Cossack] Config file "src/config/${name}.ts" has no default-exported factory function — skipping. Only factory ` +
                    `modules (default export \`({ env }) => ({...})\`) belong in src/config/. Move constants/types to src/lib/.`,
            );
            continue;
        }
        try {
            built[name] = (factory as ConfigFactory)({ env: envFn });
        } catch (error) {
            if (error instanceof ConfigValueError) console.error({ event: 'cossack.config.invalid', code: error.code, file: `src/config/${name}.ts`, errors: error.errors });
            throw error;
        }
    }
    return built;
}

/** Extend this in your config files to get types for config(). */
export interface CossackConfigRegistry {}
export interface CossackGeneratedConfigRegistry {}
type ConfigTree = Omit<CossackGeneratedConfigRegistry, keyof CossackConfigRegistry> & CossackConfigRegistry;

type UntypedConfigKey = keyof ConfigTree extends never ? string : never;

type DottedPaths<T, Prefix extends string = ''> = T extends object
    ? {
          [K in keyof T & string]: T[K] extends object
              ? `${Prefix}${K}` | DottedPaths<T[K], `${Prefix}${K}.`>
              : `${Prefix}${K}`;
      }[keyof T & string]
    : never;

type GetByPath<T, Path extends string> = Path extends `${infer Head}.${infer Rest}`
    ? Head extends keyof T
        ? GetByPath<T[Head], Rest>
        : unknown
    : Path extends keyof T
      ? T[Path]
      : unknown;

const configAls = new AsyncLocalStorage<ConfigStore>();

function requestStore(): ConfigStore | undefined {
    return configAls.getStore();
}

export function runWithConfig<T>(
    store: ConfigStore,
    fn: () => T | Promise<T>,
): T | Promise<T> {
    return configAls.run(store, fn as () => T);
}

const NO_REQUIREMENTS: ConfigRequirementCollection = Object.freeze({});

const requirementPlans = new WeakMap<object, { files: unknown[]; plans: Map<ConfigRuntime, ConfigRequirementPlan> }>();

function requirementFiles(requirements: object): unknown[] | undefined {
    const files: unknown[] = [];
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(requirements))) {
        if (!('value' in descriptor)) return undefined;
        if (descriptor.enumerable) files.push(name, descriptor.value);
    }
    return files;
}

function requirementPlan(requirements: ConfigRequirementCollection, runtime: ConfigRuntime): ConfigRequirementPlan {
    const files = typeof requirements === 'object' && requirements !== null ? requirementFiles(requirements) : undefined;
    if (!files) return planConfigRequirements(requirements, runtime);
    let entry = requirementPlans.get(requirements);
    if (!entry || entry.files.length !== files.length || entry.files.some((value, index) => value !== files[index])) {
        requirementPlans.set(requirements, entry = { files, plans: new Map() });
    }
    let plan = entry.plans.get(runtime);
    if (!plan) entry.plans.set(runtime, plan = planConfigRequirements(requirements, runtime));
    return plan;
}

export function prepareConfigStore(
    factories: Record<string, unknown>,
    envBindings: Record<string, unknown> = {},
    options: { requirements?: ConfigRequirementCollection; context?: Pick<ConfigRequirementContext, 'runtime' | 'environment'> } = {},
): ConfigStore {
    const context = { runtime: 'cloudflare' as const, ...options.context, mode: 'runtime' as const };
    const requirements = options.requirements ?? NO_REQUIREMENTS;
    const checked = checkConfigRequirements(requirements, envBindings, context, requirementPlan(requirements, context.runtime));
    if (checked.diagnostics.length) throw new ConfigRequirementError(checked.diagnostics[0]);
    const store: ConfigStore = { env: envBindings, config: {} };
    return configAls.run(store, () => {
        store.config = buildConfig(factories, (name, defaultValue) => readVariable(envBindings, name, defaultValue));
        return store;
    });
}

/** Reads a config value, such as config('app.name'). Returns the default outside a request. */
export function config<Path extends DottedPaths<ConfigTree>>(
    key: Path,
    defaultValue?: GetByPath<ConfigTree, Path>,
): GetByPath<ConfigTree, Path>;
export function config<T = unknown>(key: UntypedConfigKey, defaultValue?: T): T;
export function config(key: string, defaultValue?: unknown): unknown {
    const store = requestStore();
    if (!store) return defaultValue;

    const segments = key.split('.');
    let current: unknown = store.config;
    for (const segment of segments) {
        if (current === null || current === undefined || typeof current !== 'object') {
            return defaultValue;
        }
        current = (current as Record<string, unknown>)[segment];
    }
    return current === undefined ? defaultValue : current;
}

export class ConfigVariableError extends Error {
    readonly code = 'COSSACK_ENV_MISSING';
    constructor(readonly variableName: string, message: string) {
        super(message);
        this.name = 'ConfigVariableError';
    }
}

export class ConfigBindingError extends Error {
    readonly code = 'COSSACK_BINDING_MISSING';
    constructor(readonly bindingName: string, message: string) {
        super(message);
        this.name = 'ConfigBindingError';
    }
}

const OUTSIDE_REQUEST = 'No request is running. Call it in a config file, a middleware or a server method, not at the top of a module.';

function readVariable(values: Record<string, unknown> | undefined, name: string, defaultValue?: string): string {
    const value = values?.[name];
    if (value !== undefined && value !== null && (defaultValue !== undefined || String(value) !== '')) return String(value);
    if (defaultValue !== undefined) return defaultValue;
    throw new ConfigVariableError(name, `[Cossack] env('${name}') has no value. ${values
        ? 'Set it in cloudflare.config.ts with bindings.text() or bindings.secret(), or in .env on Node.js.' : OUTSIDE_REQUEST
    } If it is optional, give a default: env('${name}', '').`);
}

/** Reads a variable as text, in a config file. Without a default, a missing or empty variable throws `COSSACK_ENV_MISSING`. */
export function env(name: string, defaultValue?: string): string {
    return readVariable(requestStore()?.env, name, defaultValue);
}

type BindingName = Extract<keyof RegisteredEnv, string>;

/** Reads a binding, such as a D1 database. A missing one throws `COSSACK_BINDING_MISSING`, or gives `null` with `binding(name, null)`. */
export function binding<T = never>(name: [T] extends [never] ? never : string): NoInfer<T>;
export function binding<T = never>(name: [T] extends [never] ? never : string, defaultValue: null): NoInfer<T> | null;
export function binding<Name extends BindingName>(name: Name, defaultValue: null): NonNullable<RegisteredEnv[Name]> | null;
export function binding<Name extends BindingName>(name: Name): NonNullable<RegisteredEnv[Name]>;
export function binding(name: string, defaultValue?: null): unknown {
    const values = requestStore()?.env;
    const value = values?.[name];
    if (value !== undefined && value !== null) return value;
    if (defaultValue === null) return null;
    const names = Object.entries(values ?? {}).filter(([, item]) => item !== null && typeof item === 'object').map(([key]) => key).sort();
    throw new ConfigBindingError(name, `[Cossack] binding('${name}') has no value. ${values
        ? `Add it to cloudflare.config.ts, for each mode that needs it. ${names.length ? `The bindings are: ${names.join(', ')}.` : 'There are no bindings.'}` : OUTSIDE_REQUEST
    } If it is optional, write binding('${name}', null).`);
}

import { resolveStatePath } from './store';
import { collectMetadataRecord } from './reactive-metadata';

export interface ValidationRule {
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  pattern?: RegExp;
  email?: boolean;
  url?: boolean;
  custom?: (value: any) => boolean;
  customAsync?: (value: any, component?: any) => Promise<boolean>;
  /** Convert the value before the other checks. An empty value stays as it is. */
  coerce?: 'number' | 'boolean' | 'date';
  message?: string;
}

type NonRecurableObject =
  | Date
  | RegExp
  | Map<unknown, unknown>
  | Set<unknown>
  | Promise<unknown>
  | File
  | Blob
  | ArrayBuffer
  | DataView
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array;

export type DeepKeysOf<T> = T extends object
  ? T extends (infer _U)[]
    ? never
    : T extends NonRecurableObject
      ? never
      : {
          [K in keyof T & string]: T[K] extends object
            ? T[K] extends (infer _U)[]
              ? K
              : T[K] extends NonRecurableObject
                ? K
                : K | `${K}.${DeepKeysOf<T[K]>}`
            : K;
        }[keyof T & string]
  : never;

export type StoreRuleNode<T> = T extends object
  ? T extends (infer _U)[]
    ? ValidationRule
    : T extends NonRecurableObject
      ? ValidationRule
      : { [K in keyof T]?: StoreRuleNode<T[K]> }
  : ValidationRule;

export type StoreRuleMap<T = any> = { [K in keyof T]?: StoreRuleNode<T[K]> };

/** Checks the rules against the type `T`. Returns them unchanged. */
export function storeRules<T = any>(
    rules: StoreRuleMap<T>,
): StoreRuleMap<T> {
    return rules;
}

function isLeafRule(value: unknown): boolean {
  if (value == null || typeof value !== 'object' || value instanceof RegExp) {
    return true;
  }
  return !Object.values(value).some(
    v => v != null && typeof v === 'object' && !(v instanceof RegExp),
  );
}

export function flattenRuleTree(
  node: unknown,
  prefix: string,
  out: Record<string, ValidationRule> = {},
): Record<string, ValidationRule> {
  if (node == null || typeof node !== 'object' || node instanceof RegExp) {
    return out;
  }
  for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
    if (child == null) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (isLeafRule(child)) {
      out[path] = child as ValidationRule;
    } else {
      flattenRuleTree(child, path, out);
    }
  }
  return out;
}


export interface ValidationConfig {
  trigger?: 'input' | 'blur' | 'submit' | 'all';
  runOn?: 'client' | 'server' | 'both';
  errorProperty?: string;
}

export interface ValidateOptions {
  rules?: ValidationRule;
  config?: ValidationConfig;
}

export interface ValidationResult {
  valid: boolean;
  message?: string;
  value?: any;
}

export type NestedErrors<T> = T extends object
  ? T extends (infer _U)[]
    ? string | undefined
    : T extends NonRecurableObject
      ? string | undefined
      : {
          [K in keyof T]?: NestedErrors<T[K]>;
        }
  : string | undefined;

export interface ValidationRulesStore {
  [propertyName: string]: {
    rules: ValidationRule;
    config: ValidationConfig;
  };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const URL_REGEX = /^https?:\/\/.+/;

const validators = {
  required: (value: any): boolean => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    return true;
  },

  minLength: (value: any, minLength: number): boolean => {
    if (typeof value === 'string') return value.length >= minLength;
    if (Array.isArray(value)) return value.length >= minLength;
    return false;
  },

  maxLength: (value: any, maxLength: number): boolean => {
    if (typeof value === 'string') return value.length <= maxLength;
    if (Array.isArray(value)) return value.length <= maxLength;
    return false;
  },

  min: (value: any, min: number): boolean => {
    const num = Number(value);
    return !isNaN(num) && num >= min;
  },

  max: (value: any, max: number): boolean => {
    const num = Number(value);
    return !isNaN(num) && num <= max;
  },

  pattern: (value: any, pattern: RegExp): boolean => {
    if (typeof value !== 'string') return false;
    return pattern.test(value);
  },

  email: (value: any): boolean => {
    if (typeof value !== 'string') return false;
    return EMAIL_REGEX.test(value);
  },

  url: (value: any): boolean => {
    if (typeof value !== 'string') return false;
    return URL_REGEX.test(value);
  },
};

function getDefaultMessage(rule: ValidationRule, ruleName: string): string {
  switch (ruleName) {
    case 'required':
      return 'This field is required';
    case 'minLength':
      return `Minimum length is ${rule.minLength} characters`;
    case 'maxLength':
      return `Maximum length is ${rule.maxLength} characters`;
    case 'min':
      return `Minimum value is ${rule.min}`;
    case 'max':
      return `Maximum value is ${rule.max}`;
    case 'pattern':
      return 'Invalid format';
    case 'email':
      return 'Please enter a valid email address';
    case 'url':
      return 'Please enter a valid URL';
    case 'custom':
      return 'Invalid value';
    case 'customAsync':
      return 'Validation failed';
    case 'coerce':
      return 'Invalid value';
    default:
      return 'Invalid value';
  }
}

function coerceValue(
  value: any,
  coerce: NonNullable<ValidationRule['coerce']>,
): { ok: boolean; value: any } {
  switch (coerce) {
    case 'number': {
      const num = Number(value);
      return { ok: !isNaN(num), value: num };
    }
    case 'boolean': {
      const truthy = value === true
        || (typeof value === 'string' && ['true', '1', 'on', 'yes'].includes(value.toLowerCase()));
      return { ok: true, value: truthy };
    }
    case 'date': {
      const d = new Date(value);
      return { ok: !isNaN(d.getTime()), value: d };
    }
    default:
      return { ok: true, value };
  }
}

export function validateValue(value: any, rules: ValidationRule, options: { empty?: 'skip' | 'validate' } = {}): ValidationResult {
  if (rules.required) {
    if (!validators.required(value)) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'required'),
      };
    }
  }

  if (options.empty !== 'validate' && (value === null || value === undefined || value === '')) {
    return { valid: true, value };
  }

  if (rules.coerce) {
    const result = coerceValue(value, rules.coerce);
    if (!result.ok) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'coerce'),
      };
    }
    value = result.value;
  }

  if (rules.minLength !== undefined) {
    if (!validators.minLength(value, rules.minLength)) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'minLength'),
      };
    }
  }

  if (rules.maxLength !== undefined) {
    if (!validators.maxLength(value, rules.maxLength)) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'maxLength'),
      };
    }
  }

  if (rules.min !== undefined) {
    if (!validators.min(value, rules.min)) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'min'),
      };
    }
  }

  if (rules.max !== undefined) {
    if (!validators.max(value, rules.max)) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'max'),
      };
    }
  }

  if (rules.pattern) {
    if (!validators.pattern(value, rules.pattern)) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'pattern'),
      };
    }
  }

  if (rules.email) {
    if (!validators.email(value)) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'email'),
      };
    }
  }

  if (rules.url) {
    if (!validators.url(value)) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'url'),
      };
    }
  }

  if (rules.custom) {
    try {
      if (!rules.custom(value)) {
        return {
          valid: false,
          message: rules.message || getDefaultMessage(rules, 'custom'),
        };
      }
    } catch (e) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'custom'),
      };
    }
  }

  return { valid: true, value };
}

export async function validateValueAsync(
  value: any,
  rules: ValidationRule,
  component?: any
): Promise<ValidationResult> {
  const syncResult = validateValue(value, rules);
  if (!syncResult.valid) {
    return syncResult;
  }

  if (rules.customAsync) {
    try {
      const isValid = await rules.customAsync(syncResult.value, component);
      if (!isValid) {
        return {
          valid: false,
          message: rules.message || getDefaultMessage(rules, 'customAsync'),
        };
      }
    } catch (e) {
      return {
        valid: false,
        message: rules.message || getDefaultMessage(rules, 'customAsync'),
      };
    }
  }

  return { valid: true, value: syncResult.value };
}

export interface ObjectValidationResult<T> {
  data: T;
  errors: NestedErrors<T>;
  flatErrors: Partial<Record<DeepKeysOf<T>, string>>;
  valid: boolean;
}

function setNested(root: Record<string, unknown>, dotPath: string, message: string): void {
  const parts = dotPath.split('.');
  let current = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    const existing = current[part];
    if (typeof existing !== 'object' || existing === null) {
      current[part] = {};
    }
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = message;
}

function resolveDotPath(obj: unknown, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function setDotPath(root: unknown, path: string, value: unknown): void {
  const parts = path.split('.');
  let current: unknown = root;
  for (let i = 0; i < parts.length - 1; i++) {
    if (current == null || typeof current !== 'object') return;
    const next = (current as Record<string, unknown>)[parts[i]];
    if (next == null || typeof next !== 'object') return;
    current = next;
  }
  if (current != null && typeof current === 'object') {
    (current as Record<string, unknown>)[parts[parts.length - 1]] = value;
  }
}

/** Check a plain object. `customAsync` rules get no component here. */
export async function validateObject<T>(
  data: T,
  rules: StoreRuleMap<T>,
): Promise<ObjectValidationResult<T>> {
  const flatRules = flattenRuleTree(rules, '');
  const flatErrors: Partial<Record<DeepKeysOf<T>, string>> = {};
  const nestedErrors: Record<string, unknown> = {};
  for (const [dotPath, rule] of Object.entries(flatRules)) {
    if (!rule) continue;
    const value = resolveDotPath(data, dotPath);
    const result = await validateValueAsync(value, rule);
    if (!result.valid) {
      const message = result.message || getDefaultMessage(rule, 'custom');
      (flatErrors as Record<string, string>)[dotPath] = message;
      setNested(nestedErrors, dotPath, message);
    } else if (rule.coerce) {
      setDotPath(data, dotPath, result.value);
    }
  }
  const valid = Object.keys(flatErrors).length === 0;
  return { data, errors: nestedErrors as NestedErrors<T>, flatErrors, valid };
}

export function getValidationRules(target: any): ValidationRulesStore {
  return collectMetadataRecord(target.constructor, 'cossack:validation');
}

export function setValidationRules(
  target: any,
  rules: ValidationRulesStore
): void {
  Reflect.defineMetadata('cossack:validation', rules, target.constructor);
}

export function getValidationErrorProperty(component: any): string {
    const rules = getValidationRules(component);
    const firstRule = Object.values(rules)[0];
    return firstRule?.config?.errorProperty || 'errors';
}

/** Also reads nested errors, such as `address.city`. */
export function getError(component: any, propertyName: string): string | undefined {
    const errorProperty = getValidationErrorProperty(component);
    const errors = component.getProperty(errorProperty) as Record<string, unknown> | undefined;
    if (!errors) return undefined;
    const flat = errors[propertyName];
    if (typeof flat === 'string') return flat;
    if (propertyName.includes('.')) {
        const nested = resolveDotPath(errors, propertyName);
        if (typeof nested === 'string') return nested;
    }
    return undefined;
}

export function hasError(component: any, propertyName: string): boolean {
    const error = getError(component, propertyName);
    return error !== undefined && error !== '';
}

export function setValidationError(component: any, propertyName: string, message: string): void {
    const errorProperty = getValidationErrorProperty(component);
    const errors = component.getProperty(errorProperty) as Record<string, string> || {};
    errors[propertyName] = message;
    component.setProperty(errorProperty, { ...errors });
    if (!component.isServer) {
        component.requestUpdate();
    }
}

export function clearValidationError(component: any, propertyName: string): void {
    const errorProperty = getValidationErrorProperty(component);
    const errors = component.getProperty(errorProperty) as Record<string, string> || {};
    if (errors[propertyName]) {
        delete errors[propertyName];
        component.setProperty(errorProperty, { ...errors });
        if (!component.isServer) {
            component.requestUpdate();
        }
    }
}

const validationRequestIds = new WeakMap<any, Record<string, number>>();

function getLatestRequestId(component: any, propertyName: string): number {
    const ids = validationRequestIds.get(component);
    return ids?.[propertyName] ?? 0;
}

function bumpRequestId(component: any, propertyName: string): number {
    let ids = validationRequestIds.get(component);
    if (!ids) {
        ids = {};
        validationRequestIds.set(component, ids);
    }
    const next = (ids[propertyName] ?? 0) + 1;
    ids[propertyName] = next;
    return next;
}

/** With `trigger`, runs only when the rule uses that trigger. */
export async function validateProperty(
    component: any,
    propertyName: string,
    trigger?: 'input' | 'blur' | 'submit'
): Promise<boolean> {
    const rules = getValidationRules(component);
    const propertyRules = rules[propertyName];

    if (!propertyRules) {
        return true;
    }

    const configTrigger = propertyRules.config.trigger || 'all';

    if (trigger && configTrigger !== 'all' && trigger !== configTrigger) {
        return true;
    }

    const value = resolveStatePath(component, propertyName);
    const requestId = bumpRequestId(component, propertyName);
    const result = runValidation(component, propertyName, propertyRules, value, requestId);
    let latest = latestValidations.get(component);
    if (!latest) latestValidations.set(component, latest = new Map());
    latest.set(propertyName, result);
    return result;
}

const latestValidations = new WeakMap<object, Map<string, Promise<boolean>>>();

/** A call that a newer call replaced gives the result of the newer one. */
function latestValidation(component: object, propertyName: string): Promise<boolean> {
    return latestValidations.get(component)!.get(propertyName)!;
}

async function runValidation(component: any, propertyName: string, propertyRules: ValidationRulesStore[string], value: unknown, requestId: number): Promise<boolean> {
    const { rules: validationRules, config } = propertyRules;
    const runOn = config.runOn || 'both';
    const shouldRunOnClient = runOn === 'client' || runOn === 'both';
    const shouldRunOnServer = runOn === 'server' || runOn === 'both';
    let isValid = true;

    if (!component.isServer && shouldRunOnClient) {
        const syncResult = validateValue(value, validationRules);
        isValid = syncResult.valid;
        if (!isValid) {
            setValidationError(component, propertyName, syncResult.message || 'Validation failed');
        } else if (validationRules.customAsync) {
            try {
                const asyncResult = await validateValueAsync(value, validationRules, component);
                if (getLatestRequestId(component, propertyName) !== requestId) {
                    return latestValidation(component, propertyName);
                }
                isValid = asyncResult.valid;
                if (!asyncResult.valid) {
                    setValidationError(component, propertyName, asyncResult.message || 'Validation failed');
                }
            } catch (e) {
                if (getLatestRequestId(component, propertyName) !== requestId) {
                    return latestValidation(component, propertyName);
                }
                isValid = false;
                setValidationError(component, propertyName, 'Validation failed');
            }
        }
    }

    if (component.isServer && shouldRunOnServer) {
        const result = await validateValueAsync(value, validationRules, component);
        if (getLatestRequestId(component, propertyName) !== requestId) {
            return latestValidation(component, propertyName);
        }
        isValid = isValid && result.valid;
        if (!result.valid) {
            setValidationError(component, propertyName, result.message || 'Validation failed');
        }
    }

    if (isValid) {
        if (getLatestRequestId(component, propertyName) === requestId) {
            clearValidationError(component, propertyName);
        }
    }

    return isValid;
}

export async function validateAll(
    component: any,
    trigger?: 'input' | 'blur' | 'submit'
): Promise<boolean> {
    const rules = getValidationRules(component);
    const propertyNames = Object.keys(rules);

    const results = await Promise.all(
        propertyNames.map(name => validateProperty(component, name, trigger))
    );

    return results.every(result => result);
}

export function clearErrors(component: any): void {
    const errorProperty = getValidationErrorProperty(component);
    const errors = component.getProperty(errorProperty);
    if (errors && typeof errors === 'object') {
        component.setProperty(errorProperty, {});
        if (!component.isServer) {
            component.requestUpdate();
        }
    }
}

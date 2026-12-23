import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import { createContext } from '@cossackframework/renderer';
import { parseFormData } from './forms';
import { flash, flashInput } from './flash';
import { StoreRuleMap, validateObject, type ObjectValidationResult } from './validation';
import type { CossackRuntimeInfo } from './component-types';

export const EnvContext = createContext<any>(undefined);
export const UserContext = createContext<any>(undefined);
export const RequestContext = createContext<Context | undefined>(undefined);
export const RuntimeContext = createContext<CossackRuntimeInfo>({ platform: 'web' });

export type HydratedContext = {
    req: {
        param: (key?: string) => any;
        path: string;
        query: (key?: string) => any;
        url?: string;
    }
}

/** `true` (default) keeps validation errors for the next request. `input` lists fields for `old()`. */
export type FlashOptions = boolean | { input?: readonly string[] | false; errors?: boolean };

function resolveFlashOptions(flash: FlashOptions | undefined): { input: readonly string[] | false; errors: boolean } {
    if (flash === false) return { input: false, errors: false };
    if (flash === true || flash === undefined) return { input: false, errors: true };
    return {
        input: Array.isArray(flash.input) ? flash.input : false,
        errors: flash.errors !== false,
    };
}

/** Without `rules`, the data is only cast to `T` and not checked. */
export type GetFormDataOptions<T> = {
    rules?: StoreRuleMap<T>;
    flash?: FlashOptions;
    /** Largest body in bytes, files included. A larger one answers 413. Default: 8 MiB. */
    maxBytes?: number;
};

export const FORM_DATA_MAX_BYTES = 8 * 1024 * 1024;

type BodyCache = Record<string, Promise<unknown> | undefined>;

/** Do not cancel an oversized body here: that conflicts with the runtime's own body reader on Node. */
async function boundedFormData(req: Context['req'], limit: number): Promise<FormData> {
    const cache = (req as unknown as { bodyCache?: BodyCache }).bodyCache;
    const raw = req.raw;
    if (cache && Object.keys(cache).length > 0) return fromBodyCache(req, cache);
    const tooLarge = () => new HTTPException(413, { message: 'The form is too large.' });
    const declaredHeader = raw.headers.get('content-length')?.trim();
    const declared = declaredHeader && /^\d+$/.test(declaredHeader) ? Number(declaredHeader) : undefined;
    if (declared !== undefined && declared > limit) throw tooLarge();
    if (!raw.body) return raw.formData();
    const reader = raw.body.getReader();
    // The buffer grows with the data, because `Content-Length` can be false.
    let buffer = new Uint8Array(Math.min(INITIAL_FORM_BUFFER, limit));
    let size = 0;
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            const end = size + next.value.byteLength;
            if (end > limit) throw tooLarge();
            if (end > buffer.length) {
                let length = buffer.length || 1;
                while (length < end) length *= 2;
                const grown = new Uint8Array(Math.min(length, limit));
                grown.set(buffer.subarray(0, size));
                buffer = grown;
            }
            buffer.set(next.value, size);
            size = end;
        }
    } finally {
        reader.releaseLock();
    }
    const form = formFrom(raw.headers.get('content-type'), buffer.subarray(0, size));
    if (cache) cache.formData = form;
    return form;
}

const INITIAL_FORM_BUFFER = 64 * 1024;

function formFrom(type: string | null, body: BodyInit): Promise<FormData> {
    const headers = new Headers();
    if (type) headers.set('content-type', type);
    return new Request('http://form.invalid/', { method: 'POST', headers, body }).formData();
}

async function fromBodyCache(req: Context['req'], cache: BodyCache): Promise<FormData> {
    if (cache.formData) return cache.formData as Promise<FormData>;
    const type = req.raw.headers.get('content-type');
    const bytes = cache.arrayBuffer ?? cache.blob ?? cache.text;
    if (!bytes) throw new HTTPException(400, { message: 'This request is not a form.' });
    const form = bytes.then(body => formFrom(type, body as BodyInit)).catch(() => { throw new HTTPException(400, { message: 'This request is not a form.' }); });
    cache.formData = form;
    return form;
}

export interface CossackContext {
    getFormData<T>(opts?: GetFormDataOptions<T> & { rules?: undefined }): Promise<T>;
    /** With `rules`, returns `{ valid, data, errors, flatErrors }`. */
    getFormData<T>(opts: GetFormDataOptions<T> & { rules: StoreRuleMap<T> }): Promise<ObjectValidationResult<T>>;
    getFormData<T>(opts: GetFormDataOptions<T>): Promise<T | ObjectValidationResult<T>>;
}

export function createCossackContext(
    context: Context | HydratedContext,
    isServer: boolean
): Context {
    return new Proxy(context, {
        get(target, prop) {
            if (prop === 'getFormData') {
                if (!isServer) {
                    throw new Error('[Cossack] context.getFormData is only available on the server.');
                }
                return async <T = Record<string, unknown>>(opts?: GetFormDataOptions<T>) => {
                    const req = (target as Context).req;
                    const data = parseFormData(await boundedFormData(req, opts?.maxBytes ?? FORM_DATA_MAX_BYTES)) as T;
                    const { input: flashInputOn, errors: flashErrorsOn } = resolveFlashOptions(opts?.flash);
                    if (!opts?.rules) {
                        if (flashInputOn) {
                            flashInput(data as unknown as Record<string, unknown>, { fields: flashInputOn });
                        }
                        return data;
                    }
                    const result = await validateObject(data, opts.rules);
                    if (flashInputOn) {
                        flashInput(result.data as unknown as Record<string, unknown>, { fields: flashInputOn });
                    }
                    // An empty object is truthy, so error banners would show after a success.
                    if (flashErrorsOn && Object.keys(result.flatErrors).length > 0) {
                        flash('errors', result.errors);
                    }
                    return result;
                };
            }

            if (prop === 'req') {
                return target.req;
            }

            if (isServer) {
                // Hono's Context has private fields, so the receiver must be the original object.
                const value = Reflect.get(target, prop, target);
                return typeof value === 'function' ? value.bind(target) : value;
            }

            throw new Error(`[Cossack] context.${String(prop)} is only available on the server.`);
        },
        set(target, prop, value) {
            if (!isServer) throw new Error(`[Cossack] context.${String(prop)} is only available on the server.`);
            return Reflect.set(target, prop, value, target);
        },
    }) as Context;
}

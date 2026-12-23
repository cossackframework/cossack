import { ClientVisibleError } from '@cossackframework/core';

export type CmsErrorCode =
    | 'CMS_UNAUTHENTICATED'
    | 'CMS_FORBIDDEN'
    | 'CMS_NOT_FOUND'
    | 'CMS_CONFLICT'
    | 'CMS_VALIDATION'
    | 'CMS_UNAVAILABLE'
    | 'CMS_UNCERTAIN'
    | 'CMS_LIMIT'
    | 'CMS_SCHEMA_MISMATCH';

const STATUS: { [C in CmsErrorCode]: number } = {
    CMS_UNAUTHENTICATED: 401, CMS_FORBIDDEN: 403, CMS_NOT_FOUND: 404, CMS_CONFLICT: 409,
    CMS_VALIDATION: 422, CMS_UNAVAILABLE: 503, CMS_UNCERTAIN: 503, CMS_LIMIT: 413, CMS_SCHEMA_MISMATCH: 500,
};

/** The message reaches the browser, so keep secrets out of it. */
export class CmsError extends ClientVisibleError {
    readonly code: CmsErrorCode;
    readonly status: number;
    readonly fields?: { readonly [field: string]: string };
    readonly requestId?: string;
    /** The error lasts until someone acts, so callers must not serve an earlier answer. */
    readonly lasting?: boolean;
    constructor(code: CmsErrorCode, message: string, details: { fields?: { [field: string]: string }; requestId?: string; cause?: unknown; lasting?: boolean } = {}) {
        super(message);
        if (details.cause !== undefined) Object.defineProperty(this, 'cause', { value: details.cause, configurable: true, writable: true });
        this.name = 'CmsError';
        this.code = code;
        this.status = STATUS[code];
        if (details.fields) this.fields = Object.freeze({ ...details.fields });
        if (details.requestId) this.requestId = details.requestId;
        if (details.lasting) this.lasting = true;
    }
}

export function isCmsError(error: unknown, code?: CmsErrorCode): error is CmsError {
    return error instanceof CmsError && (code === undefined || error.code === code);
}

export class RpcError extends Error {
    readonly code: string;
    readonly requestId?: string;
    readonly status?: number;
    readonly fieldErrors?: Record<string, unknown>;

    constructor(code: string, message: string, details: { requestId?: string; status?: number; cause?: unknown; fieldErrors?: Record<string, unknown> } = {}) {
        super(message, details.cause === undefined ? undefined : { cause: details.cause });
        this.name = 'RpcError';
        this.code = code;
        this.requestId = details.requestId;
        this.status = details.status;
        this.fieldErrors = details.fieldErrors;
    }
}

/** Throw it from a `@Server` method to show its message to the user. Other messages stay hidden. */
export class ClientVisibleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClientVisibleError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ActionValidationError extends ClientVisibleError {
    /** Two copies of this module can be loaded, so `instanceof` is not enough. */
    readonly validationCode = 'COSSACK_VALIDATION_FAILED';
    readonly fieldErrors: Record<string, unknown>;

    constructor(fieldErrors: Record<string, unknown>, message = 'Validation failed.') {
        super(message);
        this.name = 'ClientVisibleError';
        this.fieldErrors = fieldErrors;
    }
}

export function isActionValidationError(value: unknown): value is ActionValidationError {
    return value instanceof ActionValidationError
        || (typeof value === 'object' && value !== null
            && (value as { validationCode?: unknown }).validationCode === 'COSSACK_VALIDATION_FAILED');
}


export function isClientVisibleError(value: unknown): value is ClientVisibleError {
  if (value instanceof ClientVisibleError) return true;
  if (value instanceof Error && (value as { name?: string }).name === 'ClientVisibleError') {
    return true;
  }
  return false;
}

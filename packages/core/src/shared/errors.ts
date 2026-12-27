/** Throw it from a `@Server` method to show its message to the user. Other messages stay hidden. */
export class ClientVisibleError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ClientVisibleError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** The key is the path of a field, such as `address.city`. `_` is an error of the whole value. */
export type FieldErrors = Record<string, string>;

/** Throw it from a `@Server` method to show errors at the fields of a form. */
export class ActionValidationError extends ClientVisibleError {
    /** Two copies of this module can be loaded, so `instanceof` is not enough. */
    readonly validationCode = 'COSSACK_VALIDATION_FAILED';
    readonly fieldErrors: FieldErrors;

    constructor(fieldErrors: FieldErrors, message = 'Validation failed.') {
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

/** The field errors of a failed call, or `undefined` for another error. */
export function fieldErrorsOf(error: unknown): FieldErrors | undefined {
    if (typeof error !== 'object' || error === null) return undefined;
    const { validationCode, code, fieldErrors } = error as { validationCode?: unknown; code?: unknown; fieldErrors?: unknown };
    if (validationCode !== 'COSSACK_VALIDATION_FAILED' && code !== 'COSSACK_VALIDATION_FAILED') return undefined;
    const errors: FieldErrors = Object.create(null);
    if (typeof fieldErrors === 'object' && fieldErrors !== null) {
        for (const [path, message] of Object.entries(fieldErrors)) if (typeof message === 'string') errors[path] = message;
    }
    return errors;
}

export function isClientVisibleError(value: unknown): value is ClientVisibleError {
  if (value instanceof ClientVisibleError) return true;
  if (value instanceof Error && (value as { name?: string }).name === 'ClientVisibleError') {
    return true;
  }
  return false;
}

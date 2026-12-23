import { input, type InputOf } from '@cossackframework/core/input';

// 191 matches the `users.email` column. 1024 bytes is the limit of the password hasher.
const email = input.string({ required: true, email: true, maxLength: 191 });
const password = input.string({ required: true, minLength: 8, maxLength: 1024 })
    .refine(value => new TextEncoder().encode(value).length <= 1024, 'Password exceeds its size limit.');

const turnstile = input.string({ maxLength: 4096 }).optional();

export const loginInput = input.object({ email, password, turnstile });
export type LoginInput = InputOf<typeof loginInput>;

export const registerInput = input.object({ name: input.string({ maxLength: 191 }), email, password, turnstile });
export type RegisterInput = InputOf<typeof registerInput>;

export const setupInput = input.object({ code: input.string({ required: true, maxLength: 512 }), name: input.string({ maxLength: 191 }), email, password });
export type SetupInput = InputOf<typeof setupInput>;

export const resetRequestInput = input.object({ email, turnstile });
export type ResetRequestInput = InputOf<typeof resetRequestInput>;

export const resetPasswordInput = input.object({ token: input.string({ required: true, maxLength: 191 }), password, confirm: input.string({ required: true, maxLength: 1024 }) });
export type ResetPasswordInput = InputOf<typeof resetPasswordInput>;


export function returnPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512 || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (value === '/auth' || value.startsWith('/auth/') || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

import { input, type InputOf } from '@cossackframework/core/input';

// 191 matches the `users.email` column. 1024 bytes is the limit of the password hasher.
export const email = input.string({ required: true, email: true, maxLength: 191, message: () => __('Enter a valid email') });
export const password = input.string({ required: true, minLength: 8, message: () => __('Password must be at least 8 characters') })
    .refine(value => new TextEncoder().encode(value).length <= 1024, () => __('This password is too long'));

const turnstile = input.string({ maxLength: 4096 }).optional();

export const loginInput = input.object({ email, password, turnstile });
export type LoginInput = InputOf<typeof loginInput>;

export const magicLinkInput = input.object({ email, turnstile });
export type MagicLinkInput = InputOf<typeof magicLinkInput>;

export const registerInput = input.object({ name: input.string({ maxLength: 191 }), email, password, turnstile });
export type RegisterInput = InputOf<typeof registerInput>;

export const setupInput = input.object({ code: input.string({ required: true, maxLength: 512, message: () => __('Enter the setup code') }), name: input.string({ maxLength: 191 }), email, password });
export type SetupInput = InputOf<typeof setupInput>;

export const resetRequestInput = input.object({ email, turnstile });
export type ResetRequestInput = InputOf<typeof resetRequestInput>;

export const resetPasswordInput = input.object({
    token: input.string({ required: true, maxLength: 191, message: () => __('Invalid or expired reset link') }), password, confirm: input.string(),
}).refine(value => value.password === value.confirm, { path: 'confirm', message: () => __('The passwords do not match') });
export type ResetPasswordInput = InputOf<typeof resetPasswordInput>;


export function returnPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512 || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (value === '/auth' || value.startsWith('/auth/') || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

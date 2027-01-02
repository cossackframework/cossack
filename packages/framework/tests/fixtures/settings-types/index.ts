import '@cossackframework/framework';

interface Store { read(): string }
declare module '@cossackframework/core' {
    interface CossackRegister { env: { GREETING: string; DB: Store; CACHE?: Store } }
}

export const registered: Store = binding('DB');
export const text: string = binding('GREETING');
export const present: Store = binding('CACHE');
export const optional: Store | null = binding('CACHE', null);
export const named: { run(): void } = binding<{ run(): void }>('OTHER');
export const namedOptional: { run(): void } | null = binding<{ run(): void }>('OTHER', null);
// @ts-expect-error The environment does not have this name.
binding('DBB');
// @ts-expect-error The environment does not have this name.
binding('DBB', null);
// @ts-expect-error `null` is the only default.
binding('DB', undefined);
// @ts-expect-error The value can be null.
export const checked: Store = binding('CACHE', null);
// @ts-expect-error The value is a string.
export const wrong: number = binding('GREETING');
// @ts-expect-error The environment does not have this name, and the type of the constant does not give one.
export const guessed: Store = binding('DBB');
export const variable: string = env('APP_NAME');

import '@cossackframework/framework';

interface Store { read(): string }

export const typed: Store = binding<Store>('DB');
export const optional: Store | null = binding<Store>('DB', null);
export const any: number = binding('DB');

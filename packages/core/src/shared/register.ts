/** Types of your project. Add them with `declare module '@cossackframework/core'`. */
export interface CossackRegister {}

/** The type of the variables and bindings of your server. `binding('DB')` uses it. */
export type RegisteredEnv = CossackRegister extends { env: infer Env } ? Env : any;

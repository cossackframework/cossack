/** Types of your project. Add them with `declare module '@cossackframework/core'`. */
export interface CossackRegister {}

/** The type of `this.env`. */
export type RegisteredEnv = CossackRegister extends { env: infer Env } ? Env : any;

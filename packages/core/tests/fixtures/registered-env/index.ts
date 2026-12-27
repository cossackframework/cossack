import { Cossack, CossackService } from '@cossackframework/core';

interface Env { GREETING: string }
declare module '@cossackframework/core' {
    interface CossackRegister { env: Env }
}

export class Page extends Cossack {
    async init() {
        const greeting: string = this.env.GREETING;
        // @ts-expect-error The environment does not have this name.
        void this.env.GREETNG;
        return greeting;
    }
}
export class Service extends CossackService {
    greeting(): string {
        // @ts-expect-error The value is a string.
        const wrong: number = this.env.GREETING;
        void wrong;
        return this.env.GREETING;
    }
}

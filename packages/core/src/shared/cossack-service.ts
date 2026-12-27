import type { Context } from 'hono';
import type { RedirectStatusCode } from 'hono/utils/http-status';
import type { RegisteredEnv } from './register';
import type { User } from './user';
import type { ServiceScope } from './service-scope';
import type { CossackContext } from './context';

/** Base class for services that use the request context, the user or `env`. */
export abstract class CossackService {
    private __cossackServiceScope?: ServiceScope;

    public __cossackBindServiceScope(scope: ServiceScope): void {
        this.__cossackServiceScope = scope;
    }

    protected get c(): Context & CossackContext {
        const context = this.__cossackServiceScope?.getRequestContext().context;
        if (!context) throw new Error('[Cossack] Service request context is unavailable outside SSR/RPC.');
        return context as Context & CossackContext;
    }

    protected get user(): User | undefined {
        return this.__cossackServiceScope?.getRequestContext().user;
    }

    protected get env(): RegisteredEnv {
        return this.__cossackServiceScope?.getRequestContext().env as RegisteredEnv;
    }

    protected redirect(url: string, status: RedirectStatusCode = 302): Response {
        return this.c.redirect(url, status);
    }
}

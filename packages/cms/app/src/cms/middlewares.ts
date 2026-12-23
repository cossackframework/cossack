import type { MiddlewareHandler } from 'hono';
// Import this before `../auth`. The page registry needs `auth` to be fully loaded.
import { cmsMiddleware, cmsPrincipal } from './middleware';
import { auth } from '../auth';
import { authGuard } from '../middlewares/auth';

/** The order matters: `auth` reads users from the CMS host. Add your own middleware after these. */
export const cmsMiddlewares: MiddlewareHandler[] = [cmsMiddleware, auth.middleware, cmsPrincipal, authGuard];

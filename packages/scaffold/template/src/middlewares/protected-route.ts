import { createAuthorizer } from '@cossackframework/auth';
import { defineServerMiddleware } from '@cossackframework/core';
import { isTransportPath } from '@cossackframework/core/transport-routes';

const authorizer = createAuthorizer({
  onUnauthorized: (c, reason) => {
    // A server call needs an error code, not a redirect to the login page.
    if (isTransportPath(c.req.path, 'rpc', 'upload', 'websocket')) {
      return c.json({ error: reason === 'unauthenticated' ? 'Authentication required' : 'Forbidden',
        code: reason === 'unauthenticated' ? 'COSSACK_RPC_UNAUTHENTICATED' : 'COSSACK_RPC_FORBIDDEN' },
        reason === 'unauthenticated' ? 401 : 403);
    }
    return c.redirect(config('auth.redirectAfterLogout'));
  },
});

export const requireProtectedUser = defineServerMiddleware(authorizer.requireUser);

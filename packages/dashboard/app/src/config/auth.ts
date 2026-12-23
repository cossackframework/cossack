import type { EnvFunction } from '@cossackframework/framework/config';
import { authOptions } from '../auth-options';

export interface AuthConfig {
  redirectAfterLogin: string;
  redirectAfterLogout: string;
}

declare module '@cossackframework/framework/config' {
  interface CossackConfigRegistry {
    auth: AuthConfig;
  }
}

export default ({ env }: { env: EnvFunction }): AuthConfig => ({
  redirectAfterLogin: env('AUTH_REDIRECT_AFTER_LOGIN', authOptions.redirectAfterLogin),
  redirectAfterLogout: env('AUTH_REDIRECT_AFTER_LOGOUT', '/auth/login'),
});

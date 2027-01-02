import type { EnvFunction } from '../config.js';

export interface AppConfig {
    name: string;
    env: string;
    debug: boolean;
    url: string;
    timezone: string;
    locale: string;
    fallback_locale: string;
    key: string;
}

// Gives config('app.name') its type.
declare module '@cossackframework/framework/config' {
    interface CossackConfigRegistry {
        app: AppConfig;
    }
}

export default ({ env }: { env: EnvFunction }): AppConfig => ({
    name: env('APP_NAME', 'Cossack'),
    env: env('APP_ENV', 'production'),
    debug: env('APP_DEBUG', 'false') === 'true' || env('APP_DEBUG', '') === '1',
    url: env('APP_URL', 'https://cossack.dev'),
    timezone: 'UTC',
    locale: env('APP_LOCALE', 'en'),
    fallback_locale: env('APP_FALLBACK_LOCALE', 'en'),
    key: env('APP_SECRET', ''),
});

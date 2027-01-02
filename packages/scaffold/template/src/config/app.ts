// Read these values with config('app.name'). env() reads a variable, and fails when it has no value and no default.
import type { EnvFunction } from '@cossackframework/framework/config';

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

// Add a key here too, so config() knows its type.
declare module '@cossackframework/framework/config' {
    interface CossackConfigRegistry {
        app: AppConfig;
    }
}

export default ({ env }: { env: EnvFunction }): AppConfig => ({
    name: env('APP_NAME', 'Cossack'),
    env: env('APP_ENV', 'production'),
    debug: env('APP_DEBUG', 'false') === 'true' || env('APP_DEBUG', '') === '1',
    url: env('APP_URL', 'http://localhost'),
    timezone: 'UTC',
    locale: env('APP_LOCALE', 'en'),
    fallback_locale: env('APP_FALLBACK_LOCALE', 'en'),
    key: env('APP_SECRET', ''),
});

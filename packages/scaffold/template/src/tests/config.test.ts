import { describe, expect, it } from 'vitest';
import appConfig from '@/config/app';

function configWith(values: Record<string, string>) {
  return appConfig({ env: ((name: string, fallback?: string) => values[name] ?? fallback) as never });
}

describe('app config', () => {
  it('reads the name from the environment', () => {
    expect(configWith({ APP_NAME: 'My app' }).name).toBe('My app');
  });

  it('keeps debug off by default', () => {
    expect(configWith({}).debug).toBe(false);
  });
});

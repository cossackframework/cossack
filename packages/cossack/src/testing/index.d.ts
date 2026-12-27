import type { TestApp, TestAppOptions } from '@cossackframework/core/testing';

export type { TestApp, TestAppOptions, TestPage } from '@cossackframework/core/testing';

export interface ProjectTestAppOptions extends TestAppOptions {
  /** Bindings and variables that replace those of the test. */
  env?: Record<string, unknown>;
  /** Applies the migrations of `src/migrations` first. Default: `true`. */
  migrate?: boolean;
}

/** Starts the project in the test, with an empty database, and returns a visitor for it. */
export function testApp(options?: ProjectTestAppOptions): Promise<TestApp & { readonly env: Record<string, any> }>;

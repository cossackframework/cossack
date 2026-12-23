import 'reflect-metadata';
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  enterRender,
  exitRender,
  isRendering,
  assertNotRendering,
} from '../src/shared/server-fn';
import { composeHead, mergeHead } from '../src/shared/head';
import type { HeadContext, HeadValue } from '../src/shared/head';
import { Cossack } from '../src/shared/cossack';
import { Page } from '../src/shared/decorators';
import type { TemplateResult } from '@cossackframework/renderer';

describe('render-phase guard', () => {
  afterEach(() => {
    while (isRendering()) exitRender();
    vi.unstubAllEnvs();
  });

  it('enterRender/exitRender nest and report isRendering correctly', () => {
    expect(isRendering()).toBe(false);
    enterRender();
    expect(isRendering()).toBe(true);
    enterRender();
    expect(isRendering()).toBe(true);
    exitRender();
    expect(isRendering()).toBe(true);
    exitRender();
    expect(isRendering()).toBe(false);
  });

  it('exitRender does not underflow past zero', () => {
    exitRender();
    exitRender();
    expect(isRendering()).toBe(false);
  });

  it('assertNotRendering throws in development when rendering', () => {
    vi.stubEnv('DEV', true);
    enterRender();
    expect(() => assertNotRendering()).toThrowError(/render phase/);
    exitRender();
  });

  it('assertNotRendering warns (not throws) in production when rendering', () => {
    vi.stubEnv('DEV', false);
    const original = console.warn;
    const warnings: string[] = [];
    console.warn = (msg: string) => warnings.push(String(msg));
    try {
      enterRender();
      expect(() => assertNotRendering()).not.toThrow();
      expect(warnings.some((w) => w.includes('render phase'))).toBe(true);
      exitRender();
    } finally {
      console.warn = original;
    }
  });

  it('warns instead of throwing in a production browser bundle (no NODE_ENV)', () => {
    // Browsers have no process.env.
    vi.stubEnv('DEV', false);
    vi.stubEnv('NODE_ENV', undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      enterRender();
      expect(() => assertNotRendering()).not.toThrow();
      expect(() => new (class extends Cossack<{}> {})().__cossackAssertNotRendering('load')).not.toThrow();
      expect(warn).toHaveBeenCalledTimes(2);
      exitRender();
    } finally {
      warn.mockRestore();
    }
  });

  it('throws in development even when NODE_ENV is production', () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('NODE_ENV', 'production');
    enterRender();
    expect(() => assertNotRendering()).toThrowError(/render phase/);
    expect(() => new (class extends Cossack<{}> {})().__cossackAssertNotRendering('load')).toThrowError(/render phase/);
    exitRender();
  });

  it('assertNotRendering is a no-op when not rendering', () => {
    vi.stubEnv('DEV', true);
    expect(() => assertNotRendering()).not.toThrow();
  });
});

describe('render-phase guard — head()', () => {
  afterEach(() => {
    while (isRendering()) exitRender();
    vi.unstubAllEnvs();
  });

  it('isRendering is true while composeHead runs head() on the server', () => {
    let observed: boolean | null = null;
    const page = {
      head(_ctx: HeadContext): HeadValue {
        observed = isRendering();
        return {};
      },
    };
    composeHead(page, [], { head: () => ({}) });
    expect(observed).toBe(true);
  });

  it('isRendering is false again after composeHead completes', () => {
    composeHead({ head: () => ({}) }, [], { head: () => ({}) });
    expect(isRendering()).toBe(false);
  });

  it('a @Server stub invoked from head() trips the guard during composeHead', () => {
    vi.stubEnv('DEV', true);
    const page = {
      head(_ctx: HeadContext): HeadValue {
        assertNotRendering();
        return {};
      },
    };
    expect(() => composeHead(page, [], { head: () => ({}) })).toThrowError(/render phase/);
  });

  it('guards direct _getWrappedTemplate() calls (router/ssg/client composition paths)', () => {
    vi.stubEnv('DEV', true);

    let observedDuringRender: boolean | null = null;
    @Page({})
    class GuardProbe extends Cossack<{}> {
      render(): TemplateResult | null {
        observedDuringRender = isRendering();
        return null;
      }
    }
    const instance = new GuardProbe();

    expect(isRendering()).toBe(false);

    instance._getWrappedTemplate();

    expect(observedDuringRender).toBe(true);
    expect(isRendering()).toBe(false);
  });
});

describe('head development diagnostics', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  const emptyContext = () => ({ title: '', description: '', image: '', meta: [], links: [], scripts: [], tags: [] });

  it('warns about misplaced tags in a development browser bundle (no NODE_ENV)', () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('NODE_ENV', undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mergeHead(emptyContext(), { meta: [{ tag: 'link', attributes: { rel: 'canonical', href: '/' } }] });
    expect(warn).toHaveBeenCalledOnce();
  });

  it('stays silent in production', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('NODE_ENV', 'development');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mergeHead(emptyContext(), { meta: [{ tag: 'link', attributes: { rel: 'canonical', href: '/' } }] });
    expect(warn).not.toHaveBeenCalled();
  });
});

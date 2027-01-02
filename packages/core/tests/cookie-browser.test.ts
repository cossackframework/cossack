// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { cookie } from '../src/index';

it('says that cookie() works only on the server', () => {
    expect(() => cookie()).toThrow('`cookie()` works only on the server');
});

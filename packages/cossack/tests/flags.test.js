import { describe, it, expect } from 'vitest';
import { parseFlags } from '../src/flags.js';

describe('parseFlags', () => {
  it('preserves explicit false and lets the last boolean value win', () => {
    expect(parseFlags(['--force=false', '--dry-run=false']).flags).toEqual({
      force: false, 'dry-run': false,
    });
    expect(parseFlags(['--force', '--force=false']).flags.force).toBe(false);
    expect(parseFlags(['--force=false', '--force']).flags.force).toBe(true);
  });

  it('rejects ambiguous boolean values', () => {
    expect(() => parseFlags(['--force=maybe'])).toThrow('--force expects true or false');
  });
  it('treats --no-index as a boolean flag', () => {
    const long = parseFlags(['--no-index', 'hello']);
    expect(long.flags['no-index']).toBe(true);
    expect(long.args).toEqual(['hello']);
  });

  it('treats command help flags as booleans before positional arguments', () => {
    expect(parseFlags(['--help', 'node'])).toEqual({
      flags: { help: true },
      args: ['node'],
    });
    expect(parseFlags(['-h', 'cloudflare'])).toEqual({
      flags: { h: true },
      args: ['cloudflare'],
    });
  });

  it('gives the target of Studio a value and treats no-open as a boolean', () => {
    expect(parseFlags(['--target', 'remote', '--no-open', '--port', '5000'])).toEqual({
      flags: { target: 'remote', 'no-open': true, port: '5000' },
      args: [],
    });
  });
});

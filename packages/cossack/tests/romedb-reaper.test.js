import { describe, expect, it } from 'vitest';
import { reapStaleRomeDBServices, staleServices, testFolder } from './fixtures/romedb-reaper.js';

const tmpdir = '/tmp';
const processes = [
  { pid: 10, args: 'romedb serve /tmp/cossack-runtime-build-abc/storage/romedb/app.romedb --port 4323 --token-file /tmp/cossack-runtime-build-abc/storage/romedb/token' },
  { pid: 11, args: 'romedb serve --directory /tmp/cossack-runtime-build-abc/storage/romedb/sites --create --port 4324' },
  { pid: 12, args: '/home/me/.local/bin/romedb serve /tmp/cossack-romedb-XyZ123/test.romedb --create --port 41000 --token-file /tmp/cossack-romedb-XyZ123/token' },
  { pid: 13, args: 'romedb serve --directory /tmp/cossack-romedb-dir-Qwe/ --create --port 41001 --token-file /tmp/cossack-romedb-dir-Qwe/romedb.token' },
  // Live: its folder still exists.
  { pid: 14, args: 'romedb serve /tmp/cossack-runtime-build-live/storage/romedb/app.romedb --port 4325' },
  // Not test services.
  { pid: 20, args: 'romedb serve /home/me/app/storage/romedb/app.romedb --port 4323' },
  { pid: 21, args: 'romedb serve --directory /home/me/Sites/fastdb/.local/tmp/romedb-directory-sdk-kMqQXr/sites --create --port 46247' },
  { pid: 22, args: 'node vitest --run tests/generated-runtime-cms.test.js /tmp/cossack-runtime-build-abc' },
  { pid: 23, args: 'grep romedb serve /tmp/cossack-runtime-build-abc' },
  { pid: 24, args: 'romedb serve /tmp/cossack-runtime-build-/x.romedb' },
];
const exists = async folder => folder === '/tmp/cossack-runtime-build-live';

describe('the stale RomeDB service reaper', () => {
  it('finds the test folder a serve command names', () => {
    expect(testFolder(processes[0].args, tmpdir)).toBe('/tmp/cossack-runtime-build-abc');
    expect(testFolder(processes[1].args, tmpdir)).toBe('/tmp/cossack-runtime-build-abc');
    expect(testFolder(processes[2].args, tmpdir)).toBe('/tmp/cossack-romedb-XyZ123');
    expect(testFolder(processes[3].args, tmpdir)).toBe('/tmp/cossack-romedb-dir-Qwe');
    expect(testFolder(processes[5].args, tmpdir)).toBeUndefined();
    expect(testFolder(processes[6].args, tmpdir)).toBeUndefined();
    expect(testFolder('romedb serve /tmp/cossack-runtime-build-abc/app.romedb', '/var/tmp')).toBeUndefined();
    expect(testFolder('romedb serve /tmp/cossack-runtime-build-/x.romedb', tmpdir)).toBeUndefined();
  });

  it('lists only romedb serve processes whose test folder is gone', async () => {
    const stale = await staleServices(processes, { tmpdir, exists });
    expect(stale).toEqual([
      { pid: 10, folder: '/tmp/cossack-runtime-build-abc' },
      { pid: 11, folder: '/tmp/cossack-runtime-build-abc' },
      { pid: 12, folder: '/tmp/cossack-romedb-XyZ123' },
      { pid: 13, folder: '/tmp/cossack-romedb-dir-Qwe' },
    ]);
  });

  it('kills them and ignores ones that exited meanwhile', async () => {
    const killed = [];
    const kill = pid => {
      killed.push(pid);
      if (pid === 11) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
    };
    const stale = await reapStaleRomeDBServices({ list: async () => processes, exists, kill, tmpdir });
    expect(stale.map(entry => entry.pid)).toEqual([10, 11, 12, 13]);
    expect(killed).toEqual([10, 11, 12, 13]);
    await expect(reapStaleRomeDBServices({ list: async () => processes, exists, kill: () => { throw new Error('EPERM'); }, tmpdir })).rejects.toThrow('EPERM');
  });
});

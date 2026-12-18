import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const fixture = fileURLToPath(new URL('./fixtures/process-group.js', import.meta.url));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pids = [];
afterEach(() => { for (const pid of pids.splice(0)) if (alive(pid)) process.kill(pid, 'SIGKILL'); });

/** A process that starts a group: a leader with one child of its own. Resolves with their PIDs. */
async function start(after = '') {
  const leader = `const c=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});console.log(process.pid+' '+c.pid);setInterval(()=>{},1000)`;
  const owner = spawn(process.execPath, ['--input-type=module', '-e', `
    import { spawn } from 'node:child_process';
    import { ownProcessGroup } from ${JSON.stringify(fixture)};
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(leader)}], { stdio: ['ignore', 'pipe', 'inherit'], detached: true });
    const kill = ownProcessGroup(child);
    child.stdout.once('data', data => { process.stdout.write(data); ${after} });
    setInterval(() => {}, 1000);
  `], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(owner, 'exit');
  const [data] = await once(owner.stdout, 'data');
  const group = String(data).trim().split(' ').map(Number);
  pids.push(owner.pid, ...group);
  return { owner, exited, group };
}

describe.skipIf(process.platform === 'win32')('a process group a test owns', () => {
  it.each(['SIGINT', 'SIGTERM'])('ends with the test process on %s', async signal => {
    const { owner, exited, group } = await start();
    expect(group.map(alive)).toEqual([true, true]);
    owner.kill(signal);
    expect((await exited)[1]).toBe(signal);
    await expect.poll(() => group.some(alive)).toBe(false);
  });

  it('ends when the test process exits', async () => {
    const { exited, group } = await start('setTimeout(() => process.exit(0), 50);');
    await exited;
    await expect.poll(() => group.some(alive)).toBe(false);
  });

  it('gets a signal for the leader and its children', async () => {
    const { owner, group } = await start(`setTimeout(() => kill('SIGKILL'), 50);`);
    await expect.poll(() => group.some(alive)).toBe(false);
    expect(alive(owner.pid)).toBe(true);
  });
});

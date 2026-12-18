// A dev server started with `detached: true` leads its own process group, so a signal can reach
// the children it starts (`romedb serve`). A terminal's Ctrl+C does not reach that group any
// more, so the group also has to end with this process.
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/**
 * Own the process group that `child` leads: it gets SIGTERM when this process ends before the
 * child does. Returns a function that sends a signal to the whole group.
 */
export function ownProcessGroup(child) {
  const kill = signal => { try { process.kill(-child.pid, signal); } catch { child.kill(signal); } };
  const onExit = () => kill('SIGTERM');
  const onSignal = signal => {
    release();
    kill('SIGTERM');
    // The signal ends this process unless another handler owns it.
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
  const release = () => {
    process.removeListener('exit', onExit);
    for (const signal of SIGNALS) process.removeListener(signal, onSignal);
  };
  process.once('exit', onExit);
  for (const signal of SIGNALS) process.on(signal, onSignal);
  child.once('exit', release);
  return kill;
}

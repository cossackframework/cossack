const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

export function ownProcessGroup(child) {
  const kill = signal => { try { process.kill(-child.pid, signal); } catch { child.kill(signal); } };
  const onExit = () => kill('SIGTERM');
  const onSignal = signal => {
    release();
    kill('SIGTERM');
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

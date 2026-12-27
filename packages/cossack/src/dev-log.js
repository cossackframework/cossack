import fs from 'node:fs';
import path from 'node:path';

export const DEV_FOLDER = '.cossack/dev';
const LIMIT = 1024 * 1024;
const ACTIVE = Symbol.for('cossack.dev-log');
const ENTRY = /^(?=\d\d:\d\d:\d\d\.\d{3} (?:out|err) )/m;
const PROBLEM = /^\S+ err |\b(?:[A-Z]\w*)?(?:Error|Exception)\b|\berror\b|\bfailed\b|\b(?:COSSACK|CMS)_[A-Z0-9_]+/;

function record(file) {
  let size = 0;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  fs.writeFileSync(path.join(path.dirname(file), '.gitignore'), '*\n');
  const streams = [[process.stdout, 'out'], [process.stderr, 'err']].map(([stream, name]) => {
    const write = stream.write;
    stream.write = function (chunk, ...rest) {
      const text = (typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
      if (text) {
        const line = `${new Date().toISOString().slice(11, 23)} ${name} ${text}\n`;
        try {
          if ((size += Buffer.byteLength(line)) > LIMIT) {
            const kept = fs.readFileSync(file, 'utf8').slice(-LIMIT / 2);
            fs.writeFileSync(file, kept.slice(Math.max(kept.search(ENTRY), 0)));
            size = fs.statSync(file).size;
          }
          fs.appendFileSync(file, line);
        } catch { /* The folder was deleted. */ }
      }
      return write.call(stream, chunk, ...rest);
    };
    return () => { stream.write = write; };
  });
  return () => { for (const restore of streams) restore(); };
}

/** Writes the output and the address of the development server to `.cossack/dev`, for `cossack logs` and `cossack call`. */
export function cossackDevLog(root) {
  const folder = path.join(root, DEV_FOLDER), server = path.join(folder, 'server.json');
  return {
    name: 'cossack-dev-log',
    apply: 'serve',
    // Vite prints the errors of the browser in the terminal.
    config: () => ({ server: { forwardConsole: { unhandledErrors: true, logLevels: ['error', 'warn'] } } }),
    configureServer({ httpServer, config }) {
      if (!httpServer) return;
      process[ACTIVE] ??= record(path.join(folder, 'log'));
      httpServer.once('listening', () => {
        const { port } = httpServer.address();
        fs.writeFileSync(server, JSON.stringify({ url: `http${config.server.https ? 's' : ''}://localhost:${port}`, pid: process.pid, startedAt: new Date().toISOString() }));
      });
      const remove = () => { try { if (JSON.parse(fs.readFileSync(server, 'utf8')).pid === process.pid) fs.rmSync(server); } catch { /* Already removed. */ } };
      httpServer.once('close', remove);
      process.once('exit', remove);
    },
  };
}

const missing = () => Object.assign(new Error('The development server is not running. Start it with cossack dev.'), { code: 'COSSACK_DEV_SERVER_MISSING' });

export function readDevServer(root) {
  let server;
  try { server = JSON.parse(fs.readFileSync(path.join(root, DEV_FOLDER, 'server.json'), 'utf8')); } catch { throw missing(); }
  try { process.kill(server.pid, 0); } catch (error) { if (error.code !== 'EPERM') throw missing(); }
  return server;
}

export function devLogSize(root) {
  try { return fs.statSync(path.join(root, DEV_FOLDER, 'log')).size; } catch { return 0; }
}

/** The last entries of the log. It stays after the server stops. */
export function readDevLog(root, { limit = 50, errors = false, from = 0 } = {}) {
  let text;
  try { text = fs.readFileSync(path.join(root, DEV_FOLDER, 'log')).subarray(from).toString('utf8'); }
  catch { throw missing(); }
  const entries = text.split(ENTRY).map(entry => entry.trimEnd()).filter(entry => entry && (!errors || PROBLEM.test(entry)));
  return entries.slice(-limit).map(entry => entry.length > 4000 ? `${entry.slice(0, 4000)}…` : entry);
}

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface RomeDBTestService {
    readonly url: string;
    readonly token: string;
    readonly version: string;
    stop(): Promise<void>;
}

/**
 * Locate a RomeDB executable: `COSSACK_TEST_ROMEDB_BIN`, then `romedb` on PATH.
 * Returns undefined when neither exists, so live suites can skip.
 */
export function findRomeDBBinary(): string | undefined {
    const configured = process.env.COSSACK_TEST_ROMEDB_BIN;
    if (configured) return configured;
    const probe = spawnSync('romedb', ['--version'], { encoding: 'utf8' });
    return probe.status === 0 ? 'romedb' : undefined;
}

/**
 * True when live RomeDB suites should run: an executable exists, or
 * `COSSACK_TEST_REQUIRE_LIVE=1` demands them (they then fail instead of skipping).
 */
export function liveRomeDBTests(): boolean {
    return findRomeDBBinary() !== undefined || process.env.COSSACK_TEST_REQUIRE_LIVE === '1';
}

/**
 * Run `start` on a free port. Another process can take the port before `romedb serve` binds it,
 * above all with test files running in parallel, so that failure tries another port.
 */
export async function onFreePort<T>(start: (port: number) => Promise<T>, attempts = 5): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try { return await start(await freePort()); }
        catch (error) {
            if (attempt >= attempts || !/Address already in use|AddrInUse/.test(String(error))) throw error;
        }
    }
}

/** Start `romedb serve` on a free loopback port, on `file` or a new database in a temporary directory. */
export function startRomeDBService(options: { binary?: string; timeoutMs?: number; file?: string } = {}): Promise<RomeDBTestService> {
    const binary = options.binary ?? findRomeDBBinary();
    if (!binary) throw new Error('No RomeDB executable: set COSSACK_TEST_ROMEDB_BIN or put romedb on PATH.');
    const version = spawnSync(binary, ['--version'], { encoding: 'utf8' }).stdout.trim().replace(/^romedb\s+/, '');
    return onFreePort(port => serveDatabase(binary, version, port, options));
}

async function serveDatabase(binary: string, version: string, port: number, options: { timeoutMs?: number; file?: string }): Promise<RomeDBTestService> {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'cossack-romedb-'));
    const tokenFile = path.join(directory, 'token');
    const database = options.file ? [options.file] : [path.join(directory, 'test.romedb'), '--create'];
    const child = spawn(binary, ['serve', ...database, '--port', String(port), '--token-file', tokenFile], { stdio: ['ignore', 'pipe', 'pipe'] });
    track(child);
    let output = '';
    child.stdout?.on('data', chunk => { output += chunk; });
    child.stderr?.on('data', chunk => { output += chunk; });
    const url = `http://127.0.0.1:${port}/v1/database`;
    const deadline = Date.now() + (options.timeoutMs ?? 10_000);
    let token = '';
    while (Date.now() < deadline) {
        if (child.exitCode !== null) break;
        token = (await readFile(tokenFile, 'utf8').catch(() => '')).trim();
        if (token && await reachable(url, token)) {
            return { url, token, version, stop: () => stop(child, directory) };
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    await stop(child, directory);
    throw new Error(`RomeDB service did not start: ${output.slice(0, 2000)}`);
}

export interface RomeDBTestDirectory {
    /** The organization URL, `http://127.0.0.1:PORT/v1/organizations/{org}`. */
    readonly url: string;
    readonly token: string;
    readonly directory: string;
    /** Create a database (or return the one with this name) and return its URL. */
    createDatabase(name: string): Promise<string>;
    stop(): Promise<void>;
}

/** True when the executable has `romedb serve --directory` (RomeDB 0.2.12 and later). */
export function servesDirectories(binary = findRomeDBBinary()): boolean {
    if (!binary) return false;
    const help = spawnSync(binary, ['serve', '--help'], { encoding: 'utf8' });
    return `${help.stdout}${help.stderr}`.includes('--directory');
}

/** Start `romedb serve --directory` on a free loopback port, over `directory` or a new temporary one. It is removed on stop. */
export function startRomeDBDirectory(options: { binary?: string; timeoutMs?: number; directory?: string } = {}): Promise<RomeDBTestDirectory> {
    const binary = options.binary ?? findRomeDBBinary();
    if (!binary) throw new Error('No RomeDB executable: set COSSACK_TEST_ROMEDB_BIN or put romedb on PATH.');
    return onFreePort(port => serveDirectory(binary, port, options));
}

async function serveDirectory(binary: string, port: number, options: { timeoutMs?: number; directory?: string }): Promise<RomeDBTestDirectory> {
    const directory = options.directory ?? await mkdtemp(path.join(os.tmpdir(), 'cossack-romedb-dir-'));
    const tokenFile = path.join(directory, 'romedb.token');
    const child = spawn(binary, ['serve', '--directory', directory, '--create', '--port', String(port), '--token-file', tokenFile], { stdio: ['ignore', 'pipe', 'pipe'] });
    track(child);
    let output = '';
    child.stdout?.on('data', chunk => { output += chunk; });
    child.stderr?.on('data', chunk => { output += chunk; });
    const deadline = Date.now() + (options.timeoutMs ?? 10_000);
    while (Date.now() < deadline && child.exitCode === null) {
        const url = /Organization URL: (\S+)/.exec(output)?.[1];
        const token = (await readFile(tokenFile, 'utf8').catch(() => '')).trim();
        if (url && token && await reachable(`${url}/databases`, token)) {
            return {
                url, token, directory,
                async createDatabase(name) {
                    const response = await fetch(`${url}/databases`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
                    const body = await response.json() as { url?: string; error?: string };
                    if (!response.ok || !body.url) throw new Error(`create database ${name}: ${response.status} ${body.error ?? ''}`);
                    return body.url;
                },
                stop: () => stop(child, directory),
            };
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    // A caller's folder stays for the next port; it goes on stop, once the service has started.
    await stop(child, options.directory ? undefined : directory);
    throw new Error(`RomeDB directory service did not start: ${output.slice(0, 2000)}`);
}

async function reachable(url: string, token: string): Promise<boolean> {
    try {
        const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
        await response.body?.cancel();
        return response.ok;
    } catch { return false; }
}

/**
 * Services this process started and has not stopped. They get SIGTERM when the process exits,
 * including on SIGINT/SIGTERM (an interrupted vitest run), so no `romedb serve` outlives its test.
 */
const running = new Set<ChildProcess>();

function track(child: ChildProcess): void {
    running.add(child);
    child.once('exit', () => running.delete(child));
    if (running.size === 1 && !exitHandlersInstalled) {
        exitHandlersInstalled = true;
        process.once('exit', terminateAll);
        for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, onSignal);
    }
}

let exitHandlersInstalled = false;

function terminateAll(): void {
    for (const child of running) if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
}

/** Stop the services, then let the signal end the process unless another handler owns it. */
function onSignal(signal: NodeJS.Signals): void {
    terminateAll();
    process.removeListener(signal, onSignal);
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
}

async function stop(child: ChildProcess, directory: string | undefined): Promise<void> {
    if (child.exitCode === null) {
        const exited = new Promise(resolve => child.once('exit', resolve));
        child.kill('SIGTERM');
        const timer = setTimeout(() => child.kill('SIGKILL'), 5_000);
        await exited;
        clearTimeout(timer);
    }
    if (directory) await rm(directory, { recursive: true, force: true });
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            server.close(() => typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port')));
        });
    });
}

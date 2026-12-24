// @ts-check
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const SITE_PORTS = 10;

export function localService(url) {
    if (!url || !/^http:\/\//i.test(url)) return undefined;
    const parsed = new URL(url);
    if (!LOOPBACK.has(parsed.hostname)) return undefined;
    const pathname = parsed.pathname.replace(/\/$/, '');
    if (pathname && pathname !== '/v1/database') return undefined;
    return { origin: parsed.origin, port: Number(parsed.port || 80) };
}

export async function startLocalRomeDB(options) {
    const service = localService(options.url);
    if (!service) return undefined;
    const root = options.root ?? process.cwd();
    const storage = path.join(root, 'storage/romedb');
    const tokenFile = path.join(storage, 'token');
    const log = options.log ?? (message => console.log(`[romedb] ${message}`));
    if (await answers(service.origin)) {
        const token = await readToken(tokenFile);
        log(`using the service at ${service.origin}`);
        return token ? { token, started: false, stop: async () => {} } : undefined;
    }
    const binary = options.binary ?? process.env.ROMEDB_BIN ?? 'romedb';
    if (spawnSync(binary, ['--version'], { stdio: 'ignore' }).status !== 0) {
        throw new Error(`ROMEDB_URL is ${options.url}, but no romedb executable was found. Install the RomeDB CLI, set ROMEDB_BIN, or set ROMEDB_URL to a file path such as storage/romedb/app.romedb.`);
    }
    await fs.mkdir(storage, { recursive: true, mode: 0o700 });
    const file = path.join(storage, 'app.romedb');
    const create = await fs.access(file).then(() => false, () => true);
    const child = spawn(binary, ['serve', file, ...(create ? ['--create'] : []), '--port', String(service.port), '--token-file', tokenFile], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
    const stop = stopper(child);
    const token = await ready(child, service.origin, () => readToken(tokenFile), options.timeoutMs, stop);
    log(`started romedb serve for ${path.relative(root, file)} at ${service.origin}`);
    return { token, started: true, stop };
}

export async function startLocalSites(options) {
    const root = options.root ?? process.cwd();
    const directory = path.join(root, 'storage/romedb/sites');
    const tokenFile = path.join(directory, 'romedb.token');
    const log = options.log ?? (message => console.log(`[romedb] ${message}`));
    const organization = async () => {
        try {
            const manifest = JSON.parse(await fs.readFile(path.join(directory, 'romedb-directory.json'), 'utf8'));
            return typeof manifest?.organizationId === 'string' ? manifest.organizationId : '';
        } catch { return ''; }
    };
    /** @param {string} origin */
    const credentials = async origin => {
        const [token, id] = [await readToken(tokenFile), await organization()];
        return token && id ? { url: `${origin}/v1/organizations/${id}`, token } : undefined;
    };
    const first = `http://127.0.0.1:${options.port}`;
    if (await answers(first)) {
        const found = await credentials(first);
        if (!found) log(`another service answers at ${first}; set ROMEDB_SITES_URL and ROMEDB_SITES_TOKEN for added sites`);
        return found ? { ...found, started: false, stop: async () => {} } : undefined;
    }
    const binary = options.binary ?? process.env.ROMEDB_BIN ?? 'romedb';
    const help = spawnSync(binary, ['serve', '--help'], { encoding: 'utf8' });
    if (help.status !== 0 || !`${help.stdout}${help.stderr}`.includes('--directory')) {
        log('this romedb cannot serve a directory of databases (RomeDB 0.2.12 can), so the network cannot add sites');
        return undefined;
    }
    await fs.mkdir(path.dirname(directory), { recursive: true, mode: 0o700 });
    for (let attempt = 0; ; attempt++) {
        const origin = `http://127.0.0.1:${options.port + attempt}`;
        const child = spawn(binary, ['serve', '--directory', directory, '--create', '--port', String(options.port + attempt)], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
        let errors = '';
        child.stderr.on('data', data => {
            if (String(data).includes('AddrInUse')) errors += data;
            else process.stderr.write(data);
        });
        const closed = new Promise(resolve => child.once('close', resolve));
        const stop = stopper(child);
        try {
            const found = await ready(child, origin, () => credentials(origin), options.timeoutMs, stop);
            log(`started romedb serve --directory ${path.relative(root, directory)} for added sites at ${origin}`);
            return { ...found, started: true, stop };
        } catch (error) {
            await closed;
            if (!errors || attempt + 1 === SITE_PORTS) throw error;
        }
    }
}

/** Synchronous, so it works in a process 'exit' handler. */
function stopper(child) {
    process.once('exit', () => { if (child.exitCode === null) child.kill('SIGTERM'); });
    return () => new Promise(resolve => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve(undefined);
        child.once('exit', () => resolve(undefined));
        child.kill('SIGTERM');
    });
}

async function ready(child, origin, read, timeoutMs, stop) {
    const deadline = Date.now() + (timeoutMs ?? 20_000);
    while (Date.now() < deadline && child.exitCode === null) {
        const found = await read();
        if (found && await answers(origin)) return found;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    await stop();
    throw new Error(`romedb serve did not answer at ${origin}.`);
}

export function romedbDev(options = {}) {
    return {
        name: 'cossack:romedb-dev',
        apply: 'serve',
        async config(config) {
            const root = path.resolve(options.root ?? config.root ?? process.cwd());
            const url = options.url ?? process.env.ROMEDB_URL ?? await readVar(root, 'ROMEDB_URL');
            if (!localService(url)) return;
            const key = `${root}\n${url}`;
            if (!running.has(key)) {
                const starting = startLocalRomeDB({ url, root });
                running.set(key, starting);
                starting.catch(() => running.delete(key));
            }
            const service = await running.get(key);
            if (!service) return;
            process.env.ROMEDB_TOKEN = service.token;
            if (process.env.ROMEDB_SITES_URL || await readVar(root, 'ROMEDB_SITES_URL')) return;
            const sitesKey = `${key}\nsites`;
            if (!running.has(sitesKey)) {
                const starting = startLocalSites({ port: (localService(url)?.port ?? 4321) + 1, root });
                running.set(sitesKey, starting);
                starting.catch(() => running.delete(sitesKey));
            }
            const sites = await running.get(sitesKey);
            if (sites && 'url' in sites) {
                process.env.ROMEDB_SITES_URL = sites.url;
                process.env.ROMEDB_SITES_TOKEN = sites.token;
            }
        },
    };
}

/** @type {Map<string, ReturnType<typeof startLocalRomeDB> | ReturnType<typeof startLocalSites>>} */
const running = new Map();

/** Adds the tokens of the local service to a Cloudflare configuration. */
export function romedbDevVars(config) {
    const vars = ['ROMEDB_TOKEN', 'ROMEDB_SITES_URL', 'ROMEDB_SITES_TOKEN'].flatMap(name => process.env[name] ? [[name, { type: 'text', value: process.env[name] }]] : []);
    return vars.length ? { ...config, worker: { ...config.worker, env: { ...config.worker?.env, ...Object.fromEntries(vars) } } } : config;
}

/** @param {string} origin */
async function answers(origin) {
    try {
        const response = await fetch(`${origin}/v1/database`, { signal: AbortSignal.timeout(1000) });
        await response.body?.cancel();
        return true;
    } catch { return false; }
}

/** @param {string} file */
async function readToken(file) {
    return (await fs.readFile(file, 'utf8').catch(() => '')).trim();
}

async function readVar(root, name) {
    for (const file of ['.dev.vars', '.env']) {
        const text = await fs.readFile(path.join(root, file), 'utf8').catch(() => '');
        const line = text.split('\n').find(entry => entry.startsWith(`${name}=`));
        if (line !== undefined) return line.slice(name.length + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    }
    return undefined;
}

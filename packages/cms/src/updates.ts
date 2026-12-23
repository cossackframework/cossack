/** The request has only the installed version and the channel. */
export const DEFAULT_UPDATES_URL = 'https://cms.cossack.dev/update';
export const DEFAULT_UPDATES_CHANNEL = 'latest';

export interface UpdatesOptions {
    readonly check?: boolean;
    readonly url?: string;
    readonly channel?: string;
}

export interface UpdateAnswer {
    readonly latest: string;
    readonly published?: string;
    readonly notes?: string;
    readonly security: boolean;
    readonly hostTemplate?: string;
    readonly minimumFrom?: string;
}

export interface UpdateCheck {
    readonly checkedAt: number;
    readonly installed: string;
    readonly channel: string;
    readonly available: UpdateAnswer | null;
    readonly error?: string;
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Returns null when a text is not a version. */
export function compareVersions(a: string, b: string): number | null {
    const left = VERSION.exec(a), right = VERSION.exec(b);
    if (!left || !right) return null;
    for (let index = 1; index <= 3; index++) {
        const difference = Number(left[index]) - Number(right[index]);
        if (difference) return difference;
    }
    if (left[4] === right[4]) return 0;
    if (left[4] === undefined) return 1;
    if (right[4] === undefined) return -1;
    const parts = [left[4].split('.'), right[4].split('.')] as const;
    for (let index = 0; index < Math.max(parts[0].length, parts[1].length); index++) {
        const [x, y] = [parts[0][index], parts[1][index]];
        if (x === undefined) return -1;
        if (y === undefined) return 1;
        if (x === y) continue;
        const numeric = /^\d+$/.test(x) && /^\d+$/.test(y);
        return numeric ? Number(x) - Number(y) : x < y ? -1 : 1;
    }
    return 0;
}

const text = (value: unknown, limit: number): string | undefined => typeof value === 'string' && value.length > 0 && value.length <= limit ? value : undefined;
const httpUrl = (value: unknown): string | undefined => {
    const candidate = text(value, 500);
    if (!candidate) return undefined;
    try { const url = new URL(candidate); return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined; }
    catch { return undefined; }
};

export function parseUpdateAnswer(body: unknown, installed: string): UpdateAnswer | null {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const answer = body as Record<string, unknown>;
    const latest = text(answer.latest, 64);
    if (!latest || !((compareVersions(latest, installed) ?? 0) > 0)) return null;
    const version = (value: unknown) => { const candidate = text(value, 64); return candidate && compareVersions(candidate, candidate) === 0 ? candidate : undefined; };
    const published = text(answer.published, 40);
    const notes = httpUrl(answer.notes), hostTemplate = version(answer.hostTemplate), minimumFrom = version(answer.minimumFrom);
    return {
        latest, security: answer.security === true,
        ...(published && !Number.isNaN(Date.parse(published)) ? { published } : {}),
        ...(notes ? { notes } : {}), ...(hostTemplate ? { hostTemplate } : {}), ...(minimumFrom ? { minimumFrom } : {}),
    };
}

export function updateCheckUrl(options: { url: string; channel: string }, installed: string): string {
    const url = new URL(options.url);
    url.searchParams.set('version', installed);
    url.searchParams.set('channel', options.channel);
    return url.toString();
}

export async function checkForUpdate(options: {
    installed: string; url: string; channel: string; now: number; previous?: UpdateCheck | null;
    fetch?: typeof globalThis.fetch; timeoutMs?: number;
}): Promise<UpdateCheck> {
    const base = { checkedAt: options.now, installed: options.installed, channel: options.channel };
    const kept = options.previous?.available && (compareVersions(options.previous.available.latest, options.installed) ?? 0) > 0 ? options.previous.available : null;
    try {
        const response = await (options.fetch ?? globalThis.fetch)(updateCheckUrl(options, options.installed), {
            headers: { accept: 'application/json' }, redirect: 'follow', signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
        });
        if (!response.ok) { await response.body?.cancel().catch(() => undefined); return { ...base, available: kept, error: `The update server answered ${response.status}.` }; }
        return { ...base, available: parseUpdateAnswer(await response.json(), options.installed) };
    } catch (error) {
        return { ...base, available: kept, error: error instanceof Error ? error.message : 'The update server did not answer.' };
    }
}

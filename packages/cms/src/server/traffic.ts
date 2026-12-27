import { ClientError, type RomeDB, type Statement } from '@cossackframework/romedb';
import { crawlerOf } from '../seo';

export type VisitKind = 'entry' | 'archive' | 'home' | 'term' | 'author' | 'search' | 'markdown' | 'llms' | 'sitemap' | 'robots' | 'feed' | 'not-found' | 'other';

export interface CrawlerVisits {
    readonly agent: string;
    readonly group: string;
    readonly total: number;
    readonly byKind: { readonly [kind: string]: number };
    readonly lastDay: string;
}

export interface NotFoundRow {
    readonly path: string;
    readonly hits: number;
    readonly firstAt: number;
    readonly lastHitAt: number;
    readonly referrer: string;
}

const WRITE = { kind: 'cms.traffic', retryConflicts: 3 } as const;
const PATH = /^\/[^\s]{0,499}$/;
const NOISE = /\.(?:php|asp|aspx|env|git|sql|bak|xml|json|js|css|map|ico|png|jpe?g|gif|svg|woff2?|ttf)$|^\/(?:wp-|xmlrpc|\.well-known|cgi-bin|vendor\/|admin\/|phpmyadmin)/i;

/** Counts stay in memory this long. A server that stops loses them. */
const FLUSH_MS = 60_000;
const BUFFERED = 100;

export class CmsTraffic {
    readonly #db: RomeDB;
    readonly #now: () => number;
    #visits = new Map<string, { day: string; agent: string; group: string; kind: VisitKind; count: number }>();
    #missing = new Map<string, { path: string; hits: number; first: number; last: number; referrer: string }>();
    #flushedAt = Number.NEGATIVE_INFINITY;

    constructor(db: RomeDB, options: { now?: () => number } = {}) {
        this.#db = db;
        this.#now = options.now ?? Date.now;
    }

    static crawler(userAgent: string | null | undefined): { agent: string; group: string } | null {
        return crawlerOf(userAgent ?? '');
    }

    async recordVisit(userAgent: string | null | undefined, kind: VisitKind): Promise<boolean> {
        const crawler = crawlerOf(userAgent ?? '');
        if (!crawler) return false;
        const day = new Date(this.#now()).toISOString().slice(0, 10);
        const key = `${day} ${crawler.agent} ${kind}`;
        const visit = this.#visits.get(key);
        if (visit) visit.count++;
        else this.#visits.set(key, { day, agent: crawler.agent, group: crawler.group, kind, count: 1 });
        await this.#flushDue();
        return true;
    }

    async #flushDue(): Promise<void> {
        if (this.#now() - this.#flushedAt >= FLUSH_MS || this.#visits.size + this.#missing.size >= BUFFERED) await this.flush();
    }

    /** Writes the counts that are in memory. */
    async flush(): Promise<void> {
        const visits = [...this.#visits.values()], missing = [...this.#missing.values()];
        this.#flushedAt = this.#now();
        if (!visits.length && !missing.length) return;
        this.#visits = new Map();
        this.#missing = new Map();
        await this.#db.write([
            ...visits.map((visit): Statement => ({
                rql: 'INSERT INTO cms_crawler_visits (day, agent, grp, kind, count) VALUES ($day, $agent, $group, $kind, $count) ON CONFLICT (day, agent, kind) DO UPDATE SET count = count + excluded.count',
                params: { $day: visit.day, $agent: visit.agent, $group: visit.group, $kind: visit.kind, $count: visit.count },
            })),
            ...missing.map((row): Statement => ({
                rql: 'INSERT INTO cms_not_found (path, hits, first_at, last_hit_at, referrer) VALUES ($path, $hits, $first, $last, $referrer) ON CONFLICT (path) DO UPDATE SET hits = hits + excluded.hits, last_hit_at = excluded.last_hit_at, referrer = CASE WHEN excluded.referrer = \'\' THEN referrer ELSE excluded.referrer END',
                params: { $path: row.path, $hits: row.hits, $first: row.first, $last: row.last, $referrer: row.referrer },
            })),
        ], WRITE).catch(swallowMissing);
    }

    async visits(days = 14): Promise<CrawlerVisits[]> {
        await this.flush();
        const since = new Date(this.#now() - days * 86_400_000).toISOString().slice(0, 10);
        const result = await this.#db.read([{ rql: 'SELECT agent, grp, kind, sum(count), max(day) FROM cms_crawler_visits WHERE day >= $since GROUP BY agent, grp, kind LIMIT 2000', params: { $since: since } }]).catch(swallowMissing);
        const byAgent = new Map<string, { agent: string; group: string; total: number; byKind: { [kind: string]: number }; lastDay: string }>();
        for (const [agent, group, kind, count, lastDay] of result?.results[0]?.rows ?? []) {
            const entry = byAgent.get(agent as string) ?? { agent: agent as string, group: group as string, total: 0, byKind: {}, lastDay: '' };
            const n = Number(count as bigint);
            entry.total += n;
            entry.byKind[kind as string] = (entry.byKind[kind as string] ?? 0) + n;
            if (String(lastDay) > entry.lastDay) entry.lastDay = String(lastDay);
            byAgent.set(agent as string, entry);
        }
        return [...byAgent.values()].sort((a, b) => b.total - a.total);
    }

    async recordNotFound(path: string, referrer?: string | null): Promise<boolean> {
        const clean = path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
        if (!PATH.test(clean) || NOISE.test(clean)) return false;
        const now = this.#now();
        const from = typeof referrer === 'string' && /^https?:\/\//.test(referrer) ? referrer.slice(0, 500) : '';
        const row = this.#missing.get(clean);
        if (row) { row.hits++; row.last = now; row.referrer = from || row.referrer; }
        else this.#missing.set(clean, { path: clean, hits: 1, first: now, last: now, referrer: from });
        await this.#flushDue();
        return true;
    }

    async notFound(options: { limit?: number } = {}): Promise<NotFoundRow[]> {
        await this.flush();
        const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
        const result = await this.#db.read([{ rql: 'SELECT path, hits, first_at, last_hit_at, referrer FROM cms_not_found ORDER BY hits DESC, last_hit_at DESC LIMIT $limit', params: { $limit: limit } }]).catch(swallowMissing);
        return (result?.results[0]?.rows ?? []).map(([path, hits, firstAt, lastHitAt, referrer]) => ({ path: path as string, hits: Number(hits as bigint), firstAt: Number(firstAt as bigint), lastHitAt: Number(lastHitAt as bigint), referrer: (referrer as string) ?? '' }));
    }

    async forgetNotFound(path: string): Promise<void> {
        this.#missing.delete(path);
        await this.#db.write([{ rql: 'DELETE FROM cms_not_found WHERE path = $path', params: { $path: path } }], WRITE).catch(swallowMissing);
    }

    async prune(): Promise<void> {
        await this.flush();
        const now = this.#now();
        const day = new Date(now - 90 * 86_400_000).toISOString().slice(0, 10);
        const old = await this.#db.read([
            { rql: 'SELECT 1 FROM cms_crawler_visits WHERE day < $day LIMIT 1', params: { $day: day } },
            { rql: 'SELECT 1 FROM cms_not_found WHERE last_hit_at < $before AND hits < 3 LIMIT 1', params: { $before: now - 30 * 86_400_000 } },
            { rql: 'SELECT path FROM cms_not_found ORDER BY hits DESC, last_hit_at DESC LIMIT 1 OFFSET $kept', params: { $kept: NOT_FOUND_KEPT } },
        ]).catch(swallowMissing);
        if (!old) return;
        if (old.results[0]!.rows.length) await this.#db.write([{ rql: 'DELETE FROM cms_crawler_visits WHERE day < $day', params: { $day: day } }], WRITE);
        if (old.results[1]!.rows.length) await this.#db.write([{ rql: 'DELETE FROM cms_not_found WHERE last_hit_at < $before AND hits < 3', params: { $before: now - 30 * 86_400_000 } }], WRITE);
        if (!old.results[2]!.rows.length) return;
        for (let round = 0; round < 20; round++) {
            const removed = await this.#db.write([{ rql: 'DELETE FROM cms_not_found WHERE path IN (SELECT path FROM cms_not_found ORDER BY hits DESC, last_hit_at DESC LIMIT 500 OFFSET $kept)', params: { $kept: NOT_FOUND_KEPT } }], WRITE);
            if (removed.results[0]!.affected < 500n) return;
        }
    }
}

/** Any visitor can add a row. */
const NOT_FOUND_KEPT = 5000;

function swallowMissing(error: unknown): undefined {
    if (error instanceof ClientError && /cms_crawler_visits|cms_not_found|no such table|not found/i.test(error.message)) return undefined;
    throw error;
}

import type { Context } from 'hono';
import { getClientIp } from '@cossackframework/core';
import type { MailTransport } from '@cossackframework/cms/server/internal';

export interface DevMail {
    readonly site: string;
    readonly to: string;
    readonly from: string;
    readonly subject: string;
    readonly text: string;
    readonly html: string;
    readonly replyTo?: string;
    readonly sentAt: number;
}

const sent: DevMail[] = [];
const KEPT = 200;

/** Keeps each email in memory and prints it. Read them at `GET /api/cms/dev/mail`. */
export function devMailTransport(site: string, transport: MailTransport | undefined): MailTransport {
    return {
        async send(message) {
            sent.push({ site, to: message.to, from: message.from, subject: message.subject, text: message.text, html: message.html,
                ...(message.replyTo ? { replyTo: message.replyTo } : {}), sentAt: Date.now() });
            if (sent.length > KEPT) sent.splice(0, sent.length - KEPT);
            console.log(`[cms] mail to ${message.to}: ${message.subject}\n${message.text}\n`);
            return transport?.send(message);
        },
    };
}

const keptOnly = new WeakSet<object>();

export function markMailKeptOnly<T extends object>(host: T): T {
    keptOnly.add(host);
    return host;
}

export function mailKeptOnly(host: object): boolean {
    return keptOnly.has(host);
}

export function devMail(to?: string): DevMail[] {
    const wanted = to?.trim().toLowerCase();
    return sent.filter(mail => !wanted || mail.to.toLowerCase() === wanted);
}

export function clearDevMail(): void {
    sent.length = 0;
}

const PROXY_HEADERS = ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip'];
const LOOPBACK = /^(?:127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;

export function devMailOpen(c: Context, appUrl: string | undefined): boolean {
    // A client chooses the Host header, so the addresses must be local too.
    const addresses = [...PROXY_HEADERS.flatMap(name => c.req.header(name)?.split(',') ?? []), getClientIp(c)].filter(address => address !== undefined && address !== 'anonymous');
    return local(appUrl) && local(c.req.url) && !c.req.header('forwarded') && addresses.every(address => LOOPBACK.test(address!.trim()));
}

function local(address: string | undefined): boolean {
    let host: string;
    try { host = address ? new URL(address).hostname : ''; } catch { return false; }
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
}

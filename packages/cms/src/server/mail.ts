import type { HookRegistry } from '@cossackframework/core/hooks';
import { mailBeforeSend, mailMessageOf, MAIL_KINDS, type MailKind, type MailMessage, type MailSendInput } from '../hooks';
import { mailHtml } from '../mail';

export interface MailTransport {
    send(message: MailMessage): Promise<unknown>;
}

export interface OutgoingMail {
    readonly to: string;
    readonly from?: string;
    readonly subject: string;
    readonly text: string;
    readonly replyTo?: string;
    readonly kind?: MailKind;
    readonly plugin?: string;
}

export interface CmsMailer {
    readonly from: string;
    /** Returns false when a filter cancels the message. Transport errors are thrown. */
    send(message: OutgoingMail): Promise<boolean>;
}

export interface SiteMailerOptions {
    readonly transport: MailTransport;
    readonly from: string;
    readonly site: string;
    readonly hooks: Pick<HookRegistry, 'applyFilters'>;
    readonly settings: () => Promise<Readonly<Record<string, unknown>>>;
    readonly siteUrl: () => string | undefined;
}

const ACTIONS: Partial<Record<MailKind, string>> = {
    verification: 'Confirm your email', reset: 'Reset your password', 'magic-link': 'Sign in', invitation: 'Set your password', comment: 'Open the page', note: 'Open the notes',
};

export function siteMailer(options: SiteMailerOptions): CmsMailer {
    return {
        from: options.from,
        async send(message) {
            const kind: MailKind = (MAIL_KINDS as readonly string[]).includes(message.kind ?? '') ? message.kind! : 'other';
            const subject = message.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
            const settings = await options.settings().catch(() => ({} as Readonly<Record<string, unknown>>));
            const text = (key: string) => typeof settings[key] === 'string' ? settings[key] as string : '';
            const siteUrl = options.siteUrl()?.trim() || undefined;
            const logo = mailLogo([text('email.logo'), text('general.logo'), text('general.appIcon'), text('general.favicon')], siteUrl);
            const html = mailHtml({
                subject, text: message.text,
                site: { title: text('general.siteTitle'), ...(siteUrl ? { url: siteUrl } : {}), ...(logo ? { logo } : {}) },
                footer: text('email.footer'), accent: text('email.accentColor'), lang: text('languages.default'), ...(ACTIONS[kind] ? { action: ACTIONS[kind] } : {}),
            });
            const laid: MailMessage = { to: message.to, from: message.from ?? options.from, subject, text: message.text, html, ...(message.replyTo ? { replyTo: message.replyTo } : {}) };
            const input: MailSendInput = { kind, plugin: kind === 'plugin' ? message.plugin ?? null : null, site: options.site };
            const final = await options.hooks.applyFilters(mailBeforeSend, laid as MailMessage | null, input).then(
                value => mailMessageOf(value, laid, kind),
                error => { console.warn(`[cms] a ${mailBeforeSend.name} filter failed, so the ${kind} email to ${laid.to} goes out as laid out`, error); return laid; });
            if (!final) return false;
            await options.transport.send(final);
            return true;
        },
    };
}

/** Many email apps do not show SVG. */
function mailLogo(candidates: readonly string[], siteUrl: string | undefined): string | undefined {
    for (const [index, candidate] of candidates.entries()) {
        const value = candidate.trim();
        if (!value || (index > 0 && /\.svg(?:[?#]|$)/i.test(value))) continue;
        try {
            const url = new URL(value, siteUrl);
            if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
        } catch { }
    }
    return undefined;
}

import { defineAction, defineFilter } from '@cossackframework/core/hooks';
import type { RecordShape } from './records';
import type { Block } from './blocks';
import type { FormField, FormValues, NotificationRule, SubmissionShape } from './form-builder';
import type { CommentStatus } from './comments';
import type { MenuItem } from './menus';
import type { TermShape } from './taxonomy';

export interface WriteActor {
    readonly kind: 'user' | 'system' | 'anonymous';
    readonly id: string;
}

export interface BeforeWriteInput {
    readonly resource: string;
    readonly action: 'create' | 'update';
    readonly id: string | null;
    readonly previous: RecordShape | null;
    readonly actor: WriteActor;
}

export type Draft = { readonly [field: string]: unknown };

/** Changes a draft before it is saved. Throw to reject the write. Do no external work here. */
export const beforeWrite = defineFilter<Draft, BeforeWriteInput>('cms.resource.before-write', { version: 1, timeoutMs: 2_000 });

export interface ResourceEvent {
    /** Use this as the idempotency key. It stays the same when a delivery repeats. */
    readonly eventId: string;
    readonly topic: 'resource.created' | 'resource.updated' | 'resource.deleted';
    readonly resource: string;
    readonly id: string;
    readonly revision: number;
    readonly actor: WriteActor;
    readonly at: number;
    /** Null after a delete. Protected and members-only entries come without password and content. */
    readonly record: RecordShape | null;
    readonly previousStatus?: string | null;
}

/** Runs from the outbox after the commit. Deliveries can repeat. */
export const afterCommit = defineAction<ResourceEvent>('cms.resource.after-commit', { version: 1, timeoutMs: 10_000 });

export interface CachePurgeEvent {
    /** Use this as the idempotency key. It stays the same when a delivery repeats. */
    readonly eventId: string;
    readonly topic: 'cache.purge';
    readonly at: number;
    readonly site: string;
    readonly reason: string;
    /** The tag `cms:<site>` alone means every page of the site. */
    readonly tags: readonly string[];
    readonly urls: readonly string[];
}

/** Runs from the outbox when pages change. Deliveries can repeat. */
export const cachePurge = defineAction<CachePurgeEvent>('cms.cache.purge', { version: 1, timeoutMs: 15_000 });

export interface PluginJobEvent {
    readonly eventId: string;
    readonly topic: 'plugin.job';
    readonly at: number;
    readonly plugin: string;
    readonly name: string;
    readonly payload: unknown;
    readonly scheduledAt: number | null;
    readonly key: string | null;
}
export const pluginJob = defineAction<PluginJobEvent>('cms.plugin.job', { version: 1, timeoutMs: 60_000 });

export interface PaymentEvent {
    readonly eventId: string;
    readonly topic: 'payment.event';
    readonly at: number;
    readonly provider: string;
    /** `checkout.pending` means the payment is on its way, such as a bank transfer.
For `refund`, `amount` is the amount of this refund. */
    readonly type: 'checkout.completed' | 'checkout.pending' | 'payment.succeeded' | 'payment.failed' | 'subscription.updated' | 'subscription.cancelled' | 'refund';
    readonly providerType: string;
    readonly checkoutId: string | null;
    readonly fromCheckout: boolean;
    /** True for one event per payment. Count completed orders with it. */
    readonly completes: boolean;
    readonly reference: string | null;
    readonly customerEmail: string | null;
    readonly amount: number | null;
    readonly currency: string | null;
    readonly metadata: { readonly [key: string]: string };
    readonly object: unknown;
}
export const paymentEvent = defineAction<PaymentEvent>('cms.payment.event', { version: 1, timeoutMs: 15_000 });

export interface FormRef {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly inputs: readonly FormField[];
}

export interface SubmissionContext {
    readonly form: FormRef;
    readonly actor: WriteActor;
    readonly ip?: string;
    readonly userAgent?: string;
    readonly page?: string;
}

export type FormErrors = { readonly [name: string]: string };

export const formValidate = defineFilter<FormErrors, SubmissionContext & { readonly values: FormValues }>('cms.form.validate', { version: 1, timeoutMs: 2_000 });

export const formBeforeSubmit = defineFilter<FormValues, SubmissionContext>('cms.form.before-submit', { version: 1, timeoutMs: 2_000 });

export const formPrefill = defineFilter<FormValues, { readonly form: FormRef; readonly actor: WriteActor; readonly query: { readonly [name: string]: string } }>('cms.form.prefill', { version: 1, timeoutMs: 1_000 });

export type FormConfirmation = { readonly kind: 'message'; readonly message: string } | { readonly kind: 'redirect'; readonly url: string };
export const formConfirmation = defineFilter<FormConfirmation, { readonly form: FormRef; readonly submission: SubmissionShape }>('cms.form.confirmation', { version: 1, timeoutMs: 2_000 });

/** Return null to not send the email. */
export interface FormEmail {
    readonly to: readonly string[];
    readonly subject: string;
    readonly text: string;
    readonly replyTo?: string;
}
export const formNotification = defineFilter<FormEmail | null, { readonly form: FormRef; readonly submission: SubmissionShape; readonly rule: NotificationRule }>('cms.form.notification', { version: 1, timeoutMs: 2_000 });

export interface FormSubmittedEvent {
    /** Use this as the idempotency key. It stays the same when a delivery repeats. */
    readonly eventId: string;
    readonly topic: 'form.submitted';
    readonly form: FormRef;
    readonly submission: SubmissionShape;
    readonly actor: WriteActor;
    readonly at: number;
    readonly stored: boolean;
    readonly origin?: string;
}

/** Runs from the outbox after a submission. Deliveries can repeat. */
export const formSubmitted = defineAction<FormSubmittedEvent>('cms.form.submitted', { version: 1, timeoutMs: 10_000 });

export interface TermDraft {
    readonly name: string;
    readonly slug: string;
    readonly description: string;
    readonly parent: string | null;
    readonly icon: string;
    readonly meta: { readonly [field: string]: unknown };
}

export interface TermWriteInput {
    readonly taxonomy: string;
    readonly action: 'create' | 'update';
    readonly id: string | null;
    readonly previous: TermShape | null;
    readonly actor: WriteActor;
}

export const termBeforeSave = defineFilter<TermDraft, TermWriteInput>('cms.term.before-save', { version: 1, timeoutMs: 2_000 });

export interface CommentDraft {
    readonly content: string;
    readonly authorName: string;
    readonly authorEmail: string;
    readonly authorUrl: string;
    readonly status: CommentStatus;
}

export interface CommentWriteInput {
    readonly collection: string;
    readonly entry: string;
    readonly parent: string | null;
    readonly actor: WriteActor;
    readonly ip?: string;
    readonly userAgent?: string;
}

/** Return `status: 'spam'` to hold the comment, or throw to refuse it. */
export const commentBeforeSave = defineFilter<CommentDraft, CommentWriteInput>('cms.comment.before-save', { version: 1, timeoutMs: 3_000 });

export interface MenuWriteInput {
    readonly id: string | null;
    readonly name: string;
    readonly actor: WriteActor;
}

export const menuBeforeSave = defineFilter<readonly MenuItem[], MenuWriteInput>('cms.menu.before-save', { version: 1, timeoutMs: 2_000 });

export const ENTRY_ACTION_IDS = Object.freeze(['edit', 'duplicate', 'trash', 'delete', 'view', 'restore', 'delete-permanently'] as const);
export type BuiltinEntryAction = (typeof ENTRY_ACTION_IDS)[number];

export interface EntryAction {
    readonly id?: string;
    readonly label: string;
    readonly href?: string;
    readonly command?: { readonly plugin: string; readonly name: string };
    readonly danger?: boolean;
    readonly confirm?: string;
}

export interface EntryColumn {
    readonly id: string;
    readonly label: string;
    readonly values: { readonly [recordId: string]: string };
}

export interface EntryListInput {
    readonly resource: string;
    readonly actor: WriteActor;
}

export const entryActions = defineFilter<readonly EntryAction[], EntryListInput & { readonly record: RecordShape }>('cms.dashboard.entry-actions', { version: 1, timeoutMs: 1_000 });
export const entryColumns = defineFilter<readonly EntryColumn[], EntryListInput & { readonly records: readonly RecordShape[] }>('cms.dashboard.entry-columns', { version: 1, timeoutMs: 2_000 });
export const bulkActions = defineFilter<readonly EntryAction[], EntryListInput>('cms.dashboard.bulk-actions', { version: 1, timeoutMs: 1_000 });

export interface DashboardNotice {
    readonly id: string;
    readonly tone: 'info' | 'success' | 'warning' | 'error';
    readonly message: string;
    readonly href?: string;
}

export interface TaskbarItem {
    readonly id: string;
    readonly label: string;
    readonly href: string;
    readonly count?: number;
    readonly tone?: 'info' | 'warning' | 'error';
}

export const dashboardNotices = defineFilter<readonly DashboardNotice[], { readonly actor: WriteActor }>('cms.dashboard.notices', { version: 1, timeoutMs: 1_000 });
export const dashboardTaskbar = defineFilter<readonly TaskbarItem[], { readonly actor: WriteActor }>('cms.dashboard.taskbar', { version: 1, timeoutMs: 1_000 });

export const siteMarkdown = defineFilter<string, { readonly collection: string; readonly id: string; readonly url: string; readonly record: RecordShape }>('cms.site.markdown', { version: 1, timeoutMs: 1_000 });

export interface EntryViewParts {
    readonly title: string;
    readonly excerpt: string;
    readonly before: readonly Block[];
    readonly after: readonly Block[];
}

/** Changes an entry's title, excerpt and nearby blocks. Does not run for a locked entry. */
export const siteEntryView = defineFilter<EntryViewParts, { readonly collection: string; readonly id: string; readonly url: string | null; readonly record: RecordShape; readonly signedIn: boolean }>('cms.site.entry-view', { version: 1, timeoutMs: 1_000 });

export const ENTRY_VIEW_REFUSED_BLOCKS: ReadonlySet<string> = new Set(['core/html']);

export interface RegistrationDraft {
    readonly email: string;
    readonly name: string;
    readonly roles: readonly string[];
    readonly approval: boolean;
    readonly refused: string | null;
}

/** Refuses a registration, sets its roles, or holds it for approval. */
export const userBeforeRegister = defineFilter<RegistrationDraft, { readonly origin: string }>('cms.user.before-register', { version: 1, timeoutMs: 2_000 });

export interface UserRef {
    readonly id: string;
    readonly email: string;
    readonly name: string;
}

export interface UserRegisteredEvent {
    /** Use this as the idempotency key. It stays the same when a delivery repeats. */
    readonly eventId: string;
    readonly topic: 'user.registered';
    readonly at: number;
    readonly user: UserRef;
    readonly state: 'active' | 'verification' | 'approval';
}

export const userRegistered = defineAction<UserRegisteredEvent>('cms.user.registered', { version: 1, timeoutMs: 10_000 });

export interface UserSignedInEvent {
    /** Use this as the idempotency key. It stays the same when a delivery repeats. */
    readonly eventId: string;
    readonly topic: 'user.signed-in';
    readonly at: number;
    readonly user: UserRef;
}

export const userSignedIn = defineAction<UserSignedInEvent>('cms.user.signed-in', { version: 1, timeoutMs: 10_000 });

export interface SiteCreatedEvent {
    /** Use this as the idempotency key. It stays the same when a delivery repeats. */
    readonly eventId: string;
    readonly topic: 'site.created';
    readonly at: number;
    readonly site: { readonly id: string; readonly name: string; readonly host: string | null };
    readonly admin: UserRef;
}

export const siteCreated = defineAction<SiteCreatedEvent>('cms.site.created', { version: 1, timeoutMs: 30_000 });

export function registrationDraftOf(value: unknown, original: RegistrationDraft, roles: ReadonlySet<string>): RegistrationDraft {
    const draft = value && typeof value === 'object' ? value as Partial<RegistrationDraft> : {};
    const name = typeof draft.name === 'string' && draft.name.trim() ? draft.name.trim().slice(0, 191) : original.name;
    const chosen = Array.isArray(draft.roles) ? draft.roles.filter((role): role is string => typeof role === 'string' && roles.has(role)).slice(0, 10) : [...original.roles];
    const refused = typeof draft.refused === 'string' && draft.refused.trim() ? draft.refused.trim().slice(0, 300) : null;
    return { email: original.email, name, roles: [...new Set(chosen)], approval: typeof draft.approval === 'boolean' ? draft.approval : original.approval, refused };
}

export const MAIL_KINDS = Object.freeze(['verification', 'reset', 'magic-link', 'invitation', 'comment', 'note', 'automation', 'form', 'plugin', 'other'] as const);
export type MailKind = (typeof MAIL_KINDS)[number];

export interface MailMessage {
    readonly to: string;
    readonly from: string;
    readonly subject: string;
    readonly text: string;
    readonly html: string;
    readonly replyTo?: string;
}

export interface MailSendInput {
    readonly kind: MailKind;
    readonly plugin: string | null;
    readonly site: string;
}

/** Return null to stop the email. When a filter fails, the original email is sent. */
export const mailBeforeSend = defineFilter<MailMessage | null, MailSendInput>('cms.mail.before-send', { version: 1, timeoutMs: 2_000 });

export const MAIL_LIMITS = Object.freeze({ subject: 300, text: 100_000, html: 300_000 });

/** The other kinds can carry a sign-in link, so a filter must not redirect them. */
const OPEN_RECIPIENTS: ReadonlySet<MailKind> = new Set(['comment', 'note', 'automation', 'form', 'plugin']);
const MAIL_ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export function mailRecipientsLocked(kind: MailKind): boolean {
    return !OPEN_RECIPIENTS.has(kind);
}

export function mailMessageOf(value: unknown, original: MailMessage, kind: MailKind): MailMessage | null {
    if (value === null) return null;
    if (!value || typeof value !== 'object') return original;
    const next = value as { readonly [key in keyof MailMessage]?: unknown };
    const subject = typeof next.subject === 'string' && next.subject.trim() ? next.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, MAIL_LIMITS.subject) : original.subject;
    const text = typeof next.text === 'string' && next.text.trim() && next.text.length <= MAIL_LIMITS.text ? next.text : original.text;
    const html = typeof next.html === 'string' && next.html.trim() && next.html.length <= MAIL_LIMITS.html ? next.html : original.html;
    const address = (candidate: unknown): string | null => typeof candidate === 'string' && candidate.trim().length <= 320 && MAIL_ADDRESS.test(candidate.trim()) ? candidate.trim() : null;
    if (mailRecipientsLocked(kind)) return { to: original.to, from: original.from, subject, text, html, ...(original.replyTo ? { replyTo: original.replyTo } : {}) };
    const to = address(next.to) ?? original.to;
    const replyTo = next.replyTo === undefined || next.replyTo === '' ? undefined : address(next.replyTo) ?? original.replyTo;
    return { to, from: original.from, subject, text, html, ...(replyTo ? { replyTo } : {}) };
}

export const EXTENSION_POINTS = Object.freeze([beforeWrite, afterCommit, cachePurge, paymentEvent, formValidate, formBeforeSubmit, formPrefill, formConfirmation, formNotification, formSubmitted,
    termBeforeSave, commentBeforeSave, menuBeforeSave, entryActions, entryColumns, bulkActions, dashboardNotices, dashboardTaskbar, siteMarkdown, siteEntryView,
    userBeforeRegister, userRegistered, userSignedIn, siteCreated,
    mailBeforeSend]);

const TONES = new Set(['info', 'success', 'warning', 'error']);
const sameSitePath = (value: unknown): value is string => typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && value.length <= 500;

export function dashboardNoticesOf(value: unknown): DashboardNotice[] {
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is DashboardNotice => !!entry && typeof entry === 'object' && typeof entry.id === 'string' && TONES.has(entry.tone)
        && typeof entry.message === 'string' && entry.message.trim().length > 0 && (entry.href === undefined || sameSitePath(entry.href)))
        .slice(0, 10).map(entry => ({ id: entry.id.slice(0, 80), tone: entry.tone, message: entry.message.trim().slice(0, 300), ...(entry.href ? { href: entry.href } : {}) }));
}

export function taskbarItemsOf(value: unknown): TaskbarItem[] {
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is TaskbarItem => !!entry && typeof entry === 'object' && typeof entry.id === 'string' && typeof entry.label === 'string' && entry.label.trim().length > 0
        && sameSitePath(entry.href) && (entry.count === undefined || (Number.isSafeInteger(entry.count) && entry.count >= 0)) && (entry.tone === undefined || (TONES.has(entry.tone) && entry.tone !== 'success')))
        .slice(0, 20).map(entry => ({ id: entry.id.slice(0, 80), label: entry.label.trim().slice(0, 60), href: entry.href, ...(entry.count !== undefined ? { count: entry.count } : {}), ...(entry.tone ? { tone: entry.tone } : {}) }));
}

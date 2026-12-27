import { MAX_STATEMENTS, type Statement, type Value } from '@cossackframework/romedb';
import type { FilterPoint } from '@cossackframework/core/hooks';
import { CmsError, isCmsError } from '../errors';
import { fileType } from '../media';
import { SLUG_PATTERN } from '../fields';
import type { Block } from '../blocks';
import { conditionShows, displayRows, displayValue, emailAddresses, escapeMarkdown, formFiles, formInputs, formSettings, notificationRules, renderMergeTags, submissionOf, submissionResource, submissionResourceName, FORM_UPLOAD_LIMIT_MB, SUBMISSION_STATUSES, validateSubmission, type FormFile, type FormSettings, type FormValues, type MergeContext, type NotificationRule, type SubmissionMeta, type SubmissionShape, type SubmissionStatus, type SubmittedValues } from '../form-builder';
import { FORM_FILE_MAX_MB } from '../form-files';
import {
    formBeforeSubmit, formConfirmation, formNotification, formPrefill, formValidate, type FormConfirmation, type FormEmail, type FormErrors, type FormRef, type FormSubmittedEvent, type WriteActor,
} from '../hooks';
import { hasPermission, PERMISSIONS, principalId, systemPrincipal, type Principal } from '../permissions';
import type { RecordShape } from '../records';
import { declarationHash, resolveResource, storageName, type Resource } from '../resource';
import { migrate, nextGenerationStatement } from './schema';
import { sha256Hex } from './tokens';
import { bound, type ResourceRepository } from './repository';
import type { CmsFile } from './files';
import { uuidv7 } from '@cossackframework/core/internal';
import { readBatches, requestBatches } from './budget';
import type { HostKernel } from './kernel';

export interface CmsMail {
    send(message: { readonly to: string; readonly from: string; readonly subject: string; readonly text: string; readonly replyTo?: string }): Promise<unknown>;
}

export interface LoadedForm {
    readonly record: RecordShape;
    readonly ref: FormRef;
    readonly blocks: readonly Block[];
    readonly settings: FormSettings;
    readonly rules: readonly NotificationRule[];
    readonly enabled: boolean;
    readonly published: boolean;
    readonly resource: Resource;
}

export interface SubmitContext {
    readonly principal: Principal;
    readonly ip?: string;
    readonly userAgent?: string;
    readonly referrer?: string;
    readonly page?: string;
    readonly locale?: string;
    readonly origin?: string;
    readonly trap?: string;
    /** Unix milliseconds on the server clock. Faster submissions count as spam. */
    readonly startedAt?: number;
    readonly botCheck?: () => Promise<boolean>;
    readonly signal?: AbortSignal;
}

export interface SubmitResult {
    readonly form: LoadedForm;
    readonly submission: SubmissionShape;
    readonly confirmation: FormConfirmation;
}

export interface SubmissionList {
    readonly items: readonly SubmissionShape[];
    readonly next?: string;
}

const SYSTEM = systemPrincipal('forms');
const SLUG = new RegExp(`^${SLUG_PATTERN}$`);
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const THROTTLE_MS = 5_000;
const ONCE_CLAIM_MS = 60_000;
const MIN_FILL_MS = 2_000;
const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;
const WRITE = { kind: 'cms.forms', retryConflicts: 5 } as const;
const STATUSES = new Set<string>(SUBMISSION_STATUSES);

function writeActor(principal: Principal): WriteActor {
    return { kind: principal.kind, id: principalId(principal) };
}

export class CmsForms {
    readonly #kernel: HostKernel;
    readonly #mail: CmsMail | undefined;
    readonly #from: string;
    readonly #resources = new Map<string, Resource>();
    readonly #synced = new Map<string, string>();
    readonly #loaded = new Map<string, { key: string; form: LoadedForm }>();
    #warned = false;

    constructor(kernel: HostKernel, options: { mail?: CmsMail; mailFrom?: string } = {}) {
        this.#kernel = kernel;
        this.#mail = options.mail;
        this.#from = options.mailFrom ?? 'no-reply@example.com';
    }

    resourceById(id: string): Resource | undefined {
        return this.#resources.get(id);
    }

    async get(key: string, options: { signal?: AbortSignal } = {}): Promise<LoadedForm | null> {
        const forms = this.#kernel.definitions.repository('cms/forms');
        const context = { principal: SYSTEM, ...(options.signal ? { signal: options.signal } : {}) };
        let record = SLUG.test(key) ? (await forms.list({ where: { slug: key }, limit: 1 }, context)).records[0] ?? null : null;
        if (!record && ID.test(key)) record = await forms.get(key, context);
        return record ? this.load(record) : null;
    }

    async all(): Promise<LoadedForm[]> {
        const records: RecordShape[] = [];
        for (let offset = 0, more = true; more && offset <= 10_000; offset += 100) {
            const page = await this.#kernel.definitions.repository('cms/forms').list({ order: { field: 'title', direction: 'asc' }, limit: 100, offset }, { principal: SYSTEM });
            records.push(...page.records);
            more = page.more === true;
        }
        return Promise.all(records.filter(record => record.status !== 'trash').map(record => this.load(record)));
    }

    async load(record: RecordShape): Promise<LoadedForm> {
        const key = `${record.rev}:${record.updatedAt}:${this.#kernel.definitions.blocks.size}`;
        const cached = this.#loaded.get(record.id);
        if (cached?.key === key && this.#synced.has(cached.form.resource.id)) {
            this.#resources.set(cached.form.resource.id, cached.form.resource);
            return cached.form;
        }
        const form = await this.#build(record);
        this.#loaded.set(record.id, { key, form });
        return form;
    }

    async #build(record: RecordShape): Promise<LoadedForm> {
        const blocks = Array.isArray(record.body) ? record.body as Block[] : [];
        const inputs = formInputs(blocks, this.#kernel.definitions.blocks);
        const settings = formSettings(record.settings);
        const title = typeof record.title === 'string' ? record.title : '';
        const resource = resolveResource(submissionResource({ id: record.id, title }, inputs, { indexed: settings.oncePerEmail ? [settings.oncePerEmail] : [] }), 'cms');
        await this.#sync(resource);
        return Object.freeze({
            record, blocks, settings, resource, enabled: record.enabled !== false, published: record.status === 'published',
            ref: Object.freeze({ id: record.id, slug: typeof record.slug === 'string' ? record.slug : record.id, title, inputs }),
            rules: Object.freeze(notificationRules(record.notifications).filter(rule => rule.enabled !== false)),
        });
    }

    async #sync(resource: Resource): Promise<void> {
        this.#resources.set(resource.id, resource);
        const hash = await declarationHash(resource);
        if (this.#synced.get(resource.id) === hash) return;
        const key = `${resource.id}:${hash}`;
        let syncing = this.#syncing.get(key);
        if (!syncing) {
            syncing = this.#migrate(resource, hash).finally(() => this.#syncing.delete(key));
            this.#syncing.set(key, syncing);
        }
        await syncing;
    }

    readonly #syncing = new Map<string, Promise<void>>();

    async #migrate(resource: Resource, hash: string): Promise<void> {
        // Another isolate can migrate the same table, so read the hash again before a second try.
        for (let attempt = 0; ; attempt++) {
            const state = await this.#kernel.db.read([{ rql: 'SELECT declaration_hash FROM cms_schema_state WHERE resource = $id', params: { $id: resource.id } }]);
            if (state.results[0]!.rows[0]?.[0] === hash) break;
            const report = await migrate(this.#kernel.db, [resource], { now: () => this.#kernel.now(), only: [resource.id] });
            const blocked = report.blocked.filter(problem => problem.resource === resource.id);
            if (!report.failed && !blocked.length) break;
            if (attempt >= 2) throw new CmsError('CMS_UNAVAILABLE', `The form's submissions table could not be updated: ${report.failed?.message ?? blocked.map(problem => problem.message).join(' ')}`);
        }
        this.#synced.set(resource.id, hash);
        this.#kernel.activation.expire();
    }

    async dropTable(formId: string): Promise<void> {
        const name = submissionResourceName(formId);
        // Delete the files first, so a retry can find the rest.
        await this.#kernel.host.files?.deletePrivate(filesScope(formId));
        const id = `cms/${name}`;
        const storage = storageName('cms', name);
        const info = await this.#kernel.db.read([{ rql: 'INFO FOR DB' }]);
        const exists = ((info.results[0]!.rows[0]![0] as { tables?: { name: string }[] }).tables ?? []).some(table => table.name === storage);
        await this.#kernel.db.write([
            ...(exists ? [{ rql: `DROP TABLE ${storage}` }] : []),
            { rql: 'DELETE FROM cms_schema_state WHERE resource = $id', params: { $id: id } },
            nextGenerationStatement(this.#kernel.now()),
        ], { kind: 'cms.migration' });
        this.#resources.delete(id);
        this.#synced.delete(id);
        this.#loaded.delete(formId);
        this.#kernel.activation.expire();
    }

    async closed(form: LoadedForm): Promise<string | null> {
        const { settings } = form;
        const now = this.#kernel.now();
        if (!form.enabled || (settings.opensAt !== null && now < settings.opensAt) || (settings.closesAt !== null && now >= settings.closesAt)) return settings.closedMessage;
        if (settings.limit !== null && settings.store && await this.#kept(form) >= settings.limit) return settings.closedMessage;
        return null;
    }

    async prefill(form: LoadedForm, query: { readonly [name: string]: string | undefined }, principal: Principal): Promise<FormValues> {
        const values: { [name: string]: FormValues[string] } = {};
        for (const input of form.ref.inputs) {
            const fallback = input.data.defaultValue;
            if (input.type === 'form/hidden' && typeof query[input.name] === 'string') values[input.name] = query[input.name]!.slice(0, 500);
            else if (fallback !== undefined && fallback !== null && fallback !== '') values[input.name] = fallback as FormValues[string];
        }
        try {
            return await this.#kernel.hooks.applyFilters(formPrefill, Object.freeze(values), { form: form.ref, actor: writeActor(principal), query: Object.freeze({ ...query }) });
        } catch { return Object.freeze(values); }
    }

    /** Spam gets the same answer as a real submission, but runs no hooks. */
    async submit(key: string, raw: SubmittedValues, context: SubmitContext): Promise<SubmitResult> {
        const form = await this.get(key, context.signal ? { signal: context.signal } : {});
        if (!form?.published) throw new CmsError('CMS_NOT_FOUND', 'This form does not exist.');
        const { settings } = form;
        const types = this.#kernel.definitions.blocks;
        const closed = await this.closed(form);
        if (closed !== null) throw new CmsError('CMS_FORBIDDEN', closed);
        const user = context.principal.kind === 'user' ? context.principal.id : null;
        if ((settings.requireSignIn || settings.oncePerUser) && !user) throw new CmsError('CMS_UNAUTHENTICATED', 'Sign in to send this form.');
        if (settings.turnstile && context.botCheck && !(await context.botCheck())) throw new CmsError('CMS_FORBIDDEN', 'The check against bots failed. Try again.');
        const now = this.#kernel.now();
        const ipHash = context.ip ? await sha256Hex(`cms-form:${form.ref.id}:${context.ip}`) : null;
        const spam = Boolean(context.trap) || (typeof context.startedAt === 'number' && Number.isFinite(context.startedAt) && now - context.startedAt < MIN_FILL_MS);
        const actor = writeActor(context.principal);
        const hookContext = { form: form.ref, actor, ...(context.ip ? { ip: context.ip } : {}), ...(context.userAgent ? { userAgent: context.userAgent } : {}), ...(context.page ? { page: context.page } : {}) };
        const check = validateSubmission(form.blocks, types, raw);
        const uploads = new Map<string, readonly FormFile[]>();
        for (const input of form.ref.inputs) if (input.kind === 'file' && check.values[input.name]) uploads.set(input.name, check.values[input.name] as readonly FormFile[]);
        const withFiles = (from: FormValues): FormValues => {
            if (!uploads.size && !form.ref.inputs.some(input => input.kind === 'file')) return from;
            const next: { [name: string]: FormValues[string] } = { ...from };
            for (const input of form.ref.inputs) if (input.kind === 'file') delete next[input.name];
            for (const [name, files] of uploads) next[name] = Object.freeze(formFiles(files));
            return Object.freeze(next);
        };
        let values = withFiles(check.values);
        if (!spam) {
            const errors = await this.#filter(formValidate, check.errors, { ...hookContext, values });
            if (Object.keys(errors).length) throw new CmsError('CMS_VALIDATION', 'Check the fields marked below.', { fields: { ...errors } });
            const changed = await this.#filter(formBeforeSubmit, values, hookContext);
            if (changed !== values) {
                const again = validateSubmission(form.blocks, types, changed);
                const problem = Object.entries(again.errors)[0];
                if (problem) throw new CmsError('CMS_VALIDATION', `A plugin set ${problem[0]} to a value the form does not take: ${problem[1]}`);
                // A plugin can check files but not replace them.
                values = withFiles(again.values);
            }
        }
        if (ipHash && !(await this.#kernel.host.attempts.attempt('form', ipHash, 1, THROTTLE_MS))) throw new CmsError('CMS_LIMIT', 'You sent this form a moment ago. Wait a few seconds and try again.');
        // A claim stops parallel sends until the first one is stored.
        const claims: string[] = [];
        const release = () => Promise.all(claims.splice(0).map(key => this.#kernel.host.attempts.release('form-once', key).catch(() => undefined)));
        const claim = async (key: string) => {
            const scoped = `${form.ref.id}:${key}`;
            if (!(await this.#kernel.host.attempts.attempt('form-once', scoped, 1, ONCE_CLAIM_MS))) return false;
            claims.push(scoped);
            return true;
        };
        try {
            if (!spam && settings.store && settings.oncePerUser && user && (!(await claim(`u:${user}`)) || await this.#exists(form, '"_owner" = $value', user))) throw new CmsError('CMS_CONFLICT', 'You already sent this form.');
            const email = !spam && settings.oncePerEmail ? values[settings.oncePerEmail] : undefined;
            if (settings.store && typeof email === 'string' && (!(await claim(`e:${await sha256Hex(email.toLowerCase())}`)) || await this.#exists(form, `lower("${settings.oncePerEmail}") = $value`, email.toLowerCase()))) {
                throw new CmsError('CMS_CONFLICT', 'This address already sent this form.', { fields: { [settings.oncePerEmail]: 'This address already sent this form.' } });
            }
        } catch (error) {
            await release();
            throw error;
        }
        const releasing = async <T>(work: () => Promise<T>): Promise<T> => {
            // An unconfirmed write can still arrive, so keep its claim and its files.
            try { return await work(); } catch (error) { if (!isCmsError(error, 'CMS_UNCERTAIN')) await release(); throw error; }
        };
        const id = uuidv7();
        const op = uuidv7();
        let stashed: readonly string[] = [];
        if (settings.store && uploads.size) ({ values, ids: stashed } = await releasing(() => this.#stash(form, id, uploads, values, user, context.signal)));
        const meta: { -readonly [K in keyof SubmissionMeta]: string } = {};
        if (settings.recordIp && context.ip) meta.ip = context.ip.slice(0, 64);
        if (context.userAgent) meta.userAgent = context.userAgent.slice(0, 300);
        if (context.referrer) meta.referrer = context.referrer.slice(0, 2048);
        if (context.page) meta.page = context.page.slice(0, 2048);
        if (context.locale) meta.locale = context.locale.slice(0, 16);
        const status: SubmissionStatus = spam ? 'spam' : 'new';
        const submission: SubmissionShape = Object.freeze({ id, form: form.ref.id, status, values, note: '', meta: Object.freeze(meta), user, createdAt: now, updatedAt: now });
        const event: FormSubmittedEvent = { eventId: op, topic: 'form.submitted', form: form.ref, submission, actor, at: now, stored: settings.store, ...(context.origin ? { origin: context.origin } : {}) };
        const sendParams = { $op: op, $form: form.ref.id, $ip: ipHash, $at: now };
        const eventParams = { $op: op, $payload: JSON.stringify(event), $at: now };
        if (settings.store) {
            const limited = settings.limit !== null && !spam;
            try {
                await releasing(() => this.#kernel.definitions.repository(form.resource.id).insert({ ...values, status, ...(Object.keys(meta).length ? { meta } : {}) }, {
                    principal: SYSTEM, id, op, owner: user, kind: 'cms.forms.submit', ...(context.signal ? { signal: context.signal } : {}),
                    attach: written => {
                        // Writes to one database run one at a time, so parallel sends cannot pass the limit.
                        const guard = limited ? { rql: `${written.rql} AND (SELECT count(*) FROM ${form.resource.storage} WHERE status IN ('new', 'read')) <= $limit`, params: { ...written.params, $limit: settings.limit! } } : written;
                        return [
                        bound(`INSERT INTO cms_form_sends (id, form_id, ip_hash, at) SELECT $op, $form, $ip, $at WHERE ${guard.rql}`, { ...guard.params, ...sendParams }),
                        ...(spam ? [] : [bound(`INSERT INTO cms_outbox (id, topic, payload, created_at, available_at, attempts, lease_until) SELECT $op, 'form.submitted', $payload, $at, $at, 0, 0 WHERE ${guard.rql}`, { ...guard.params, ...eventParams })]),
                        // RomeQL's UPDATE takes a relational row as its condition, so the receipt is the guard.
                        ...(stashed.length ? [this.#kernel.host.files!.privateReady(stashed, { rql: 'EXISTS (SELECT 1 FROM cms_form_sends WHERE id = $op)', params: { $op: op } })] : []),
                        ...(limited ? [{ rql: `DELETE FROM ${form.resource.storage} WHERE id = type::record('${form.resource.storage}', $id) AND NOT EXISTS (SELECT 1 FROM cms_form_sends WHERE id = $op)`, params: { $id: id, $op: op } }] : []),
                        ];
                    },
                }));
                if (limited && !await this.#received(op)) throw new CmsError('CMS_FORBIDDEN', settings.closedMessage);
            } catch (error) {
                if (isCmsError(error, 'CMS_UNCERTAIN')) throw error;
                await release();
                if (stashed.length) await this.#kernel.host.files?.discardPrivate(stashed).catch(() => undefined);
                throw error;
            }
        } else {
            const statements: Statement[] = [{ rql: 'INSERT INTO cms_form_sends (id, form_id, ip_hash, at) VALUES ($op, $form, $ip, $at)', params: sendParams }];
            if (!spam) statements.push({ rql: "INSERT INTO cms_outbox (id, topic, payload, created_at, available_at, attempts, lease_until) VALUES ($op, 'form.submitted', $payload, $at, $at, 0, 0)", params: eventParams });
            await releasing(() => this.#kernel.db.write(statements, { requestId: op, kind: 'cms.forms.submit', ...(context.signal ? { signal: context.signal } : {}) }));
            this.#kernel.host.outbox.written();
        }
        const merge = await this.#mergeContext(form.ref, submission, context.origin ?? '');
        let confirmation: FormConfirmation = settings.confirmation === 'redirect' && settings.redirectUrl
            ? { kind: 'redirect', url: settings.redirectUrl }
            : { kind: 'message', message: renderMergeTags(settings.message, merge, { escape: escapeMarkdown }) };
        if (!spam) {
            try { confirmation = await this.#kernel.hooks.applyFilters(formConfirmation, confirmation, { form: form.ref, submission }); }
            catch (error) { console.error('[cms] a cms.form.confirmation handler failed; the form\'s own confirmation is shown', error); }
        }
        return { form, submission, confirmation };
    }

    async #stash(form: LoadedForm, submission: string, uploads: ReadonlyMap<string, readonly FormFile[]>, values: FormValues, owner: string | null, signal?: AbortSignal): Promise<{ values: FormValues; ids: string[] }> {
        const files = this.#kernel.host.files;
        const refuse = (name: string, message: string) => new CmsError('CMS_VALIDATION', 'Check the fields marked below.', { fields: { [name]: message } });
        if (!files) throw refuse(uploads.keys().next().value!, 'This site cannot take files: it has no file storage.');
        const total = [...uploads.values()].flat().reduce((sum, file) => sum + file.size, 0);
        if (total > FORM_UPLOAD_LIMIT_MB * MB) throw new CmsError('CMS_LIMIT', `The files add up to more than ${FORM_UPLOAD_LIMIT_MB} MB.`);
        const ids: string[] = [];
        const stored: { [name: string]: readonly FormFile[] } = {};
        try {
            for (const [name, list] of uploads) {
                const input = form.ref.inputs.find(entry => entry.name === name)!;
                const largest = Math.min(typeof input.data.maxSize === 'number' ? input.data.maxSize : FORM_FILE_MAX_MB, FORM_FILE_MAX_MB) * MB;
                const kept: FormFile[] = [];
                for (const file of list) {
                    const label = file.name.slice(0, 80) || 'The file';
                    const blob = file as Partial<Blob>;
                    if (typeof blob.stream !== 'function') throw refuse(name, `Attach ${label} itself: send the form as multipart form data.`);
                    let saved: { id: string; name: string; contentType: string; size: number };
                    try {
                        saved = await files.stashPrivate({ name: file.name, contentType: fileType(file.name, file.type), size: file.size, body: blob.stream() as ReadableStream<Uint8Array> },
                            { principal: SYSTEM, scope: `${filesScope(form.ref.id)}/${submission}`, maxBytes: largest, ...(owner ? { owner } : {}), ...(signal ? { signal } : {}) });
                    } catch (error) {
                        if (isCmsError(error, 'CMS_VALIDATION') || isCmsError(error, 'CMS_LIMIT')) throw refuse(name, `${label}: ${error.message}`);
                        throw error;
                    }
                    ids.push(saved.id);
                    kept.push(Object.freeze({ id: saved.id, name: saved.name, size: saved.size, type: saved.contentType }));
                }
                stored[name] = Object.freeze(kept);
            }
        } catch (error) {
            await files.discardPrivate(ids).catch(() => undefined);
            throw error;
        }
        return { values: Object.freeze({ ...values, ...stored }), ids };
    }

    async #filter<V, I>(point: FilterPoint<V, I>, value: V, input: I): Promise<V> {
        const apply = this.#kernel.hooks.applyFilters.bind(this.#kernel.hooks) as unknown as (point: FilterPoint<V, I>, value: V, input: I) => Promise<V>;
        try {
            return await apply(point, value, input);
        } catch (error) {
            const cause = (error as { cause?: unknown }).cause;
            throw new CmsError('CMS_VALIDATION', cause instanceof Error ? cause.message : 'A plugin rejected the submission.', { cause: error });
        }
    }

    async #received(op: string): Promise<boolean> {
        const result = await this.#kernel.db.read([{ rql: 'SELECT 1 FROM cms_form_sends WHERE id = $op', params: { $op: op } }]);
        return result.results[0]!.rows.length > 0;
    }

    async #kept(form: LoadedForm): Promise<number> {
        const result = await this.#kernel.db.read([{ rql: `SELECT count(*) FROM ${form.resource.storage} WHERE status IN ('new', 'read')` }]);
        return Number(result.results[0]!.rows[0]![0] as bigint);
    }

    async #exists(form: LoadedForm, condition: string, value: Value): Promise<boolean> {
        const result = await this.#kernel.db.read([{ rql: `SELECT 1 FROM ${form.resource.storage} WHERE ${condition} AND status != 'trash' LIMIT 1`, params: { $value: value } }]);
        return result.results[0]!.rows.length > 0;
    }

    async #mergeContext(form: FormRef, submission: SubmissionShape, origin: string): Promise<MergeContext> {
        const settings = await this.#kernel.host.settings.all();
        const user = submission.user ? await this.#kernel.host.users.get(submission.user) : null;
        return {
            form: { id: form.id, title: form.title }, inputs: form.inputs, values: submission.values,
            submission: { id: submission.id, url: `${origin}/dashboard/forms/${form.id}/submissions/${submission.id}`, date: new Date(submission.createdAt).toISOString() },
            user: user ? { email: user.email, name: user.name } : null,
            site: { title: String(settings['general.siteTitle'] ?? ''), url: origin, adminEmail: String(settings['general.adminEmail'] ?? '') },
        };
    }

    async notify(event: FormSubmittedEvent): Promise<void> {
        const form = await this.get(event.form.id).catch(() => null);
        if (!form || !form.rules.length) return;
        if (!this.#mail) {
            if (!this.#warned) console.warn('[cms] form notifications are skipped: createCMS has no mail option.');
            this.#warned = true;
            return;
        }
        const context = await this.#mergeContext(event.form, event.submission, event.origin ?? '');
        for (const rule of form.rules) {
            if (!conditionShows(rule.when, event.submission.values)) continue;
            const replyTo = rule.replyTo ? emailAddresses(renderMergeTags(rule.replyTo, context))[0] : undefined;
            const drafted: FormEmail = {
                to: emailAddresses(renderMergeTags(rule.to, context)),
                subject: renderMergeTags(rule.subject, context).replace(/[\r\n]+/g, ' ').trim().slice(0, 300),
                text: renderMergeTags(rule.body, context),
                ...(replyTo ? { replyTo } : {}),
            };
            const email = await this.#kernel.hooks.applyFilters(formNotification, drafted, { form: event.form, submission: event.submission, rule });
            if (!email) continue;
            for (const to of emailAddresses(email.to.join(','))) {
                const key = `${event.eventId}:${rule.id}:${to.toLowerCase()}`;
                const sent = await this.#kernel.db.read([{ rql: 'SELECT 1 FROM cms_form_mail WHERE id = $id', params: { $id: key } }]);
                if (sent.results[0]!.rows.length) continue;
                const reply = email.replyTo ? emailAddresses(email.replyTo)[0] : undefined;
                await this.#mail.send({ to, from: this.#from, subject: email.subject.replace(/[\r\n]+/g, ' ').slice(0, 300), text: email.text, ...(reply ? { replyTo: reply } : {}) });
                await this.#kernel.db.write([{ rql: 'INSERT INTO cms_form_mail (id, sent_at) VALUES ($id, $now) ON CONFLICT (id) DO NOTHING', params: { $id: key, $now: this.#kernel.now() } }], WRITE);
            }
        }
    }

    #authorize(principal: Principal): void {
        if (!hasPermission(principal, PERMISSIONS.manageSubmissions)) throw new CmsError(principal.kind === 'anonymous' ? 'CMS_UNAUTHENTICATED' : 'CMS_FORBIDDEN', 'Not allowed to handle form submissions.');
    }

    #repository(form: LoadedForm): ResourceRepository {
        return this.#kernel.definitions.repository(form.resource.id);
    }

    async list(form: LoadedForm, options: { status?: SubmissionStatus; search?: string; after?: string; limit?: number }, principal: Principal): Promise<SubmissionList> {
        this.#authorize(principal);
        const where = { status: options.status && STATUSES.has(options.status) ? options.status : { in: ['new', 'read'] } };
        const context = { principal };
        if (options.search?.trim()) {
            if (!Object.values(form.resource.fields).some(field => field.search)) return { items: [] };
            const found = await this.#repository(form).search(options.search.trim(), { where, limit: Math.min(options.limit ?? 50, 100) }, context);
            return { items: found.map(record => submissionOf(form.ref.id, record, form.ref.inputs)) };
        }
        const page = await this.#repository(form).list({ where, order: { field: 'createdAt', direction: 'desc' }, limit: Math.min(Math.max(options.limit ?? 50, 1), 100), ...(options.after ? { after: options.after } : {}) }, context);
        return { items: page.records.map(record => submissionOf(form.ref.id, record, form.ref.inputs)), ...(page.next ? { next: page.next } : {}) };
    }

    async counts(form: LoadedForm, principal: Principal): Promise<{ [K in SubmissionStatus]: number }> {
        this.#authorize(principal);
        const counts = await this.#repository(form).countMany(SUBMISSION_STATUSES.map(status => ({ where: { status } })), { principal });
        return Object.fromEntries(SUBMISSION_STATUSES.map((status, index) => [status, counts[index]!])) as { [K in SubmissionStatus]: number };
    }

    async inboxCounts(forms: readonly LoadedForm[], principal: Principal): Promise<Map<string, { fresh: number; kept: number }>> {
        if (!hasPermission(principal, PERMISSIONS.manageSubmissions) || !forms.length) return new Map();
        const counts = new Map<string, { fresh: number; kept: number }>();
        for (const chunk of readBatches(forms, MAX_STATEMENTS / 2)) {
            try {
                const result = await this.#kernel.db.read(chunk.flatMap(form => [
                    { rql: `SELECT count(*) FROM ${form.resource.storage} WHERE status = 'new'` },
                    { rql: `SELECT count(*) FROM ${form.resource.storage} WHERE status IN ('new', 'read')` },
                ]));
                chunk.forEach((form, index) => counts.set(form.ref.id, { fresh: Number(result.results[index * 2]!.rows[0]![0] as bigint), kept: Number(result.results[index * 2 + 1]!.rows[0]![0] as bigint) }));
            } catch { for (const form of chunk) counts.set(form.ref.id, { fresh: 0, kept: 0 }); }
        }
        return counts;
    }

    async submission(form: LoadedForm, id: string, principal: Principal): Promise<SubmissionShape | null> {
        this.#authorize(principal);
        const record = await this.#repository(form).get(id, { principal });
        return record ? submissionOf(form.ref.id, record, form.ref.inputs) : null;
    }

    async file(form: LoadedForm, submission: string, fileId: string, principal: Principal, options: { signal?: AbortSignal } = {}): Promise<{ file: CmsFile; body: ReadableStream<Uint8Array> } | null> {
        this.#authorize(principal);
        if (!this.#kernel.host.files || !ID.test(submission)) return null;
        if (!(await this.#repository(form).get(submission, { principal }))) return null;
        return this.#kernel.host.files.openPrivate(`${filesScope(form.ref.id)}/${submission}`, fileId, options);
    }

    async setStatus(form: LoadedForm, ids: readonly string[], status: SubmissionStatus, principal: Principal): Promise<number> {
        this.#authorize(principal);
        if (!STATUSES.has(status)) throw new CmsError('CMS_VALIDATION', 'Unknown submission status.');
        await this.#kernel.activation.assertActive(form.resource, { fresh: true });
        const storage = form.resource.storage;
        const now = this.#kernel.now();
        return this.#each(ids, (key, index) => bound(
            `UPDATE ${storage} SET status = $status, "_updatedAt" = $now, "_rev" = "_rev" + 1 WHERE id = type::record('${storage}', $k${index}) AND status != $status`,
            { $status: status, $now: now, [`$k${index}`]: key },
        ));
    }

    async delete(form: LoadedForm, ids: readonly string[], principal: Principal): Promise<number> {
        this.#authorize(principal);
        await this.#kernel.activation.assertActive(form.resource, { fresh: true });
        const storage = form.resource.storage;
        if (this.#kernel.host.files) for (const key of submissionKeys(ids)) await this.#kernel.host.files.deletePrivate(`${filesScope(form.ref.id)}/${key}`);
        return this.#each(ids, (key, index) => ({ rql: `DELETE FROM ${storage} WHERE id = type::record('${storage}', $k${index})`, params: { [`$k${index}`]: key } }));
    }

    async #each(ids: readonly string[], statement: (key: string, index: number) => Statement): Promise<number> {
        const keys = submissionKeys(ids);
        let changed = 0;
        for (const batch of await requestBatches(this.#kernel.db, keys.map((key, index) => statement(key, index)))) {
            const result = await this.#kernel.db.write(batch, WRITE);
            changed += result.results.reduce((sum, entry) => sum + Number(entry.affected), 0);
        }
        return changed;
    }

    async setNote(form: LoadedForm, id: string, note: string, principal: Principal): Promise<SubmissionShape> {
        this.#authorize(principal);
        const repository = this.#repository(form);
        const record = await repository.get(id, { principal });
        if (!record) throw new CmsError('CMS_NOT_FOUND', 'The submission is gone.');
        const updated = await repository.update(id, { note: note.trim() ? note.trim() : null }, { principal, expectedRevision: record.rev });
        return submissionOf(form.ref.id, updated, form.ref.inputs);
    }

    async setValues(form: LoadedForm, id: string, raw: SubmittedValues, principal: Principal): Promise<SubmissionShape> {
        this.#authorize(principal);
        const repository = this.#repository(form);
        const record = await repository.get(id, { principal });
        if (!record) throw new CmsError('CMS_NOT_FOUND', 'The submission is gone.');
        const files = form.ref.inputs.filter(field => field.kind === 'file').map(field => field.name);
        const kept = submissionOf(form.ref.id, record, form.ref.inputs).values;
        const check = validateSubmission(form.blocks, this.#kernel.definitions.blocks, { ...raw, ...Object.fromEntries(files.map(name => [name, kept[name] ?? []])) });
        const errors = Object.fromEntries(Object.entries(check.errors).filter(([key]) => !files.includes(key)));
        if (Object.keys(errors).length) throw new CmsError('CMS_VALIDATION', 'Check the fields marked below.', { fields: errors });
        const input: { [name: string]: unknown } = {};
        for (const field of form.ref.inputs) if (field.kind !== 'file') input[field.name] = check.values[field.name] ?? null;
        const updated = await repository.update(id, input, { principal, expectedRevision: record.rev });
        return submissionOf(form.ref.id, updated, form.ref.inputs);
    }

    async *csv(form: LoadedForm, options: { status?: SubmissionStatus }, principal: Principal): AsyncGenerator<string> {
        this.#authorize(principal);
        const inputs = form.ref.inputs;
        yield csvRow(['Submitted at', 'Status', ...inputs.map(input => input.label), 'IP address', 'Page', 'Browser', 'User', 'Note', 'ID']);
        let after: string | undefined;
        do {
            const page = await this.list(form, { ...(options.status ? { status: options.status } : {}), limit: 100, ...(after ? { after } : {}) }, principal);
            let rows = '';
            for (const item of page.items) {
                rows += csvRow([
                    new Date(item.createdAt).toISOString(), item.status,
                    ...inputs.map(input => input.kind === 'rows' ? displayRows(input, item.values[input.name]).join('\n') : displayValue(input, item.values[input.name])),
                    item.meta.ip ?? '', item.meta.page ?? '', item.meta.userAgent ?? '', item.user ?? '', item.note, item.id,
                ]);
            }
            if (rows) yield rows;
            after = page.next;
        } while (after);
    }

    async maintain(): Promise<{ emptied: number }> {
        const now = this.#kernel.now();
        const old = await this.#kernel.db.read([
            { rql: 'SELECT 1 FROM cms_form_sends WHERE at < $before LIMIT 1', params: { $before: now - DAY } },
            { rql: 'SELECT 1 FROM cms_form_mail WHERE sent_at < $before LIMIT 1', params: { $before: now - 30 * DAY } },
            { rql: 'SELECT 1 FROM cms_form_results WHERE expires_at < $now LIMIT 1', params: { $now: now } },
        ]);
        const statements: Statement[] = [];
        if (old.results[0]!.rows.length) statements.push({ rql: 'DELETE FROM cms_form_sends WHERE at < $before', params: { $before: now - DAY } });
        if (old.results[1]!.rows.length) statements.push({ rql: 'DELETE FROM cms_form_mail WHERE sent_at < $before', params: { $before: now - 30 * DAY } });
        if (old.results[2]!.rows.length) statements.push({ rql: 'DELETE FROM cms_form_results WHERE expires_at < $now', params: { $now: now } });
        if (statements.length) await this.#kernel.db.write(statements, WRITE);
        let emptied = 0;
        for (const form of await this.all()) {
            const trashed = await this.#kernel.db.read([{ rql: `SELECT record::id(id) FROM ${form.resource.storage} WHERE status = 'trash' AND "_updatedAt" < $before LIMIT 500`, params: { $before: now - 30 * DAY } }]);
            const ids = trashed.results[0]!.rows.map(row => row[0] as string);
            for (let at = 0; at < ids.length; at += KEYS_AT_ONCE) emptied += await this.delete(form, ids.slice(at, at + KEYS_AT_ONCE), SYSTEM);
        }
        return { emptied };
    }

    async saveResult(formId: string, data: unknown): Promise<string> {
        const id = uuidv7();
        await this.#kernel.db.write([{ rql: 'INSERT INTO cms_form_results (id, form_id, data, expires_at) VALUES ($id, $form, $data, $expires)', params: { $id: id, $form: formId, $data: JSON.stringify(data), $expires: this.#kernel.now() + 10 * 60_000 } }], WRITE);
        return id;
    }

    async takeResult(formId: string, id: string): Promise<unknown> {
        if (!/^[0-9a-f-]{36}$/.test(id)) return null;
        const result = await this.#kernel.db.read([{ rql: 'SELECT data FROM cms_form_results WHERE id = $id AND form_id = $form AND expires_at >= $now', params: { $id: id, $form: formId, $now: this.#kernel.now() } }]);
        const data = result.results[0]!.rows[0]?.[0];
        if (typeof data !== 'string') return null;
        const taken = await this.#kernel.db.write([{ rql: 'DELETE FROM cms_form_results WHERE id = $id', params: { $id: id } }], WRITE);
        if (taken.results[0]!.affected !== 1n) return null;
        try { return JSON.parse(data); } catch { return null; }
    }
}

function filesScope(formId: string): string {
    return `forms/${formId}`;
}

const KEYS_AT_ONCE = 100;

function submissionKeys(ids: readonly string[]): string[] {
    return [...new Set(ids.filter(id => typeof id === 'string' && ID.test(id)))].slice(0, KEYS_AT_ONCE);
}

/** A leading apostrophe stops spreadsheets from running the cell as a formula. */
function csvRow(cells: readonly string[]): string {
    return `${cells.map(cell => {
        const text = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
        return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    }).join(',')}\r\n`;
}

export type { FormErrors };

import { createTurnstileVerifier } from '@cossackframework/auth/turnstile';
import { isCmsError, type CmsError } from '@cossackframework/cms';
import { formDataValues, FORM_UPLOAD_LIMIT_MB, isSameOriginPost, type FormField, type PostedValue, type SubmittedValues } from '@cossackframework/cms/internal';
import { renderMarkdown } from '@cossackframework/cms/server';
import { type LoadedForm } from '@cossackframework/cms/server/internal';
import { getClientIp } from '@cossackframework/core';
import { defineApi } from '@cossackframework/framework/api';
import { apiError, cappedRequest } from '#app/cms/content-api';
import { messageHtml, type FormResult } from '#app/cms/site-forms';
import { mailOrigin } from '#app/cms/seo';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const cms = c.get('cms');
    try {
        const form = await cms.forms.get(c.req.param('slug') ?? '');
        if (!form?.published) return c.json({ error: 'This form does not exist.', code: 'CMS_NOT_FOUND' }, 404);
        const closed = await cms.forms.closed(form);
        c.header('cache-control', 'public, max-age=60');
        return c.json({
            id: form.ref.id, slug: form.ref.slug, title: form.ref.title, open: closed === null, closedMessage: closed,
            submitLabel: form.settings.submitLabel, requireSignIn: form.settings.requireSignIn || form.settings.oncePerUser,
            inputs: describeInputs(form.ref.inputs),
            blocks: form.blocks,
        });
    } catch (error) { return apiError(c, error); }
} });

function describeInputs(inputs: readonly FormField[]): unknown[] {
    return inputs.map(input => ({ name: input.name, label: input.label, kind: input.kind, type: input.type, required: input.required, options: input.options, ...(input.multiple ? { multiple: true } : {}), ...(input.kind === 'rows' ? { inputs: describeInputs(input.inputs) } : {}) }));
}

function postedValues(inputs: readonly FormField[], values: SubmittedValues): Record<string, PostedValue> {
    const typed: Record<string, PostedValue> = {};
    for (const input of inputs) {
        if (input.kind === 'file') continue;
        const entry = values[input.name];
        if (input.kind === 'rows' && Array.isArray(entry)) {
            typed[input.name] = entry.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object' && !Array.isArray(row)).slice(0, 50)
                .map(row => ({ ...(postedValues(input.inputs, row) as { [name: string]: string | string[] }), ...(typeof row._id === 'string' ? { _id: row._id.slice(0, 40) } : {}) }));
        }
        else if (typeof entry === 'string') typed[input.name] = entry.slice(0, 10_000);
        else if (Array.isArray(entry)) typed[input.name] = entry.filter((item): item is string => typeof item === 'string').slice(0, 100);
    }
    return typed;
}

function editList(inputs: readonly FormField[], holder: { [name: string]: unknown }, path: readonly string[], add: boolean): void {
    const [name, ...rest] = path;
    const input = inputs.find(entry => entry.name === name);
    if (!input || !name) return;
    if (input.kind === 'rows') {
        const rows = Array.isArray(holder[name]) ? holder[name] as { [name: string]: unknown }[] : [];
        if (rest.length > 1) { const row = rows.find(entry => entry._id === rest[0]); if (row) editList(input.inputs, row, rest.slice(1), add); return; }
        const max = typeof input.data.max === 'number' ? input.data.max : 50;
        holder[name] = add ? (rows.length < max ? [...rows, { _id: `r${Date.now().toString(36)}` }] : rows) : rows.filter(row => row._id !== rest[0]);
        return;
    }
    if (!input.multiple) return;
    const items = Array.isArray(holder[name]) ? (holder[name] as unknown[]).map(String) : typeof holder[name] === 'string' ? [holder[name] as string] : [];
    const max = typeof input.data.maxItems === 'number' ? input.data.maxItems : 50;
    holder[name] = add ? (items.length < max ? [...items, ''] : items) : items.filter((_, index) => String(index + 1) !== rest[0]);
}

const RESULTS_PER_ADDRESS = 60;
const RESULTS_WINDOW_MS = 10 * 60_000;

function samePath(value: string | undefined): string {
    return value && /^\/(?![/\\])[^\s]*$/.test(value) && value.length <= 2048 ? value.replace(/[?#].*$/, '') : '/';
}

export const POST = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    if (!isSameOriginPost(c.req.raw)) return c.json({ error: 'Cross-site form posts are not allowed.', code: 'CMS_FORBIDDEN' }, 403);
    const cms = c.get('cms');
    const json = (c.req.header('accept') ?? '').includes('application/json') || (c.req.header('content-type') ?? '').includes('application/json');
    let form: LoadedForm | null;
    try { form = await cms.forms.get(c.req.param('slug') ?? ''); } catch (error) { return apiError(c, error); }
    if (!form?.published) return c.json({ error: 'This form does not exist.', code: 'CMS_NOT_FOUND' }, 404);
    const loaded = form;
    const address = getClientIp(c);
    const ip = address && address !== 'anonymous' ? address : undefined;
    /** A refused post stores a row before the bot check, so limit these for each address. */
    const saveBack = async (page: string, result: FormResult) => {
        const bucket = result.kind === 'success' ? null : result.kind === 'error' ? 'form-error' : 'form-result';
        const allowed = bucket === null || await cms.attempts.attempt(bucket, ip ?? 'anonymous', RESULTS_PER_ADDRESS, RESULTS_WINDOW_MS).catch(() => false);
        const query = allowed ? `?form=${encodeURIComponent(loaded.ref.slug)}&result=${await cms.forms.saveResult(loaded.ref.id, result)}` : '';
        return c.redirect(`${page}${query}#form-${loaded.ref.slug}`, 303);
    };
    const posted = await cappedRequest(c, (FORM_UPLOAD_LIMIT_MB + 1) * 1024 * 1024);
    if (!posted) {
        const message = `The form is too large to send: its files add up to at most ${FORM_UPLOAD_LIMIT_MB} MB.`;
        if (json) return c.json({ error: message, code: 'CMS_LIMIT' }, 413);
        const page = samePath((() => { try { return new URL(c.req.header('referer') ?? '').pathname; } catch { return undefined; } })());
        return saveBack(page, { kind: 'error', html: messageHtml(message) });
    }
    let values: SubmittedValues;
    let meta: { page?: string; started?: string; trap?: string; token?: string; add?: string; remove?: string };
    try {
        if ((c.req.header('content-type') ?? '').includes('application/json')) {
            const body = await posted.json() as Record<string, unknown>;
            values = body;
            const text = (key: string) => typeof body[key] === 'string' ? body[key] as string : undefined;
            meta = { page: text('_page'), started: text('_started'), trap: text('_website'), token: text('cf-turnstile-response') ?? text('turnstile') };
        } else {
            const data = await posted.formData();
            values = formDataValues(data, form.ref.inputs);
            const text = (key: string) => { const value = data.get(key); return typeof value === 'string' ? value : undefined; };
            meta = { page: text('_page'), started: text('_started'), trap: text('_website'), token: text('cf-turnstile-response'), add: text('_add'), remove: text('_remove') };
        }
    } catch { return c.json({ error: 'Send the form as form data or JSON.', code: 'CMS_VALIDATION' }, 400); }
    const page = samePath(meta.page ?? (() => { try { return new URL(c.req.header('referer') ?? '').pathname; } catch { return undefined; } })());
    const back = (result: FormResult) => saveBack(page, result);
    // Without the page script, the Add and Remove buttons post the form.
    if (!json && (meta.add || meta.remove)) {
        const typed = postedValues(form.ref.inputs, values);
        editList(form.ref.inputs, typed, (meta.add ?? meta.remove ?? '').split('.'), Boolean(meta.add));
        const result: FormResult = { kind: 'edit', html: '', values: typed };
        return back(result);
    }
    const secret = env('TURNSTILE_SECRET_KEY', '');
    const botCheck = secret && env('TURNSTILE_SITE_KEY', '') ? async () => {
        const verifier = createTurnstileVerifier({ secret, expectedHostname: env('TURNSTILE_HOSTNAME', '') || new URL(c.req.url).hostname, expectedAction: 'form' });
        return (await verifier.verify({ token: meta.token, ...(ip && /^[a-fA-F0-9:.]{1,64}$/.test(ip) ? { remoteIP: ip } : {}) })).success;
    } : undefined;
    const started = Number(meta.started);
    const origin = mailOrigin(c);
    try {
        const { confirmation, submission } = await cms.forms.submit(form.ref.id, values, {
            principal: c.get('principal'), page, ...(origin ? { origin } : {}),
            ...(ip ? { ip } : {}), ...(c.req.header('user-agent') ? { userAgent: c.req.header('user-agent') } : {}), ...(c.req.header('referer') ? { referrer: c.req.header('referer') } : {}),
            ...(meta.trap ? { trap: meta.trap } : {}), ...(Number.isFinite(started) && started > 0 ? { startedAt: started } : {}), ...(botCheck ? { botCheck } : {}),
        });
        const target = confirmation.kind === 'redirect' ? (/^\/\//.test(confirmation.url) ? '/' : confirmation.url) : '';
        if (json) return c.json({ submission: { id: submission.id }, confirmation: confirmation.kind === 'redirect' ? { kind: 'redirect', url: target } : { kind: 'message', html: renderMarkdown(confirmation.message) } }, 201);
        if (confirmation.kind === 'redirect') return c.redirect(target, 303);
        const result: FormResult = { kind: 'success', html: renderMarkdown(confirmation.message) };
        return back(result);
    } catch (error) {
        if (json || !isCmsError(error)) return apiError(c, error);
        const failure = error as CmsError;
        const html = failure.code === 'CMS_FORBIDDEN' && failure.message === form.settings.closedMessage ? renderMarkdown(failure.message) : messageHtml(failure.message);
        const result: FormResult = { kind: 'error', html, ...(failure.fields ? { errors: failure.fields } : {}), values: postedValues(form.ref.inputs, values) };
        return back(result);
    }
} });

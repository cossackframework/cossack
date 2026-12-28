import { Client, Cossack, Page, Server, State, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { Alert, Button } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { authSessions, linkAccountEmail, verifyEmail } from '#app/auth';

/** A button confirms the account, because mail scanners open links.
The page names the account, because another person can send the link. */
@Page({ transport: 'http' })
export default class VerifyPage extends Cossack {
    @State() token = '';
    @State() failed = false;
    @State() pending = false;
    @State() email = '';

    head(): HeadValue {
        return { title: __('Confirm your email') };
    }

    async init() {
        this.token = (this.c.req.query('token') ?? '').trim();
        const email = await linkAccountEmail('verify', this.token);
        if (!email) { this.failed = true; this.c.status(400); return; }
        this.email = email;
    }

    @Client()
    async submit(event: Event) {
        event.preventDefault();
        await this.confirm(this.token);
    }

    @Server({ input: input.args(input.string({ maxLength: 1024 })) })
    async confirm(token: string) {
        const verified = await verifyEmail(token.trim());
        if (!verified) { this.failed = true; return; }
        if (verified.pending) { this.pending = true; return; }
        const { headers } = await authSessions.create(verified.user, this.c);
        headers.forEach((value, key) => this.c.header(key, value));
        this.redirect(config('auth.redirectAfterLogin'));
    }

    render() {
        return html`
            <h1 class="mb-3 text-xl font-semibold text-foreground">${__('Confirm your email')}</h1>
            ${this.pending ? component(Alert, {}, __('Your email address is confirmed. An administrator approves new accounts on this site; we will email you when yours is ready.'))
            : this.failed ? component(Alert, { variant: 'destructive' }, __('This confirmation link is not valid any more. Register again to get a new one.')) : html`
                <form class="space-y-4" @submit=${(event: Event) => this.submit(event)}>
                    <p class="text-sm text-muted-foreground">${__('Confirm')} <strong class="text-foreground">${this.email}</strong> ${__('to finish creating your account. If this is not your address, close this page.')}</p>
                    ${component(Button, { type: 'submit', block: true }, __('Confirm email'))}
                </form>`}
            <p class="mt-6 text-center text-sm text-muted-foreground"><a href="/auth/login" class="text-primary font-medium hover:underline">${__('Sign in')}</a></p>
        `;
    }
}

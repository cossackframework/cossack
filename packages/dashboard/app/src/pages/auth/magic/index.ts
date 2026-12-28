import { Client, Cossack, Page, Server, State, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { Alert, Button } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { setCookie } from 'hono/cookie';
import { authSessions, beginTwoFactor, consumeMagicLink, linkAccountEmail, SignInPasskeyError, TWO_FACTOR_COOKIE } from '#app/auth';
import { returnPath } from '#app/auth-input';

/** A button uses the link, because mail scanners open links.
The page names the account, because another person can send the link. */
@Page({ transport: 'http' })
export default class MagicLinkPage extends Cossack {
    @State() token = '';
    @State() failed = false;
    @State() message = '';
    @State() email = '';
    @State() returnTo = '';

    head(): HeadValue {
        return { title: __('Sign in') };
    }

    async init() {
        this.token = (this.c.req.query('token') ?? '').trim();
        this.returnTo = returnPath(this.c.req.query('redirect')) ?? '';
        const email = await linkAccountEmail('magic', this.token);
        if (!email) { this.failed = true; this.c.status(400); return; }
        this.email = email;
    }

    @Client()
    async submit(event: Event) {
        event.preventDefault();
        await this.signIn(this.token);
    }

    @Server({ input: input.args(input.string({ maxLength: 1024 })) })
    async signIn(token: string) {
        const userId = await consumeMagicLink(token.trim());
        if (!userId) { this.failed = true; return; }
        let pending: string | null;
        try { pending = await beginTwoFactor(userId); }
        catch (error) {
            if (!(error instanceof SignInPasskeyError)) throw error;
            this.failed = true; this.message = error.message; return;
        }
        if (pending) {
            setCookie(this.c, TWO_FACTOR_COOKIE, pending, { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 300, secure: new URL(this.c.req.url).protocol === 'https:' });
            const back = returnPath(this.returnTo);
            this.redirect(back ? `/auth/two-factor?redirect=${encodeURIComponent(back)}` : '/auth/two-factor');
            return;
        }
        const { headers } = await authSessions.create(userId, this.c);
        headers.forEach((value, key) => this.c.header(key, value));
        this.redirect(returnPath(this.returnTo) ?? config('auth.redirectAfterLogin'));
    }

    render() {
        return html`
            <h1 class="mb-3 text-xl font-semibold text-foreground">${__('Sign in')}</h1>
            ${this.failed ? component(Alert, { variant: 'destructive' }, this.message || __('This sign-in link is not valid any more. Ask for a new one from the sign-in page.')) : html`
                <form class="space-y-4" @submit=${(event: Event) => this.submit(event)}>
                    <p class="text-sm text-muted-foreground">${__('Continue to sign in as')} <strong class="text-foreground">${this.email}</strong>. ${__('If this is not your account, close this page.')}</p>
                    ${component(Button, { type: 'submit', block: true }, __('Sign in'))}
                </form>`}
            <p class="mt-6 text-center text-sm text-muted-foreground"><a href="/auth/login" class="text-primary font-medium hover:underline">${__('Back to sign in')}</a></p>
        `;
    }
}

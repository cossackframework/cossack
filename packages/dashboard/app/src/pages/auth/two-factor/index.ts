import { Cossack, Page, State, Server, Client, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { Alert, Button, Field, Input } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { deleteCookie, getCookie } from 'hono/cookie';
import { completeTwoFactor, createSession, TWO_FACTOR_COOKIE } from '#app/auth';
import { returnPath } from '#app/auth-input';

@Page({ transport: 'http' })
export default class TwoFactorPage extends Cossack {
    @State() code = '';
    @State() error = '';
    @State() recovery = false;
    @State() returnTo = '';

    head(): HeadValue {
        return { title: __('Two-step sign-in') };
    }

    async init() {
        this.returnTo = returnPath(this.c.req.query('redirect')) ?? '';
        if (!getCookie(this.c, TWO_FACTOR_COOKIE)) this.error = __('Sign in first: this step follows your password or sign-in link.');
    }

    @Client()
    async submit(event: Event) {
        event.preventDefault();
        if (!this.code.trim()) return;
        await this.verify(this.code);
    }

    @Server({ input: input.args(input.string({ maxLength: 100 })) })
    async verify(code: string) {
        this.error = '';
        const pending = getCookie(this.c, TWO_FACTOR_COOKIE) ?? '';
        const result = await completeTwoFactor(pending, code);
        if ('error' in result) {
            this.error = result.error;
            if (result.expired) deleteCookie(this.c, TWO_FACTOR_COOKIE, { path: '/' });
            this.code = '';
            return;
        }
        deleteCookie(this.c, TWO_FACTOR_COOKIE, { path: '/' });
        const { headers } = await createSession(result.user.id, this.c, { secondFactor: true });
        headers.forEach((value, key) => this.c.header(key, value));
        this.redirect(result.recovery ? '/dashboard/profile/security?recovered=1' : returnPath(this.returnTo) ?? config('auth.redirectAfterLogin'));
    }

    render() {
        return html`
            <h1 class="mb-2 text-xl font-semibold text-foreground">${__('Two-step sign-in')}</h1>
            <p id="two-factor-hint" class="mb-6 text-sm text-muted-foreground">${this.recovery ? __('Enter one of your recovery codes. Each works once.') : __('Enter the 6-digit code from your authenticator app.')}</p>
            <form class="space-y-4" @submit=${(event: Event) => this.submit(event)}>
                ${component(Field, { label: this.recovery ? __('Recovery code') : __('Code'), for: 'two-factor-code',
                    control: attributes => component(Input, { ...attributes, 'aria-describedby': 'two-factor-hint', type: 'text', autocomplete: 'one-time-code', inputmode: this.recovery ? 'text' : 'numeric', required: true, autofocus: true,
                        maxlength: this.recovery ? 20 : 6, '.value': this.code, '@input': (event: Event) => { this.code = (event.target as HTMLInputElement).value; } }) })}
                ${this.error ? component(Alert, { variant: 'destructive' }, this.error) : null}
                ${component(Button, { type: 'submit', block: true }, __('Verify'))}
            </form>
            <div class="mt-6 flex justify-between text-sm">
                <button type="button" class="text-primary hover:underline bg-transparent border-none p-0 cursor-pointer" @click=${() => { this.recovery = !this.recovery; this.code = ''; }}>
                    ${this.recovery ? __('Use the authenticator app') : __('Use a recovery code')}</button>
                <a href="/auth/login" class="text-muted-foreground hover:text-foreground">${__('Start over')}</a>
            </div>
        `;
    }
}

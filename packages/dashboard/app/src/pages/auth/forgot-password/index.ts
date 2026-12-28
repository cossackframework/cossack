import { Cossack, Page, State, Server, ClientVisibleError, createForm, type HeadValue } from '@cossackframework/core';
import { Field, Input, Button, Alert, Turnstile } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { requestPasswordReset } from '#app/auth';
import { resetRequestInput, type ResetRequestInput } from '#app/auth-input';
import { botCheckKey, passesBotCheck } from '#app/auth-bot-check';
import { BOT_CHECK_FAILED } from '#app/auth-bot-token';

@Page({ transport: 'http' })
export default class ForgotPasswordPage extends Cossack {
    form = createForm(this, resetRequestInput, { id: 'reset', values: { email: '', turnstile: '' }, action: this.requestReset });
    @State() botKey: string | null = null;

    head(): HeadValue {
        return { title: __('Forgot Password') };
    }

    async init() {
        this.botKey = botCheckKey();
    }

    post() {
        return this.form.post();
    }

    @Server({ input: resetRequestInput })
    async requestReset({ email, turnstile }: ResetRequestInput) {
        if (!(await passesBotCheck(turnstile, 'reset'))) throw new ClientVisibleError(BOT_CHECK_FAILED);
        try {
            await requestPasswordReset(email);
        } catch {
            throw new ClientVisibleError('Could not send the reset link. Try again.');
        }
    }

    render() {
        return html`
            <h1 class="mb-6 text-xl font-semibold text-foreground">${__('Forgot Password')}</h1>
            ${this.form.error ? html`<div class="mb-4">${component(Alert, { variant: 'destructive' }, this.form.error)}</div>` : null}
            ${this.form.submitted
                ? component(Alert, { variant: 'success', title: __('Check your email') },
                    __('If an account exists for that email, a reset link has been sent.'))
                : html`<form ...=${this.form.attributes} class="space-y-4">
                    ${component(Field, { label: __('Email'), field: this.form.field('email'),
                        control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'username', spellcheck: 'false', required: true, placeholder: 'user@example.com' }) })}
                    ${this.botKey ? component(Turnstile, { id: 'reset-verify', siteKey: this.botKey, action: 'reset', label: __('Bot protection'),
                        // Cloudflare accepts a token once.
                        resetKey: this.form.error, responseFieldName: 'turnstile', onTokenChange: token => this.form.setValue('turnstile', token) }) : null}
                    ${component(Button, { type: 'submit', block: true }, __('Send Reset Link'))}
                </form>`}
            <p class="mt-6 text-center text-sm text-muted-foreground">
                <a href="/auth/login" class="text-primary font-medium hover:underline">&larr; ${__('Back to Login')}</a>
            </p>
        `;
    }
}

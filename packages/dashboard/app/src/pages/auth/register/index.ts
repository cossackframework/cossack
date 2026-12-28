import { Cossack, ClientVisibleError, Page, State, Server, createForm, flash, isClientVisibleError, type HeadValue } from '@cossackframework/core';
import { Field, Input, PasswordInput, Button, Alert, Turnstile } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { authSessions, registerUser, registrationOpen } from '#app/auth';
import { registerInput, returnPath, type RegisterInput } from '#app/auth-input';
import { botCheckKey, passesBotCheck } from '#app/auth-bot-check';
import { BOT_CHECK_FAILED } from '#app/auth-bot-token';

const REGISTRATION_MESSAGES = new Set(['An account with this email already exists.', 'Registration is closed on this site.']);

@Page({ transport: 'http' })
export default class RegisterPage extends Cossack {
    form = createForm(this, registerInput, { id: 'register', values: { name: '', email: '', password: '', turnstile: '' }, action: this.register });

    @State({ flash: true }) sent = false;
    @State({ flash: true }) pending = false;
    @State() closed = false;
    @State() botKey: string | null = null;
    @State() returnTo = '';

    head(): HeadValue {
        return { title: __('Register') };
    }

    async init() {
        this.closed = !(await registrationOpen());
        this.botKey = botCheckKey();
        this.returnTo = returnPath(this.c.req.query('redirect')) ?? '';
    }

    async post() {
        const response = await this.form.post();
        if (this.sent) flash('sent', true);
        if (this.pending) flash('pending', true);
        return response;
    }

    @Server({ input: registerInput })
    async register({ name, email, password, turnstile }: RegisterInput) {
        if (!(await passesBotCheck(turnstile, 'register'))) throw new ClientVisibleError(BOT_CHECK_FAILED);
        try {
            const user = await registerUser(email, password, name || undefined);
            if (user.verification === 'sent') { this.sent = true; return; }
            if (user.approval === 'pending') { this.pending = true; return; }
            const { headers } = await authSessions.create(user.id, this.c);
            headers.forEach((value, key) => this.c.header(key, value));
            // post() runs without init().
            this.redirect(returnPath(this.returnTo || this.c.req.query('redirect')) ?? config('auth.redirectAfterLogin'));
        } catch (error) {
            throw new ClientVisibleError(isClientVisibleError(error) && REGISTRATION_MESSAGES.has(error.message)
                ? error.message
                : 'Could not create the account. Try again or sign in.');
        }
    }

    render() {
        if (this.sent) return html`
            <h1 class="mb-3 text-xl font-semibold text-foreground">${__('Check your email')}</h1>
            ${component(Alert, {}, __('We sent you a link to confirm your email address. Open it to finish creating your account; it works for two days.'))}
            <p class="mt-6 text-center text-sm text-muted-foreground"><a href="/auth/login" class="text-primary font-medium hover:underline">${__('Back to sign in')}</a></p>
        `;
        if (this.pending) return html`
            <h1 class="mb-3 text-xl font-semibold text-foreground">${__('Thanks for registering')}</h1>
            ${component(Alert, {}, __('An administrator approves new accounts on this site. We will email you when yours is ready.'))}
            <p class="mt-6 text-center text-sm text-muted-foreground"><a href="/auth/login" class="text-primary font-medium hover:underline">${__('Back to sign in')}</a></p>
        `;
        if (this.closed) return html`
            <h1 class="mb-3 text-xl font-semibold text-foreground">${__('Register')}</h1>
            ${component(Alert, {}, __('Registration is closed on this site.'))}
            <p class="mt-6 text-center text-sm text-muted-foreground">
                ${__('Already have an account?')}
                <a href="/auth/login" class="text-primary font-medium hover:underline">${__('Login')}</a>
            </p>
        `;
        return html`
            <h1 class="mb-6 text-xl font-semibold text-foreground">${__('Register')}</h1>
            <form ...=${this.form.attributes} class="space-y-4">
                ${component(Field, { label: __('Name'), field: this.form.field('name'),
                    control: attributes => component(Input, { ...attributes, type: 'text', autocomplete: 'name' }) })}
                ${component(Field, { label: __('Email'), field: this.form.field('email'),
                    control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'username', spellcheck: 'false', required: true, placeholder: 'user@example.com' }) })}
                ${component(Field, { label: __('Password'), field: this.form.field('password'),
                    control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'new-password', required: true, minlength: 8 }) })}
                ${this.botKey ? component(Turnstile, { id: 'register-verify', siteKey: this.botKey, action: 'register', label: __('Bot protection'),
                    // Cloudflare accepts a token once.
                    resetKey: this.form.error, responseFieldName: 'turnstile', onTokenChange: token => this.form.setValue('turnstile', token) }) : null}
                ${this.form.error ? component(Alert, { variant: 'destructive' }, this.form.error) : null}
                ${component(Button, { type: 'submit', block: true }, __('Create Account'))}
            </form>
            <p class="mt-6 text-center text-sm text-muted-foreground">
                ${__('Already have an account?')}
                <a href="/auth/login" class="text-primary font-medium hover:underline">${__('Login')}</a>
            </p>
        `;
    }
}

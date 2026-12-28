import { Cossack, Page, State, Client, ClientVisibleError, Server, createForm, isClientVisibleError, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { Field, Input, PasswordInput, Button, Alert, Turnstile } from '@cossackframework/ui';
import { html, component, unsafeHTML } from '@cossackframework/renderer';
import { setCookie } from 'hono/cookie';
import { authSessions, beginTwoFactor, completePasskeySignIn, createSession, loginUser, passkeySignIn, registrationOpen, requestMagicLink, twoFactorAvailable, TWO_FACTOR_COOKIE } from '#app/auth';
import { loginInput, magicLinkInput, returnPath, type LoginInput, type MagicLinkInput } from '#app/auth-input';
import { botCheckKey, passesBotCheck } from '#app/auth-bot-check';
import { BOT_CHECK_FAILED } from '#app/auth-bot-token';
import { authOptions } from '#app/auth-options';
import { usePasskey } from '#app/passkeys.client';
import { OAUTH_PROVIDER_ICONS, OAUTH_PROVIDER_LABELS } from '#app/auth-providers';

const OAUTH_REFUSALS: Record<string, string> = {
    unverified: 'The provider did not confirm your email address, so it cannot sign you in here.',
    closed: 'There is no account for this email, and registration is closed on this site.',
    pending: 'Your account waits for an administrator to approve it. We will email you when it is ready.',
    inactive: 'This account cannot sign in.',
    passkey: 'Two-step sign-in is required, and this account\'s second step is its passkey. Sign in with your passkey.',
};

const TOLD = new Set(['SignInLockedError', 'SignInPendingError', 'SignInPasskeyError', 'SignInMemberError']);

@Page({ transport: 'http' })
export default class LoginPage extends Cossack {
    form = createForm(this, loginInput, { id: 'login', values: { email: '', password: '', turnstile: '' }, action: this.login });
    link = createForm(this, magicLinkInput, { id: 'link', values: { email: '', turnstile: '' }, action: this.sendLink });

    @State() error = '';
    @State() canRegister = true;
    @State() passkeys = false;
    @State() botKey: string | null = null;
    @State() returnTo = '';
    @State() oauth: string[] = [];
    @State() credentials = true;
    @State() magicLink = true;

    head(): HeadValue {
        return { title: __('Login') };
    }

    async init() {
        this.oauth = authOptions.authMethods.includes('oauth') ? [...authOptions.oauth] : [];
        this.credentials = authOptions.authMethods.includes('credentials');
        this.magicLink = authOptions.authMethods.includes('magic-link');
        this.error = OAUTH_REFUSALS[this.c.req.query('oauth') ?? ''] ?? '';
        this.canRegister = await registrationOpen();
        this.passkeys = twoFactorAvailable;
        this.botKey = botCheckKey();
        this.returnTo = returnPath(this.c.req.query('redirect')) ?? '';
    }

    // post() runs without init().
    private target(): string | null {
        return returnPath(this.returnTo || this.c.req.query('redirect'));
    }

    private signedInPath(): string {
        return this.target() ?? config('auth.redirectAfterLogin');
    }

    post() {
        return authOptions.authMethods.includes('credentials') ? this.form.post() : this.link.post();
    }

    @Server({ input: loginInput })
    async login({ email, password, turnstile }: LoginInput) {
        if (!(await passesBotCheck(turnstile, 'login'))) throw new ClientVisibleError(BOT_CHECK_FAILED);
        try {
            const user = await loginUser(email, password);
            if (!user) throw new ClientVisibleError('Invalid credentials');
            const pending = await beginTwoFactor(user.id);
            if (pending) {
                setCookie(this.c, TWO_FACTOR_COOKIE, pending, { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 300, secure: new URL(this.c.req.url).protocol === 'https:' });
                const back = this.target();
                this.redirect(back ? `/auth/two-factor?redirect=${encodeURIComponent(back)}` : '/auth/two-factor');
                return;
            }
            const { headers } = await authSessions.create(user.id, this.c);
            headers.forEach((value, key) => this.c.header(key, value));
            this.redirect(this.signedInPath());
        } catch (error) {
            if (isClientVisibleError(error) && error.message === 'Invalid credentials') throw error;
            throw new ClientVisibleError(TOLD.has((error as Error)?.name) ? (error as Error).message : 'Could not sign in. Try again.');
        }
    }

    @Client()
    async emailLink() {
        const { email, turnstile } = this.form.values;
        if (!email) { this.link.setError('_', __('Enter your email first.')); return; }
        this.link.setValue('email', email);
        this.link.setValue('turnstile', turnstile);
        await this.link.submit();
    }

    @Server({ input: magicLinkInput })
    async sendLink({ email, turnstile }: MagicLinkInput) {
        if (!authOptions.authMethods.includes('magic-link')) throw new ClientVisibleError('Sign-in links are off on this site.');
        if (!(await passesBotCheck(turnstile, 'login'))) throw new ClientVisibleError(BOT_CHECK_FAILED);
        try { await requestMagicLink(email.trim().toLowerCase(), this.target() ?? ''); } catch { }
    }

    @Client()
    async signInWithPasskey() {
        this.error = '';
        try {
            const { challenge, options } = await this.passkeyOptions();
            const response = await usePasskey(options);
            await this.passkeyLogin(challenge, response);
        } catch (error) {
            if ((error as Error)?.name === 'NotAllowedError') return;
            this.error = (error as Error)?.message || 'The passkey sign-in did not work.';
        }
    }

    @Server()
    async passkeyOptions() {
        return passkeySignIn(this.c);
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 }), input.record()) })
    async passkeyLogin(challenge: string, response: unknown) {
        const user = await completePasskeySignIn(this.c, challenge, response as never);
        if (!user) { this.error = 'This passkey is not recognised.'; return; }
        const { headers } = await createSession(user.id, this.c, { secondFactor: true });
        headers.forEach((value, key) => this.c.header(key, value));
        this.redirect(this.signedInPath());
    }

    render() {
        const providers = this.oauth.length ? html`<div class="mt-4 space-y-2" aria-label="OAuth sign in options">
            ${this.oauth.map(provider => html`<a href="/auth/${provider}/redirect" data-oauth-provider=${provider} class="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-input bg-background px-4 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                ${unsafeHTML(OAUTH_PROVIDER_ICONS[provider] ?? '')}
                <span>Continue with ${OAUTH_PROVIDER_LABELS[provider] ?? provider}</span>
            </a>`)}
        </div>` : null;
        const problem = this.form.error ?? this.link.error ?? this.error;
        const linkSent = this.link.submitted ? component(Alert, {}, __('If an account exists for that email, a sign-in link is on its way. It works once, for fifteen minutes.')) : null;
        const botCheck = this.botKey ? component(Turnstile, { id: 'login-verify', siteKey: this.botKey, action: 'login', label: __('Bot protection'),
            // Cloudflare accepts a token once.
            resetKey: problem, responseFieldName: 'turnstile', onTokenChange: token => this.credentials ? this.form.setValue('turnstile', token) : this.link.setValue('turnstile', token) }) : null;
        if (!this.credentials) return html`
            <h1 class="mb-6 text-xl font-semibold text-foreground">${__('Login')}</h1>
            ${this.magicLink ? html`<form ...=${this.link.attributes} class="space-y-4">
                ${component(Field, { label: __('Email'), field: this.link.field('email'),
                    control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'username', spellcheck: 'false', required: true, placeholder: 'user@example.com' }) })}
                ${linkSent}
                ${botCheck}
                ${problem ? component(Alert, { variant: 'destructive' }, problem) : null}
                ${component(Button, { type: 'submit', block: true }, __('Email me a sign-in link'))}
            </form>` : problem ? component(Alert, { variant: 'destructive' }, problem) : null}
            ${this.magicLink && providers ? html`<div class="mt-6 flex items-center gap-3" aria-hidden="true">
                <div class="h-px flex-1 bg-border"></div>
                <span class="text-xs font-medium uppercase text-muted-foreground">or</span>
                <div class="h-px flex-1 bg-border"></div>
            </div>` : null}
            ${providers}
        `;
        return html`
            <h1 class="mb-6 text-xl font-semibold text-foreground">${__('Login')}</h1>
            <form ...=${this.form.attributes} class="space-y-4">
                ${component(Field, { label: __('Email'), field: this.form.field('email'),
                    control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'username', spellcheck: 'false', required: true, placeholder: 'user@example.com' }) })}
                ${component(Field, { label: __('Password'), field: this.form.field('password'),
                    control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'current-password', required: true }) })}
                <div class="flex items-center ${this.magicLink ? 'justify-between' : 'justify-end'} gap-3 text-sm">
                    ${this.magicLink ? html`<button type="button" class="text-primary hover:underline bg-transparent border-none p-0 cursor-pointer" @click=${() => this.emailLink()}>${__('Email me a sign-in link')}</button>` : null}
                    <a href="/auth/forgot-password" class="text-primary hover:underline">${__('Forgot password?')}</a>
                </div>
                ${linkSent}
                ${botCheck}
                ${problem ? component(Alert, { variant: 'destructive' }, problem) : null}
                ${component(Button, { type: 'submit', block: true }, __('Sign In'))}
            </form>
            ${providers ? html`<div class="mt-6 flex items-center gap-3" aria-hidden="true">
                <div class="h-px flex-1 bg-border"></div>
                <span class="text-xs font-medium uppercase text-muted-foreground">or</span>
                <div class="h-px flex-1 bg-border"></div>
            </div>${providers}` : null}
            ${this.passkeys ? html`<div class="mt-4 space-y-4">
                <p class="flex items-center gap-3 text-xs uppercase text-muted-foreground"><span class="h-px flex-1 bg-border"></span>${__('or')}<span class="h-px flex-1 bg-border"></span></p>
                ${component(Button, { type: 'button', variant: 'outline', block: true, '@click': () => this.signInWithPasskey() }, __('Sign in with a passkey'))}
            </div>` : null}
            <p class="mt-6 text-center text-sm text-muted-foreground" ?hidden=${!this.canRegister}>
                ${__("Don't have an account?")}
                <a href=${this.returnTo ? `/auth/register?redirect=${encodeURIComponent(this.returnTo)}` : '/auth/register'} class="text-primary font-medium hover:underline">${__('Register')}</a>
            </p>
        `;
    }
}

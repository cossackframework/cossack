import { Cossack, Page, State, ClientStore, Validate, Client, Server, storeRules } from '@cossackframework/core';
import { Field, Input, PasswordInput, Button, Alert, Turnstile } from '@cossackframework/ui';
import { html, component, bind, unsafeHTML } from '@cossackframework/renderer';
import { setCookie } from 'hono/cookie';
import { authSessions, beginTwoFactor, completePasskeySignIn, createSession, loginUser, passkeySignIn, registrationOpen, requestMagicLink, twoFactorAvailable, TWO_FACTOR_COOKIE } from '#app/auth';
import { loginInput, returnPath, type LoginInput } from '#app/auth-input';
import { botCheckKey, passesBotCheck } from '#app/auth-bot-check';
import { BOT_CHECK_FAILED, botCheckToken } from '#app/auth-bot-token';
import { authOptions } from '#app/auth-options';
import { OAUTH_PROVIDER_ICONS, OAUTH_PROVIDER_LABELS } from '#app/auth-providers';

/** Why a provider's sign-in did not happen, by the `oauth` query the callback sends. */
const OAUTH_REFUSALS: Record<string, string> = {
    unverified: 'The provider did not confirm your email address, so it cannot sign you in here.',
    closed: 'There is no account for this email, and registration is closed on this site.',
    pending: 'Your account waits for an administrator to approve it. We will email you when it is ready.',
    inactive: 'This account cannot sign in.',
    passkey: 'Two-step sign-in is required, and this account\'s second step is its passkey. Sign in with your passkey.',
};

/** Sign-in failures the visitor is told about, after the password matched or before it is checked; see auth.ts. */
const TOLD = new Set(['SignInLockedError', 'SignInPendingError', 'SignInPasskeyError', 'SignInMemberError']);
import { usePasskey } from '#app/passkeys.client';

interface LoginForm {
    email: string;
    password: string;
}

@Page({ transport: 'http' })
export default class LoginPage extends Cossack {
    @ClientStore()
    @Validate({
        rules: storeRules<LoginForm>({
            email: { required: true, email: true, message: 'Enter a valid email' },
            password: { required: true, minLength: 8, message: 'Password must be at least 8 characters' },
        }),
        config: { trigger: 'all', runOn: 'client' }
    })
    form: LoginForm = { email: '', password: '' };

    @State() error = '';
    @State() canRegister = true;
    /** The auth store supports passkeys. */
    @State() passkeys = false;
    /** A sign-in link was requested: the page says to check the email, whatever the address. */
    @State() linkSent = false;
    /** The Turnstile site key while the bot check is on. */
    @State() botKey: string | null = null;
    /** Where to go once signed in: the `redirect` query, such as a members-only entry. Checked again on use. */
    @State() returnTo = '';
    /** The OAuth providers the project offers (src/dashboard.config.ts), each a button. */
    @State() oauth: string[] = [];
    /** Email and password sign-in is on; off, the page has no password field. */
    @State() credentials = true;
    /** Sign-in links by email are on (`magic-link`). */
    @State() magicLink = true;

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

    /** Where a completed sign-in goes: the page the visitor came from, or the configured default. */
    private signedInPath(): string {
        return returnPath(this.returnTo) ?? config('auth.redirectAfterLogin');
    }

    @Client()
    async handleSubmit(event: Event) {
        event.preventDefault();
        this.error = '';
        const ok = await this.validateAll();
        if (!ok) return;
        try {
            await this.login({ email: this.form.email, password: this.form.password, turnstile: botCheckToken(event.target) });
        } catch {
            this.error = 'Could not sign in. Check your details and try again.';
        }
    }

    /** A field marked wrong is checked again as it is edited, so its message goes once the value is fixed. A submit checks every field. */
    @Client()
    async recheck(field: keyof LoginForm, value: string) {
        this.form[field] = value;
        if (this.hasError(`form.${field}`)) await this.validateProperty(`form.${field}`, 'input');
    }

    @Server({ input: loginInput })
    async login(submitted: LoginInput) {
        // Native server calls bypass decorator gates, so validate here too.
        const { email, password, turnstile } = await loginInput.parse(submitted);
        this.error = '';
        if (!(await passesBotCheck(turnstile, 'login'))) { this.error = BOT_CHECK_FAILED; return; }
        try {
            const user = await loginUser(email, password);
            if (!user) { this.error = 'Invalid credentials'; return; }
            // With an authenticator app, the password only starts the sign-in.
            const pending = await beginTwoFactor(user.id);
            if (pending) {
                setCookie(this.c, TWO_FACTOR_COOKIE, pending, { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 300, secure: new URL(this.c.req.url).protocol === 'https:' });
                const back = returnPath(this.returnTo);
                this.redirect(back ? `/auth/two-factor?redirect=${encodeURIComponent(back)}` : '/auth/two-factor');
                return;
            }
            const { headers } = await authSessions.create(user.id, this.c);
            headers.forEach((value, key) => this.c.header(key, value));
            this.redirect(this.signedInPath());
        } catch (error) {
            // A lock (too many wrong passwords) and an account awaiting approval are the failures the visitor is told about.
            this.error = TOLD.has((error as Error)?.name) ? (error as Error).message : 'Could not sign in. Try again.';
        }
    }

    @Client()
    async emailLink(event: Event) {
        event.preventDefault();
        if (!this.form.email) { this.error = __('Enter your email first.'); return; }
        await this.sendLink(this.form.email, botCheckToken((event.target as HTMLElement | null)?.closest?.('form') ?? null));
    }

    /**
     * Email a one-time sign-in link; the answer is the same whether the account exists. The link
     * returns to the page the visitor came from, as a password sign-in does.
     */
    @Server()
    async sendLink(email: string, turnstile = '') {
        this.error = '';
        if (!authOptions.authMethods.includes('magic-link')) return;
        if (!(await passesBotCheck(turnstile, 'login'))) { this.error = BOT_CHECK_FAILED; return; }
        try { await requestMagicLink(String(email).trim().toLowerCase().slice(0, 254), returnPath(this.returnTo) ?? ''); } catch { /* the page says the same either way */ }
        this.linkSent = true;
    }

    /** Sign in with a passkey: no password and no code. */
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

    @Server()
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
        const linkSent = this.linkSent ? component(Alert, {}, __('If an account exists for that email, a sign-in link is on its way. It works once, for fifteen minutes.')) : null;
        const botCheck = this.botKey ? component(Turnstile, { id: 'login-verify', siteKey: this.botKey, action: 'login', label: __('Bot protection') }) : null;
        if (!this.credentials) return html`
            <h3 class="mb-6 text-xl font-semibold text-foreground">${__('Login')}</h3>
            ${this.magicLink ? html`<form @submit="${(e: Event) => this.emailLink(e)}" class="space-y-4">
                ${component(Field, { label: __('Email'), for: 'email', error: this.getError('form.email'),
                    control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'username', spellcheck: 'false', required: true, placeholder: 'user@example.com', '.value': bind(this.form, 'email') }) })}
                ${linkSent}
                ${botCheck}
                ${this.error ? component(Alert, { variant: 'destructive' }, this.error) : null}
                ${component(Button, { type: 'submit', block: true }, __('Email me a sign-in link'))}
            </form>` : this.error ? component(Alert, { variant: 'destructive' }, this.error) : null}
            ${this.magicLink && providers ? html`<div class="mt-6 flex items-center gap-3" aria-hidden="true">
                <div class="h-px flex-1 bg-border"></div>
                <span class="text-xs font-medium uppercase text-muted-foreground">or</span>
                <div class="h-px flex-1 bg-border"></div>
            </div>` : null}
            ${providers}
        `;
        return html`
            <h3 class="mb-6 text-xl font-semibold text-foreground">${__('Login')}</h3>
            <form @submit="${(e: Event) => this.handleSubmit(e)}" class="space-y-4">
                ${component(Field, { label: __('Email'), for: 'email', error: this.getError('form.email'),
                    control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'username', spellcheck: 'false', required: true, placeholder: 'user@example.com', variant: this.hasError('form.email') ? 'error' : 'default', '.value': bind(this.form, 'email'), '@input': (e: Event) => this.recheck('email', (e.target as HTMLInputElement).value) }) })}
                ${component(Field, { label: __('Password'), for: 'password', error: this.getError('form.password'),
                    control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'current-password', required: true, value: this.form.password, onValueChange: (v: string) => this.recheck('password', v) }) })}
                <div class="flex items-center ${this.magicLink ? 'justify-between' : 'justify-end'} gap-3 text-sm">
                    ${this.magicLink ? html`<button type="button" class="text-primary hover:underline bg-transparent border-none p-0 cursor-pointer" @click=${(e: Event) => this.emailLink(e)}>${__('Email me a sign-in link')}</button>` : null}
                    <a href="/auth/forgot-password" class="text-primary hover:underline">${__('Forgot password?')}</a>
                </div>
                ${linkSent}
                ${botCheck}
                ${this.error ? component(Alert, { variant: 'destructive' }, this.error) : null}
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

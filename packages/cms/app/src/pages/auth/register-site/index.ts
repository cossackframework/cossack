import { ActionValidationError, ClientVisibleError, Cossack, createForm, isClientVisibleError, Page, Server, server$, State } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { Alert, Button, Field, Input, PasswordInput, Turnstile } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { networkSite } from '@cossackframework/cms/server/internal';
import { authSessions, logout, type PublicUser } from '#app/auth';
import { registerSite, siteRegistrationOpen } from '#app/cms/site-registration';
import { botCheckKey, passesBotCheck } from '#app/auth-bot-check';
import { BOT_CHECK_FAILED } from '#app/auth-bot-token';
import { networkFor, siteUrl, type CmsBindings } from '#app/cms/index';

const registerSiteInput = input.object({
    siteName: input.string({ required: true, maxLength: 120, message: () => __('Enter a site name of at most 120 characters.') }),
    subdomain: input.string({ required: true, maxLength: 40, message: () => __('Enter a site address of at most 40 characters.') }),
    name: input.string({ maxLength: 191 }),
    email: input.string({ maxLength: 191 }),
    password: input.string({ maxLength: 1024 }),
    turnstile: input.string({ maxLength: 4096 }).optional(),
});
type RegisterSiteInput = InputOf<typeof registerSiteInput>;

@Page({ transport: 'http' })
export default class RegisterSitePage extends Cossack {
    form = createForm(this, registerSiteInput, {
        id: 'site', action: this.register,
        values: { siteName: '', subdomain: '', name: '', email: '', password: '', turnstile: '' },
    });

    @State() sent = false;
    @State() error = '';

    site = server$(async () => {
        const closed = !(await siteRegistrationOpen());
        const network = networkFor(this.c.env as CmsBindings);
        return {
            closed, botKey: botCheckKey(), signedInAs: (this.c.get('user') as PublicUser | undefined)?.email ?? null,
            suffix: closed ? '' : (await network.settings()).subdomainSuffix || network.subdomainSuffix || 'localhost',
        };
    }, { initial: { closed: false, botKey: null, signedInAs: null, suffix: '' } });

    post() {
        return this.form.post();
    }

    @Server({ input: registerSiteInput })
    async register(values: RegisterSiteInput) {
        if (!(await passesBotCheck(values.turnstile, 'register'))) throw new ClientVisibleError(BOT_CHECK_FAILED);
        const user = (this.c.get('user') as PublicUser | undefined) ?? null;
        if (!user) {
            const errors: Record<string, string> = {};
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) errors.email = __('Enter a valid email');
            if (values.password.length < 8) errors.password = __('Password must be at least 8 characters');
            if (Object.keys(errors).length) throw new ActionValidationError(errors);
        }
        try {
            const network = networkFor(this.c.env as CmsBindings);
            const suffix = (await network.settings()).subdomainSuffix || network.subdomainSuffix || 'localhost';
            const site = { name: values.siteName, host: `${values.subdomain.trim().toLowerCase()}.${suffix}` };
            const result = await registerSite(user ? { site } : { site, name: values.name, email: values.email.trim(), password: values.password }, user?.id ?? null);
            if (result.signIn) {
                const { headers } = await authSessions.create(result.user, this.c);
                headers.forEach((value, key) => this.c.header(key, value));
            }
            // The new site's sign-in link signs this account in on the site's own domain.
            const record = await network.sites.get(result.site);
            const target = record ? siteUrl(this.c.env as CmsBindings, networkSite(record)) : undefined;
            this.redirect(target ? `${target.replace(/\/+$/, '')}/auth/tenant/start?next=${encodeURIComponent('/dashboard')}` : '/dashboard');
        } catch (error) {
            throw new ClientVisibleError(isClientVisibleError(error) ? error.message : 'Could not register the site. Try again.');
        }
    }

    @Server()
    async signOut() {
        this.error = '';
        try {
            const { headers } = await logout(this.c);
            headers.forEach((value, key) => this.c.header(key, value));
            this.redirect('/auth/register-site');
        } catch {
            this.error = 'Could not sign out. Try again.';
        }
    }

    render() {
        if (this.site.closed) return html`
            <h1 class="mb-3 text-xl font-semibold text-foreground">${__('Register a site')}</h1>
            ${component(Alert, {}, __('Site registration is closed on this network.'))}
            <p class="mt-6 text-center text-sm text-muted-foreground"><a href="/auth/login" class="text-primary font-medium hover:underline">${__('Sign in')}</a></p>`;
        if (this.sent) return html`
            <h1 class="mb-3 text-xl font-semibold text-foreground">${__('Check your email')}</h1>
            ${component(Alert, {}, __('We sent you a link to confirm your email address. Open it to create your site; it works for two days.'))}
            <p class="mt-6 text-center text-sm text-muted-foreground"><a href="/auth/login" class="text-primary font-medium hover:underline">${__('Back to sign in')}</a></p>`;
        return html`
            <h1 class="mb-6 text-xl font-semibold text-foreground">${__('Register a site')}</h1>
            <form ...=${this.form.attributes} class="space-y-4" data-register-site>
                ${component(Field, { label: __('Site name'), field: this.form.field('siteName'),
                    control: attributes => component(Input, { ...attributes, type: 'text', required: true, maxlength: 120 }) })}
                ${component(Field, { label: __('Site address'), field: this.form.field('subdomain'), hint: `${__('Lowercase letters, digits and hyphens.')} ${__('Your site will be at')} ${this.form.values.subdomain || 'name'}.${this.site.suffix}`,
                    control: attributes => html`<div class="flex items-center gap-2">
                        ${component(Input, { ...attributes, type: 'text', required: true, maxlength: 40, pattern: '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?', autocapitalize: 'off', spellcheck: 'false' })}
                        <span class="shrink-0 text-sm text-muted-foreground">.${this.site.suffix}</span>
                    </div>` })}
                ${this.site.signedInAs ? html`<p class="text-sm text-muted-foreground" data-signed-in-as>${__('Signed in as')} <span class="font-medium text-foreground">${this.site.signedInAs}</span>. ${__('The site will be yours.')}</p>` : html`
                ${component(Field, { label: __('Your name'), field: this.form.field('name'),
                    control: attributes => component(Input, { ...attributes, type: 'text', autocomplete: 'name' }) })}
                ${component(Field, { label: __('Email'), field: this.form.field('email'),
                    control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'username', spellcheck: 'false', required: true }) })}
                ${component(Field, { label: __('Password'), field: this.form.field('password'), hint: __('At least 8 characters. Have an account? Enter its email and password.'),
                    control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'new-password', required: true, minlength: 8 }) })}`}
                ${this.site.botKey ? component(Turnstile, { id: 'register-site-verify', siteKey: this.site.botKey, action: 'register', label: __('Bot protection'),
                    // Cloudflare accepts a token once.
                    resetKey: this.form.error, responseFieldName: 'turnstile', onTokenChange: token => this.form.setValue('turnstile', token) }) : null}
                ${this.form.error || this.error ? component(Alert, { variant: 'destructive' }, this.form.error || this.error) : null}
                ${component(Button, { type: 'submit', block: true }, __('Create site'))}
            </form>
            ${this.site.signedInAs ? html`<p class="mt-6 text-center text-sm text-muted-foreground">
                ${__('Another account?')}
                <button type="button" class="text-primary font-medium hover:underline" @click=${() => this.signOut()} data-sign-out>${__('Sign out')}</button>
            </p>` : html`<p class="mt-6 text-center text-sm text-muted-foreground">
                ${__('Already have a site?')}
                <a href="/auth/login" class="text-primary font-medium hover:underline">${__('Sign in')}</a>
            </p>`}`;
    }
}

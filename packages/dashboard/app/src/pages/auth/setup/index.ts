import { ClientVisibleError, Cossack, Page, Server, State, createForm, isClientVisibleError, type HeadValue } from '@cossackframework/core';
import { Alert, Button, Field, Input, PasswordInput } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { authSessions, completeSetup, setupRequired } from '#app/auth';
import { setupInput, type SetupInput } from '#app/auth-input';

@Page({ transport: 'http' })
export default class SetupPage extends Cossack {
    form = createForm(this, setupInput, { id: 'setup', values: { code: '', name: '', email: '', password: '' }, action: this.setup });

    @State() done = false;

    head(): HeadValue {
        return { title: 'Set up your site' };
    }

    async init() {
        this.done = !(await setupRequired());
    }

    post() {
        return this.form.post();
    }

    @Server({ input: setupInput })
    async setup({ code, name, email, password }: SetupInput) {
        try {
            const user = await completeSetup(code, { email, password, name });
            const { headers } = await authSessions.create(user.id, this.c);
            headers.forEach((value, key) => this.c.header(key, value));
            this.redirect(config('auth.redirectAfterLogin'));
        } catch (error) {
            throw new ClientVisibleError(isClientVisibleError(error) ? error.message : 'The administrator could not be created.');
        }
    }

    render() {
        if (this.done) return html`
            <h1 class="mb-3 text-xl font-semibold text-foreground">${__('Set up your site')}</h1>
            ${component(Alert, {}, __('This site is already set up.'))}
            <p class="mt-6 text-center text-sm text-muted-foreground"><a href="/auth/login" class="text-primary font-medium hover:underline">${__('Sign in')}</a></p>
        `;
        return html`
            <h1 class="mb-2 text-xl font-semibold text-foreground">${__('Set up your site')}</h1>
            <p class="mb-6 text-sm text-muted-foreground">${__('Create the first account. It administers the site.')}</p>
            <form ...=${this.form.attributes} class="space-y-4">
                ${component(Field, { label: __('Setup code'), field: this.form.field('code'), hint: __('The value of SETUP_CODE in the environment.'),
                    control: attributes => component(Input, { ...attributes, type: 'password', autocomplete: 'off', required: true }) })}
                ${component(Field, { label: __('Name'), field: this.form.field('name'),
                    control: attributes => component(Input, { ...attributes, type: 'text', autocomplete: 'name' }) })}
                ${component(Field, { label: __('Email'), field: this.form.field('email'),
                    control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'username', spellcheck: 'false', required: true }) })}
                ${component(Field, { label: __('Password'), field: this.form.field('password'),
                    control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'new-password', required: true, minlength: 8 }) })}
                ${this.form.error ? component(Alert, { variant: 'destructive' }, this.form.error) : null}
                ${component(Button, { type: 'submit', block: true }, __('Create administrator'))}
            </form>
        `;
    }
}

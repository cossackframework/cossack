import { Cossack, ClientVisibleError, Page, Server, createForm, type HeadValue } from '@cossackframework/core';
import { Field, PasswordInput, Button, Alert } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { resetPassword } from '#app/auth';
import { resetPasswordInput, type ResetPasswordInput } from '#app/auth-input';

@Page({ transport: 'http' })
export default class ResetPasswordPage extends Cossack {
    form = createForm(this, resetPasswordInput, { id: 'reset', values: { token: '', password: '', confirm: '' }, action: this.doReset });

    init() {
        this.form.reset({ token: this.c.req.query('token') ?? '', password: '', confirm: '' });
    }

    post() {
        return this.form.post();
    }

    @Server({ input: resetPasswordInput })
    async doReset({ token, password }: ResetPasswordInput) {
        let done: boolean;
        try {
            done = await resetPassword(token, password);
        } catch {
            throw new ClientVisibleError('Could not reset the password. Request a new reset link.');
        }
        if (!done) throw new ClientVisibleError('Invalid or expired reset link');
        this.redirect('/auth/login');
    }

    head(): HeadValue {
        return { title: __('Reset Password') };
    }

    render() {
        return html`
            <h1 class="mb-6 text-xl font-semibold text-foreground">${__('Reset Password')}</h1>
            <form ...=${this.form.attributes} class="space-y-4">
                <input ...=${this.form.field('token').input} type="hidden">
                ${component(Field, { label: __('New Password'), field: this.form.field('password'),
                    control: attributes => component(PasswordInput, { ...attributes, placeholder: '••••••••', autocomplete: 'new-password', required: true, minlength: 8 }) })}
                ${component(Field, { label: __('Confirm New Password'), field: this.form.field('confirm'),
                    control: attributes => component(PasswordInput, { ...attributes, placeholder: '••••••••', autocomplete: 'new-password', required: true }) })}
                ${this.form.error ? component(Alert, { variant: 'destructive' }, this.form.error) : null}
                ${component(Button, { type: 'submit', block: true }, __('Reset Password'))}
            </form>
        `;
    }
}

import { ClientVisibleError, Cossack, Page, State, Server, createForm, type HeadValue } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { Card, CardBody, CardHeader, Checkbox, Field, Input, PasswordInput, Button, Form } from '@cossackframework/ui';
import { linkButton, notice, pageHeader } from '@cossackframework/ui/blocks';
import { html, component } from '@cossackframework/renderer';
import { canAssignRoles, canGrantRoles, guard } from '#app/services/rbac';
import { createUser } from '#app/services/users';
import { defaultRole, getRole, listRoles, type RoleDetail } from '#app/services/roles';
import type { PublicUser } from '#app/auth';
import { email } from '#app/auth-input';

const newUserInput = input.object({
    name: input.string({ maxLength: 191 }),
    email,
    password: input.string({ required: false, minLength: 8, maxLength: 1024, message: () => __('Password must be at least 8 characters') }),
    roleIds: input.array(input.string({ maxLength: 200 }), { maxItems: 50 }),
    invite: input.boolean(),
}).refine(value => value.invite || value.password !== '', { path: 'password', message: () => __('Enter a password, or send an invitation.') });
type NewUserInput = InputOf<typeof newUserInput>;

@Page({ transport: 'http', middlewares: [guard.requireRole('admin')] })
export default class NewUserPage extends Cossack {
    form = createForm(this, newUserInput, {
        id: 'user', action: this.create,
        values: { name: '', email: '', password: '', roleIds: [], invite: false },
    });

    @State() canAssignRoles = false;
    @State() roles: RoleDetail[] = [];
    @State() defaultRoleName = '';

    async init() {
        this.canAssignRoles = canAssignRoles(this.user as PublicUser | undefined);
        const fallback = await defaultRole();
        this.defaultRoleName = fallback?.name ?? '';
        if (this.canAssignRoles) {
            this.roles = await listRoles();
            this.form.reset({ name: '', email: '', password: '', roleIds: fallback ? [fallback.id] : [], invite: false });
        }
    }

    post() {
        return this.form.post();
    }

    @Server({ input: newUserInput })
    async create({ name, email, password, roleIds, invite }: NewUserInput) {
        const chosen = canAssignRoles(this.user as PublicUser | undefined) ? [...new Set(roleIds)] : undefined;
        if (chosen) {
            const roles = await Promise.all(chosen.map(id => getRole(id)));
            if (roles.some(role => !role)) throw new ClientVisibleError(__('Role not found'));
            if (!canGrantRoles(this.user as PublicUser | undefined, roles as RoleDetail[])) throw new ClientVisibleError(__('You cannot give a role with permissions you do not have.'));
        }
        await createUser({ email, ...(invite ? { invite: true } : { password }), name: name || undefined, ...(chosen ? { roleIds: chosen } : {}) });
        this.redirect('/dashboard/users');
    }

    head(): HeadValue {
        return { title: __('New user') };
    }

    render() {
        return html`
            <div class="max-w-2xl space-y-6">
                ${pageHeader(__('New user'), { description: __('Create a new user account.') })}
                ${this.form.error ? notice(this.form.error, 'error') : null}

                ${component(Card, {}, html`
                    ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Details')}</h2>`)}
                    ${component(CardBody, {}, html`
                        ${component(Form, this.form.attributes, html`
                            <div class="flex flex-col space-y-4">
                            ${component(Field, { label: __('Name'), field: this.form.field('name'),
                                control: attributes => component(Input, { ...attributes, type: 'text' }) })}
                            ${component(Field, { label: __('Email'), field: this.form.field('email'),
                                control: attributes => component(Input, { ...attributes, type: 'email', placeholder: 'user@example.com' }) })}
                            ${component(Checkbox, { ...this.form.field('invite').input, label: __('Send an invitation email with a link to set the password') })}
                            ${this.form.values.invite ? null : component(Field, { label: __('Password'), field: this.form.field('password'),
                                control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'new-password' }) })}
                            ${this.canAssignRoles ? html`<fieldset class="space-y-2">
                                <legend class="mb-1 text-sm font-medium text-foreground">${__('Roles')}</legend>
                                ${this.roles.length ? this.roles.map(role => html`<div>${component(Checkbox, { ...this.form.field('roleIds', { option: role.id }).input, label: role.name })}</div>`)
                                    : html`<p class="text-sm text-muted-foreground">${__('No roles defined yet.')}</p>`}
                            </fieldset>` : html`<p class="text-sm text-muted-foreground">${this.defaultRoleName
                                ? `${__('The new user gets the default role')}: ${this.defaultRoleName}.`
                                : __('The new user starts without a role.')}</p>`}
                            <div class="flex items-center gap-2">
                                ${component(Button, { type: 'submit' }, __('Create user'))}
                                ${linkButton(__('Cancel'), '/dashboard/users', 'outline')}
                            </div>
                            </div>
                        `)}
                    `)}
                `)}
            </div>
        `;
    }
}

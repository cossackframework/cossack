import { Cossack, Page, Server, State, createForm, type HeadValue } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { Card, CardBody, CardHeader, Field, Input, Button, Checkbox, Form } from '@cossackframework/ui';
import { linkButton, notice, pageHeader } from '@cossackframework/ui/blocks';
import { html, component } from '@cossackframework/renderer';
import { requireRoleManager } from '#app/services/rbac';
import { createRole } from '#app/services/roles';
import type { Permission } from '#app/lib/permissions';
import { rolePermissions } from '#app/dashboard/access';

const roleInput = input.object({
    name: input.string({ required: true, maxLength: 120, message: () => __('Enter a role name of at most 120 characters.') }),
    permissions: input.array(input.string({ maxLength: 200 })),
});
type RoleInput = InputOf<typeof roleInput>;

@Page({ transport: 'http', middlewares: [requireRoleManager] })
export default class NewRolePage extends Cossack {
    form = createForm(this, roleInput, { id: 'role', values: { name: '', permissions: [] }, action: this.create });

    @State() permissions: { key: string; label: string }[] = [];

    @Server()
    async init() {
        this.permissions = rolePermissions();
    }

    post() {
        return this.form.post();
    }

    @Server({ input: roleInput })
    async create({ name, permissions }: RoleInput) {
        await createRole({ name, permissions: permissions as Permission[] });
        this.redirect('/dashboard/roles');
    }

    head(): HeadValue {
        return { title: __('New role') };
    }

    render() {
        return html`
            <div class="max-w-2xl space-y-6">
                ${pageHeader(__('New role'), { description: __('Define a role and the permissions it grants.') })}
                ${this.form.error ? notice(this.form.error, 'error') : null}

                ${component(Card, {}, html`
                    ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Details')}</h2>`)}
                    ${component(CardBody, {}, html`
                        ${component(Form, this.form.attributes, html`
                            <div class="flex flex-col space-y-4">
                            ${component(Field, { label: __('Name'), field: this.form.field('name'),
                                control: attributes => component(Input, { ...attributes, type: 'text', placeholder: 'editor' }) })}

                            <div>
                                <p class="text-sm font-medium text-foreground mb-2">${__('Permissions')}</p>
                                <div class="space-y-2">
                                    ${this.permissions.map(({ key: perm, label }) => html`
                                        <div class="[&_.cs-checkbox]:items-start [&_.cs-checkbox>input]:mt-0.5">${component(Checkbox, this.form.field('permissions', { option: perm }).input, html`<span>
                                            <span class="block text-sm text-foreground">${__(label)}</span>
                                            <span class="block text-xs text-muted-foreground font-mono">${perm}</span>
                                        </span>`)}</div>
                                    `)}
                                </div>
                            </div>

                            <div class="flex items-center gap-2">
                                ${component(Button, { type: 'submit' }, __('Create role'))}
                                ${linkButton(__('Cancel'), '/dashboard/roles', 'outline')}
                            </div>
                            </div>
                        `)}
                    `)}
                `)}
            </div>
        `;
    }
}

import { ActionValidationError, ClientVisibleError, Cossack, Page, State, ClientState, Client, Server, createForm, type HeadValue } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { Alert, Card, CardBody, CardHeader, Field, Input, PasswordInput, Button, Checkbox, Form, Tabs } from '@cossackframework/ui';
import { notice, pageHeader } from '@cossackframework/ui/blocks';
import { html, component } from '@cossackframework/renderer';
import { canAssignRoles, canManageUser, canManageAccess, guard, canGrantRoles } from '#app/services/rbac';
import { getUser, updateUser, syncUserRoles, changeUserPassword, type UserDetail } from '#app/services/users';
import { listRoles, type RoleDetail } from '#app/services/roles';
import {
    apiTokensAvailable, avatarUploads, createApiToken, listApiTokens, resetSecondFactors, revokeApiToken, revokeSessionOf, revokeSessionsOf, securityStatus, sessionsOf,
    passwordMatches, twoFactorAvailable, uploadAvatar, type ApiToken, type PublicUser, type SessionInfo,
} from '#app/auth';
import { email, password } from '#app/auth-input';
import { AppPasswords } from '#app/dashboard/app-passwords';
import { avatarField } from '#app/dashboard/avatar-field';
import { sessionTable } from '#app/dashboard/session-list';
import { countBadge, rememberTab, tabFromQuery } from '#app/dashboard/tabs';
import { userFields, UserFields, type UserFieldsData } from '#app/dashboard/user-sections';

const userInput = input.object({
    name: input.string({ required: true, maxLength: 191, message: () => __('Name is required') }),
    email,
    avatar: input.string({ maxLength: 2048 }),
    currentPassword: input.string({ maxLength: 1024 }),
    roleIds: input.array(input.string({ maxLength: 200 })),
});
type UserInput = InputOf<typeof userInput>;

const passwordInput = input.object({ password, confirm: input.string(), current: input.string({ maxLength: 1024 }) })
    .refine(value => value.password === value.confirm, { path: 'confirm', message: () => __('The passwords do not match.') });
type PasswordInputData = InputOf<typeof passwordInput>;

@Page({ transport: 'http', middlewares: [guard.requireRole('admin')] })
export default class EditUserPage extends Cossack {
    form = createForm(this, userInput, {
        id: 'user', action: this.save,
        values: { name: '', email: '', avatar: '', currentPassword: '', roleIds: [] },
        onSuccess: (_result, form) => { this.message = ''; form.reset({ ...form.values, currentPassword: '' }); },
    });
    passwordForm = createForm(this, passwordInput, {
        id: 'password', action: this.applyPasswordChange, values: { password: '', confirm: '', current: '' },
        onSuccess: (_result, form) => form.clear(),
    });

    @State() userDetail: UserDetail | null = null;
    @State() allRoles: RoleDetail[] = [];
    @State() canAssignRoles = false;
    @State() readOnly = false;
    @State() locked = false;
    @State() avatarUploads = false;
    @ClientState() uploading = false;
    @ClientState() avatarError = '';
    @ClientState() avatarPreview = '';
    // Do not name a field `user`, because it hides `this.user`, the signed-in user.

    @State() message = '';
    @State() error = '';
    @State() security: { available: boolean; totp: boolean; passkeys: number } = { available: false, totp: false, passkeys: 0 };
    @State() canSeeAccess = false;
    @State() sessions: SessionInfo[] = [];
    @State() sessionsError = '';
    @State() tokensAvailable = false;
    @State() tokens: ApiToken[] = [];
    @State() newToken = '';
    @State() tokensError = '';
    @State() tab = 'profile';
    @State() tabs: string[] = ['profile', 'security'];
    @State() fields: UserFieldsData | null = null;

    @Server()
    async init() {
        const id = this.c.req.param('id')!;
        this.canAssignRoles = canAssignRoles(this.user as PublicUser | undefined);
        this.avatarUploads = avatarUploads;
        const [user, roles] = await Promise.all([getUser(id), this.canAssignRoles ? listRoles() : Promise.resolve([])]);
        this.allRoles = roles;
        if (!user) {
            this.error = __('User not found');
            return;
        }

        this.userDetail = user;
        this.form.reset({ name: user.name, email: user.email, avatar: user.avatar ?? '', currentPassword: '', roleIds: user.roles.map(role => role.id) });
        this.readOnly = !canManageUser(this.user as PublicUser | undefined, user);
        this.locked = !!user.lockedProfile && user.id !== this.user?.id;
        if (twoFactorAvailable) {
            const status = await securityStatus(id);
            this.security = { available: true, totp: status.totp, passkeys: status.passkeys.length };
        }
        this.canSeeAccess = canManageAccess(this.user as PublicUser | undefined, user);
        if (this.canSeeAccess) {
            this.sessions = await sessionsOf(this.c, id);
            this.tokensAvailable = apiTokensAvailable && !this.locked;
            if (this.tokensAvailable) this.tokens = await listApiTokens(id);
        }
        this.tabs = ['profile', 'security', ...(this.canSeeAccess ? ['sessions'] : []), ...(this.tokensAvailable ? ['passwords'] : [])];
        this.tab = tabFromQuery(this.c.req.query('tab'), this.tabs);
        if (!this.readOnly) this.fields = await userFields(this.c, id);
    }

    private async accessOwner(): Promise<string> {
        const id = this.c.req.param('id')!;
        const target = await getUser(id);
        if (!target || !canManageAccess(this.user as PublicUser | undefined, target)) throw new ClientVisibleError(__('Only the user and administrators can manage this.'));
        return id;
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 })) })
    async endSession(reference: string) {
        const id = await this.accessOwner();
        this.sessionsError = (await revokeSessionOf(this.c, id, reference)) ? '' : __('The session could not be ended.');
        this.sessions = await sessionsOf(this.c, id);
    }

    @Server()
    async endOtherSessions() {
        const id = await this.accessOwner();
        await revokeSessionsOf(this.c, id);
        this.sessionsError = '';
        this.sessions = await sessionsOf(this.c, id);
    }

    /** The password acts as this user, not as the administrator who creates it. */
    @Server({ input: input.args(input.string({ maxLength: 200 }), input.enum(['read', 'write']), input.number({ integer: true, min: 0, max: 36_500 }).optional()) })
    async addToken(name: string, scope: 'read' | 'write', expiresInDays?: number): Promise<boolean> {
        const id = await this.accessOwner();
        this.tokensError = '';
        try {
            this.newToken = await createApiToken(id, name, scope, expiresInDays);
            this.tokens = await listApiTokens(id);
            return true;
        } catch (error) {
            this.tokensError = (error as Error).message;
            return false;
        }
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 })) })
    async deleteToken(tokenId: string) {
        const id = await this.accessOwner();
        await revokeApiToken(id, tokenId);
        this.tokens = await listApiTokens(id);
    }

    @Client()
    showTab(value: string) {
        this.tab = value;
        rememberTab(value, this.tabs);
    }

    @Server()
    async resetSecurity() {
        const id = await this.editable();
        await resetSecondFactors(id);
        this.security = { ...this.security, totp: false, passkeys: 0 };
    }

    private async editable(): Promise<string> {
        const id = this.c.req.param('id')!;
        const target = await getUser(id);
        if (!target) throw new ClientVisibleError(__('User not found'));
        if (!canManageUser(this.user as PublicUser | undefined, target)) throw new ClientVisibleError(__('Only an administrator can change this account.'));
        return id;
    }

    @Server({ input: userInput })
    async save({ name, email, avatar, currentPassword, roleIds }: UserInput) {
        const id = await this.editable();
        const saved = await getUser(id);
        if (!saved) throw new ClientVisibleError(__('User not found'));
        // Password resets go to this address, so a change needs the current password.
        if (id === this.user?.id && saved.email.trim().toLowerCase() !== email.trim().toLowerCase()
            && !(currentPassword && await passwordMatches(id, currentPassword))) {
            throw new ActionValidationError({ currentPassword: __('Enter your current password to change your email.') });
        }

        await updateUser(id, { name, email, avatar: avatar || null });
        if (canAssignRoles(this.user as PublicUser | undefined)) {
            const chosen = (await listRoles()).filter(role => roleIds.includes(role.id));
            if (!canGrantRoles(this.user as PublicUser | undefined, chosen)) throw new ClientVisibleError(__('You cannot give a role with permissions you do not have.'));
            await syncUserRoles(id, chosen.map(role => role.id));
        }
        this.userDetail = { ...saved, name, email, avatar: avatar || null };
    }

    @Client()
    async chooseAvatar(file: File) {
        this.avatarError = '';
        this.message = '';
        this.uploading = true;
        const preview = URL.createObjectURL(file);
        this.avatarPreview = preview;
        try {
            this.form.setValue('avatar', await this.storeAvatar(file));
            this.message = __('Picture updated.');
        } catch (e: any) {
            this.avatarError = e?.message || __('The picture could not be uploaded.');
        } finally {
            this.uploading = false;
            this.avatarPreview = '';
            URL.revokeObjectURL(preview);
        }
    }

    @Server({ input: input.args(input.file()) })
    async storeAvatar(file: File) {
        return uploadAvatar(await this.editable(), file);
    }

    @Client()
    async removeAvatar() {
        this.form.setValue('avatar', '');
        this.message = '';
        await this.clearAvatar();
        this.message = __('Picture removed.');
    }

    @Server()
    async clearAvatar() {
        await updateUser(await this.editable(), { avatar: null });
    }

    @Server({ input: passwordInput })
    async applyPasswordChange({ password, current }: PasswordInputData) {
        const id = await this.editable();
        if (id === this.user?.id) {
            const target = await getUser(id);
            if (!target || !current || !(await passwordMatches(id, current))) throw new ActionValidationError({ current: __('The current password is incorrect.') });
        }
        await changeUserPassword(id, password, id === this.user?.id ? this.c : undefined);
    }

    head(): HeadValue {
        return { title: this.userDetail?.name || this.userDetail?.email || __('User') };
    }

    render() {
        if (this.error) return notice(this.error, 'error');
        if (!this.userDetail) return html`<div class="text-sm text-muted-foreground">${__('Loading user details...')}</div>`;
        if (this.readOnly) return html`<div class="space-y-4 max-w-2xl">
            <h1 class="text-2xl font-bold text-foreground">${this.userDetail.name || this.userDetail.email}</h1>
            <p role="status" class="rounded-md border border-border px-3 py-2 text-sm text-foreground">${__('Only an administrator can change this account.')}</p>
            <a href="/dashboard/users" class="text-sm text-primary hover:underline">← ${__('All users')}</a>
        </div>`;

        const own = this.userDetail.id === this.user?.id;
        const lockedNote = html`<p role="status" data-locked-profile class="rounded-md border border-border px-3 py-2 text-sm text-foreground">${this.userDetail.lockedProfile}</p>`;
        const { values } = this.form;
        const profile = html`<div class="max-w-2xl space-y-6">
            ${component(Card, {}, html`
                ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Profile')}</h2>`)}
                ${component(CardBody, {}, this.locked ? html`<div class="space-y-3">
                    ${lockedNote}
                    <p class="text-sm text-foreground">${this.userDetail.name}<span class="block text-muted-foreground">${this.userDetail.email}</span></p>
                </div>` : html`
                    ${component(Form, this.form.attributes, html`
                        <div class="flex flex-col space-y-4">
                        ${component(Field, { label: __('Name'), field: this.form.field('name'),
                            control: attributes => component(Input, { ...attributes, type: 'text' }) })}
                        ${component(Field, { label: __('Email'), field: this.form.field('email'),
                            control: attributes => component(Input, { ...attributes, type: 'email' }) })}
                        ${own && values.email !== this.userDetail.email ? component(Field, { label: __('Current password'), field: this.form.field('currentPassword'), hint: __('Needed to change your own email.'),
                            control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'current-password' }) }) : null}
                        ${avatarField({ id: 'avatar', value: this.avatarPreview || values.avatar, name: this.userDetail.name || this.userDetail.email, uploads: this.avatarUploads,
                            uploading: this.uploading, error: this.avatarError, onFile: file => this.chooseAvatar(file),
                            onUrl: url => this.form.setValue('avatar', url), onRemove: () => this.removeAvatar() })}
                        <div>
                            ${component(Button, { type: 'submit' }, __('Save changes'))}
                        </div>
                        </div>
                    `)}
                `)}
            `)}

            ${this.canAssignRoles ? component(Card, {}, html`
                ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Roles')}</h2>`)}
                ${component(CardBody, {}, html`
                    <div class="space-y-3">
                        ${this.allRoles.length === 0
                            ? html`<p class="text-sm text-muted-foreground">${__('No roles defined yet.')}</p>`
                            : this.allRoles.map((role) => html`
                                <div>${component(Checkbox, { ...this.form.field('roleIds', { option: role.id }).input, label: role.name, form: this.form.id })}</div>
                            `)}
                    </div>
                    <div class="mt-6">
                        ${component(Button, { type: 'submit', variant: 'outline', form: this.form.id }, __('Save roles'))}
                    </div>
                `)}
            `) : null}

            ${this.fields ? component(UserFields, { userId: this.userDetail.id, data: this.fields }) : null}
        </div>`;
        const security = html`<div class="max-w-2xl space-y-6">
            ${component(Card, {}, html`
                ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Change password')}</h2>`)}
                ${component(CardBody, {}, this.locked ? lockedNote : html`
                    ${component(Form, this.passwordForm.attributes, html`
                        <div class="flex flex-col space-y-4">
                            ${this.passwordForm.error || this.passwordForm.submitted ? component(Alert, { variant: this.passwordForm.error ? 'destructive' : 'success', announcement: 'polite' }, this.passwordForm.error ?? __('Password updated.')) : null}
                            ${own ? component(Field, { label: __('Current password'), field: this.passwordForm.field('current'),
                                control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'current-password' }) }) : null}
                            ${component(Field, { label: __('New password'), field: this.passwordForm.field('password'), hint: own ? __('You will sign in with it from now on.') : __('Leave the user a way back in — they\'ll need the new password to sign in.'),
                                control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'new-password' }) })}
                            ${component(Field, { label: __('Confirm new password'), field: this.passwordForm.field('confirm'),
                                control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'new-password' }) })}
                            <div>
                                ${component(Button, { type: 'submit', variant: 'outline' }, __('Update password'))}
                            </div>
                        </div>
                    `)}
                `)}
            `)}

            ${this.security.available ? component(Card, {}, html`
                ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Two-step sign-in')}</h2>`)}
                ${component(CardBody, { class: 'space-y-3' }, html`
                    <p class="text-sm text-muted-foreground">${this.security.totp || this.security.passkeys
                        ? `${this.security.totp ? __('Authenticator app on.') : __('No authenticator app.')} ${this.security.passkeys} ${this.security.passkeys === 1 ? __('passkey') : __('passkeys')}.`
                        : __('This user signs in with a password only.')}</p>
                    ${!this.locked && (this.security.totp || this.security.passkeys) ? component(Button, { type: 'button', variant: 'outline', '@click': async () => { this.message = ''; await this.resetSecurity(); this.message = __('Two-step sign-in reset.'); } }, __('Reset two-step sign-in')) : null}
                `)}
            `) : null}
        </div>`;
        const sessions = html`<div class="space-y-4">
            ${component(Card, {}, html`
                ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Active sessions')}</h2>
                    <p class="mt-1 text-sm text-muted-foreground">${own ? __('Devices signed in to your account.') : __('Devices signed in to this account.')}</p>`)}
                ${component(CardBody, {}, html`
                    ${this.sessionsError ? html`<p role="alert" class="mb-3 text-sm text-destructive">${this.sessionsError}</p>` : null}
                    ${sessionTable(this.sessions, { id: 'user-sessions', onRevoke: async (reference) => { this.message = ''; await this.endSession(reference); if (!this.sessionsError) this.message = __('Session ended.'); } })}`)}
            `)}
            ${this.sessions.some((session) => !session.current) ? html`<div class="flex justify-end">
                ${component(Button, { type: 'button', variant: 'outline', size: 'sm', '@click': async () => { this.message = ''; await this.endOtherSessions(); if (!this.sessionsError) this.message = __('Signed out.'); } },
                    own ? __('Sign out other sessions') : __('Sign out everywhere'))}
            </div>` : null}
        </div>`;

        const passwords = html`<div class="max-w-3xl">
            ${component(Card, {}, html`
                ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Application passwords')}</h2>
                    <p class="mt-1 text-sm text-muted-foreground">${own
                        ? __('Let apps and scripts use the content API as you: send the password as Authorization: Bearer.')
                        : __('Apps and scripts using these act as this user, with the user\'s roles. Create one for an integration account, then hand it to the app.')}</p>`)}
                ${component(CardBody, { class: 'space-y-3' }, html`
                    ${this.tokensError ? html`<p role="alert" class="text-sm text-destructive">${this.tokensError}</p>` : null}
                    ${component(AppPasswords, { tokens: this.tokens, newToken: this.newToken,
                        onAdd: (name: string, scope: 'read' | 'write', expiresInDays: number) => this.addToken(name, scope, expiresInDays), onRevoke: (tokenId: string) => this.deleteToken(tokenId) })}`)}
            `)}
        </div>`;

        return html`
            <div class=${`space-y-6 ${this.canSeeAccess ? 'max-w-4xl' : 'max-w-2xl'}`}>
                ${pageHeader(this.userDetail.name || this.userDetail.email, { description: this.canAssignRoles ? __('Edit user details and roles.') : __('Edit user details.') })}
                ${this.form.error ? notice(this.form.error, 'error') : this.message ? notice(this.message, 'success') : this.form.submitted ? notice(__('Saved.'), 'success') : null}

                ${component(Tabs, {
                          id: 'user-tabs', label: __('User'), value: this.tab, variant: 'underline',
                          onValueChange: (value: string) => this.showTab(value),
                          items: [
                              { value: 'profile', label: __('Profile'), content: profile },
                              { value: 'security', label: __('Security'), content: security },
                              ...(this.canSeeAccess ? [{ value: 'sessions', label: html`${__('Sessions')}${countBadge(this.sessions.length)}`, ariaLabel: `${__('Sessions')} (${this.sessions.length})`, content: sessions }] : []),
                              ...(this.tokensAvailable ? [{ value: 'passwords', label: html`${__('Application passwords')}${countBadge(this.tokens.length)}`, ariaLabel: `${__('Application passwords')} (${this.tokens.length})`, content: passwords }] : []),
                          ],
                      })}
            </div>
        `;
    }
}


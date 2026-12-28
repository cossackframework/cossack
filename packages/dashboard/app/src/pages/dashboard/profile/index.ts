import { Cossack, Page, State, ClientState, Client, Server, createForm, getLocale, getSupportedLocales, setLocale, type HeadValue } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { Card, CardBody, CardHeader, Field, Input, Button, Avatar, Form, NativeSelect } from '@cossackframework/ui';
import { notice, pageHeader } from '@cossackframework/ui/blocks';
import { html, component } from '@cossackframework/renderer';
import { avatarUploads, deleteOwnAccount, updateUserProfile, uploadAvatar } from '#app/auth';
import { avatarField } from '#app/dashboard/avatar-field';

function languageLabel(code: string): string {
    try { return new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code; } catch { return code; }
}

const profileInput = input.object({
    name: input.string({ required: true, maxLength: 191, message: () => __('Name is required') }),
    avatar: input.string({ maxLength: 2048 }),
});
type ProfileInput = InputOf<typeof profileInput>;

@Page({ transport: 'http' })
export default class ProfilePage extends Cossack {
    form = createForm(this, profileInput, { id: 'profile', values: { name: '', avatar: '' }, action: this.save, onSuccess: () => { this.message = ''; } });

    @State() error = '';
    @State() message = '';
    @State() userEmail = '';
    @State() avatarUploads = false;
    @ClientState() uploading = false;
    @ClientState() avatarError = '';
    @ClientState() avatarPreview = '';
    @State() languages: { code: string; label: string }[] = [];
    @State() language = '';

    head(): HeadValue {
        return { title: __('Profile') };
    }

    async init() {
        const user = this.user;
        if (user) {
            this.form.reset({ name: user.name, avatar: user.avatar ?? '' });
            this.userEmail = user.email;
        }
        this.avatarUploads = avatarUploads;
        this.languages = getSupportedLocales().map(code => ({ code, label: languageLabel(code) }));
        this.language = getLocale();
    }

    @Client()
    async chooseLanguage(event: Event) {
        this.error = '';
        try {
            await setLocale((event.target as HTMLSelectElement).value);
            window.location.reload();
        } catch {
            this.error = __('That language could not be loaded.');
        }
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
        return uploadAvatar(this.user!.id, file);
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
        await updateUserProfile(this.user!.id, { avatar: null });
    }

    post() {
        return this.form.post();
    }

    @Server({ input: profileInput })
    async save({ name, avatar }: ProfileInput) {
        await updateUserProfile(this.user!.id, { name, avatar: avatar || null });
    }

    @ClientState() deletePassword = '';
    @State() deleteError = '';

    @Client()
    async confirmDelete(event: Event) {
        event.preventDefault();
        if (!this.deletePassword || !window.confirm(__('Delete your account for good? This cannot be undone.'))) return;
        await this.deleteAccount(this.deletePassword);
    }

    @Server({ input: input.args(input.string({ maxLength: 1024 })) })
    async deleteAccount(password: string) {
        this.deleteError = '';
        try {
            const { headers } = await deleteOwnAccount(this.c, this.user!.id, password);
            headers.forEach((value, key) => this.c.header(key, value));
            this.redirect('/');
        } catch (error) {
            this.deleteError = (error as Error).message || __('The account could not be deleted.');
        }
    }

    render() {
        const { values } = this.form;
        const error = this.form.error ?? this.error;
        const message = this.message || (this.form.submitted ? __('Profile updated.') : '');
        return html`
            <div class="max-w-2xl space-y-6">
                ${pageHeader(__('Profile'), { description: __('Update your display name and avatar.'),
                    actions: html`<a href="/dashboard/profile/security" class="text-sm text-primary hover:underline">${__('Security and application passwords')} →</a>` })}
                ${message && !error ? notice(message, 'success') : null}
                ${error ? notice(error, 'error') : null}

                ${component(Card, {}, component(CardBody, {}, html`
                    <div class="flex items-center gap-4">
                        ${component(Avatar, { src: values.avatar || undefined, alt: values.name, size: 56 })}
                        <div>
                            <div class="text-sm text-muted-foreground">${__('Email')}</div>
                            <div class="text-foreground font-medium">${this.userEmail}</div>
                        </div>
                    </div>
                `))}

                ${component(Card, {}, html`
                    ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Edit profile')}</h2>`)}
                    ${component(CardBody, {}, html`
                        ${component(Form, this.form.attributes, html`
                            <div class="flex flex-col space-y-4">
                            ${component(Field, { label: __('Name'), field: this.form.field('name'),
                                control: attributes => component(Input, { ...attributes, type: 'text' }) })}
                            ${avatarField({ id: 'avatar', value: this.avatarPreview || values.avatar, name: values.name, uploads: this.avatarUploads, uploading: this.uploading, error: this.avatarError || this.form.errors.avatar,
                                onFile: file => this.chooseAvatar(file), onUrl: url => this.form.setValue('avatar', url), onRemove: () => this.removeAvatar() })}
                            <div>${component(Button, { type: 'submit' }, __('Save changes'))}</div>
                            </div>
                        `)}
                    `)}
                `)}

                ${this.languages.length > 1 ? component(Card, {}, html`
                    ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Dashboard language')}</h2>`)}
                    ${component(CardBody, {}, component(Field, { label: __('Language'), for: 'dashboard-language', hint: __('Kept in this browser.'),
                        control: attributes => component(NativeSelect, { ...attributes, '@change': (event: Event) => this.chooseLanguage(event) }, html`
                            ${this.languages.map(language => html`<option value=${language.code} ?selected=${language.code === this.language}>${language.label}</option>`)}`) }))}
                `) : null}
                ${component(Card, {}, html`
                    ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-destructive">${__('Delete your account')}</h2>
                        <p class="text-sm text-muted-foreground">${__('Your account and its sessions go for good. What you published stays, without you as its author.')}</p>`)}
                    ${component(CardBody, {}, html`<form class="flex flex-wrap items-end gap-3" @submit=${(event: Event) => this.confirmDelete(event)}>
                        ${component(Field, { label: __('Your password'), for: 'delete-password', control: attributes => component(Input, { ...attributes, type: 'password', autocomplete: 'current-password', required: true,
                            '.value': this.deletePassword, '@input': (event: Event) => { this.deletePassword = (event.target as HTMLInputElement).value; } }) })}
                        ${component(Button, { type: 'submit', variant: 'destructive' }, __('Delete my account'))}
                        ${this.deleteError ? html`<p role="alert" class="w-full text-sm text-destructive">${this.deleteError}</p>` : null}
                    </form>`)}
                `)}
            </div>
        `;
    }
}

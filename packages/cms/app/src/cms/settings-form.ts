import { Checkbox, ColorPicker, Field, Input, NativeSelect, Textarea, UI_PALETTES, type FieldControlAttributes } from '@cossackframework/ui';
import { html, component, type TemplateResult } from '@cossackframework/renderer';
import { CmsError, hasPermission, isCmsError, PERMISSIONS, recordTitle, type Principal, type SettingDeclaration, type SettingsDocument, type SettingsGroup } from '@cossackframework/cms';
import { iconHref, isIconStyle, type FieldMediaKind, type SettingControl } from '@cossackframework/cms/internal';
import type { CmsHost } from '@cossackframework/cms/server';
import { findMedia } from './content';
import { SettingsFile, type SettingsMedia } from './settings-file';

export interface SettingRow { name: string; namespace: string; label: string; description: string; kind: string; min: number | null; max: number | null; choices: { value: string; label: string }[]; required: boolean; nullable: boolean; section: string; control?: SettingControl; fileKinds?: readonly FieldMediaKind[] }
export type SettingValue = string | boolean | null;
export type SettingValues = Record<string, SettingValue>;

export async function settingsEditorSnapshot(cms: CmsHost, principal: Principal): Promise<{ document: SettingsDocument; errors: Record<string, string> }> {
    try { return { document: await cms.settings.snapshot({ principal }), errors: {} }; }
    catch (error) {
        if (!isCmsError(error, 'CMS_VALIDATION') || !error.fields) throw error;
        cms.settings.refresh();
        const stored = await cms.settings.all();
        const document: SettingsDocument = {};
        for (const group of cms.settings.catalog({ principal })) for (const [name, declaration] of Object.entries(group.fields)) {
            const key = `${group.id}.${name}`;
            if (Object.hasOwn(error.fields, key)) continue;
            const value = stored[key];
            if (value === null && !declaration.nullable && declaration.default === undefined) continue;
            if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) (document[group.id] ??= {})[name] = value;
        }
        return { document, errors: { ...error.fields } };
    }
}

export type ChoiceCache = Map<string, Promise<SettingRow['choices']>>;

export async function settingRows(cms: CmsHost, group: SettingsGroup, principal: Principal, cache: ChoiceCache = new Map()): Promise<{ rows: SettingRow[]; values: SettingValues }> {
    const stored = await cms.settings.all();
    const rows: SettingRow[] = [];
    const values: SettingValues = {};
    for (const [name, declaration] of Object.entries(group.fields)) {
        rows.push({ name, namespace: group.id, label: declaration.label ?? name, description: declaration.description ?? '', kind: declaration.kind, min: declaration.min ?? null, max: declaration.max ?? null,
            required: declaration.required === true, nullable: declaration.nullable === true, section: declaration.section ?? '', choices: await choicesOf(cms, declaration, principal, cache),
            ...(declaration.control ? { control: declaration.control } : declaration.source === 'media' ? { control: 'file' as const } : {}),
            ...(declaration.fileKinds ? { fileKinds: [...declaration.fileKinds] } : declaration.source === 'media' ? { fileKinds: ['image'] } : {}) });
        const value = stored[`${group.id}.${name}`];
        values[name] = value === null && declaration.nullable ? null : typeof value === 'boolean' ? value : value === null || value === undefined ? '' : String(value);
    }
    return { rows, values };
}

async function choicesOf(cms: CmsHost, declaration: SettingDeclaration, principal: Principal, cache: ChoiceCache): Promise<SettingRow['choices']> {
    if (declaration.control && declaration.kind !== 'enum' && declaration.control !== 'checklist' || declaration.source === 'media') return [];
    if (declaration.kind === 'enum') return (declaration.values ?? []).map(value => ({ value, label: declaration.choices?.[value] ?? value }));
    if (!declaration.source) return [];
    let found = cache.get(declaration.source);
    if (!found) { found = sourceChoices(cms, declaration, principal); cache.set(declaration.source, found); }
    // Do not offer the administrator role as a single choice.
    return declaration.source === 'roles' && declaration.control !== 'checklist' ? (await found).filter(choice => choice.value !== 'admin') : found;
}

async function sourceChoices(cms: CmsHost, declaration: SettingDeclaration, principal: Principal): Promise<SettingRow['choices']> {
    switch (declaration.source) {
        case 'roles': return (await cms.users.roles()).map(role => ({ value: role.id, label: role.name }));
        case 'categories': return (await cms.taxonomies.tree('categories')).map(term => ({ value: term.id, label: `${'— '.repeat(term.depth)}${term.name}` }));
        case 'pages': return (await cms.resource('cms/pages').list({ where: { status: 'published' }, order: { field: 'title', direction: 'asc' }, limit: 100 }, { principal }))
            .records.map(record => ({ value: record.id, label: recordTitle(record, 'title') }));
        case 'timezones': {
            const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
            return ['UTC', ...zones.filter(zone => zone !== 'UTC')].map(zone => ({ value: zone, label: zone.replaceAll('_', ' ') }));
        }
        default: return [];
    }
}

export async function findSettingsMedia(cms: CmsHost, principal: Principal, search: string, kind: string) {
    if (![PERMISSIONS.upload, PERMISSIONS.manageMedia, PERMISSIONS.manageUsers].some(permission => hasPermission(principal, permission))) throw new CmsError('CMS_FORBIDDEN', __('Not allowed to see the media library.'));
    if (!cms.files) throw new CmsError('CMS_UNAVAILABLE', __('File storage is not configured.'));
    return findMedia(cms, typeof search === 'string' ? search : '', ['image', 'video', 'audio', 'archive', 'document'].includes(kind) ? kind : '');
}

export function settingInput(group: SettingsGroup, values: SettingValues): { input: Record<string, unknown>; errors: Record<string, string> } {
    const input: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    if (!values || typeof values !== 'object' || Array.isArray(values)) return { input, errors: { _form: __('Settings values must be an object.') } };
    for (const name of Object.keys(values)) if (!Object.hasOwn(group.fields, name)) errors[name] = __('is not a setting of this group.');
    for (const [name, declaration] of Object.entries(group.fields)) {
        if (!Object.hasOwn(values, name)) continue;
        const value = values[name];
        if (value !== null && typeof value !== 'string' && typeof value !== 'boolean') { errors[name] = __('has an invalid control value.'); continue; }
        if (value === null) input[name] = null;
        else if (declaration.kind === 'boolean') input[name] = value === true;
        else if (declaration.kind === 'integer' || declaration.kind === 'number') {
            const number = Number(value);
            if (value === '' || !Number.isFinite(number)) errors[name] = __('must be a number.');
            else input[name] = number;
        } else input[name] = typeof value === 'string' ? (declaration.kind === 'text' ? value : value.trim()) : '';
    }
    return { input, errors };
}

export function settingControlId(namespace: string, name: string): string { return `setting-${encodeURIComponent(namespace)}-${encodeURIComponent(name)}`; }

/** A native color input accepts only six-digit hex. */
export function settingPickerColor(value: string): string {
    if (/^#[0-9a-f]{3,4}$/i.test(value)) return `#${[...value.slice(1, 4)].map(digit => digit + digit).join('')}`;
    return /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value) ? value.slice(0, 7) : '#000000';
}

const ICON_STYLE_PREVIEW = ['star', 'heart', 'bell', 'settings', 'chat-round-line', 'cart-large-2', 'user', 'calendar'];

function iconStyleControl(row: SettingRow, value: SettingValue | undefined, attributes: FieldControlAttributes, set: (value: SettingValue) => void): TemplateResult {
    const style = isIconStyle(value) ? value : 'line';
    return html`<div class="flex flex-wrap items-center gap-3">
        ${component(NativeSelect, { ...attributes, inline: true, class: 'min-w-40', disabled: value === null, '@change': (event: Event) => set((event.target as HTMLSelectElement).value) }, html`
            ${row.choices.map(choice => html`<option value=${choice.value} ?selected=${choice.value === value}>${__(choice.label)}</option>`)}`)}
        <div class="flex flex-wrap items-center gap-3 text-foreground" role="img" aria-label=${`${__('Preview')}: ${row.choices.find(choice => choice.value === style)?.label ?? style}`} data-icon-style=${style}>
            ${ICON_STYLE_PREVIEW.map(name => html`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" class="size-6" focusable="false" aria-hidden="true"><use href=${iconHref(name, style) ?? ''}></use></svg>`)}
        </div>
    </div>`;
}

function paletteControl(row: SettingRow, value: SettingValue | undefined, attributes: FieldControlAttributes, set: (value: SettingValue) => void): TemplateResult {
    const kind = row.name === 'accent' ? 'accent' : 'base';
    const strip = (colors: readonly string[], mode: string) => html`<span aria-hidden="true" class=${`${mode} h-6 overflow-hidden rounded-sm border border-border`}>${colors.map(color => html`<span class="h-full flex-1" style=${`background:${color}`}></span>`)}</span>`;
    return html`<div id=${attributes.id} role="radiogroup" aria-label=${row.label} aria-describedby=${attributes['aria-describedby'] ?? null} class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        ${row.choices.map(choice => {
            const palette = UI_PALETTES.find(entry => entry.id === choice.value && entry.kind === kind);
            const checked = choice.value === value;
            return html`<label data-palette-choice=${choice.value} class=${`flex cursor-pointer flex-col gap-2 rounded-md border p-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${checked ? 'border-primary bg-primary/5 font-medium text-foreground' : 'border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground'}`}>
                ${palette ? html`${strip(palette.light, 'flex dark:hidden')}${strip(palette.dark, 'hidden dark:flex')}` : null}
                <span class="flex items-center gap-2"><input type="radio" class="sr-only" name=${`${row.namespace}-${row.name}`} value=${choice.value} .checked=${checked} ?disabled=${value === null}
                    @change=${(event: Event) => { if ((event.target as HTMLInputElement).checked) set(choice.value); }}>${__(choice.label)}</span>
            </label>`;
        })}
    </div>`;
}

function checklistControl(row: SettingRow, value: SettingValue | undefined, attributes: FieldControlAttributes, set: (value: SettingValue) => void): TemplateResult {
    const checked = new Set(String(value ?? '').split(',').map(entry => entry.trim()).filter(Boolean));
    const toggle = (choice: string, on: boolean) => {
        if (on) checked.add(choice); else checked.delete(choice);
        // Keep checked values that are no longer choices, such as a deleted role.
        set([...row.choices.map(entry => entry.value).filter(entry => checked.has(entry)), ...[...checked].filter(entry => !row.choices.some(choice => choice.value === entry))].join(','));
    };
    return html`<div id=${attributes.id} role="group" aria-label=${row.label} aria-describedby=${attributes['aria-describedby'] ?? null} data-checklist class="flex flex-wrap gap-x-4 gap-y-2">
        ${row.choices.map(choice => component(Checkbox, { id: `${attributes.id}-${choice.value}`, label: choice.label, checked: checked.has(choice.value), disabled: value === null,
            '@change': (event: Event) => toggle(choice.value, (event.target as HTMLInputElement).checked) }))}
    </div>`;
}

export function settingControl(row: SettingRow, value: SettingValue | undefined, error: string | undefined, set: (value: SettingValue) => void, media?: SettingsMedia): TemplateResult {
    const id = settingControlId(row.namespace, row.name);
    const select = row.choices.length || row.kind === 'enum';
    const control = component(Field, { label: row.label, for: id, ...(row.description ? { hint: row.description } : {}), ...(error ? { error: `${row.label} ${error}` } : {}),
        control: attributes => row.control === 'color'
            ? html`<div class="flex items-center gap-2">
                ${component(ColorPicker, { id: `${id}-picker`, label: `${__('Choose color')}: ${row.label}`, value: settingPickerColor(String(value ?? '')), disabled: value === null, onChange: set })}
                ${component(Input, { ...attributes, type: 'text', disabled: value === null, placeholder: '#000000', '.value': String(value ?? ''), '@input': (event: Event) => set((event.target as HTMLInputElement).value) })}
            </div>`
            : row.control === 'icon-style'
            ? iconStyleControl(row, value, attributes, set)
            : row.control === 'palette'
            ? paletteControl(row, value, attributes, set)
            : row.control === 'checklist'
            ? checklistControl(row, value, attributes, set)
            : row.control === 'file'
            ? component(SettingsFile, { attributes, label: row.label, value: String(value ?? ''), disabled: value === null, kinds: row.fileKinds, media, onChange: set })
            : row.kind === 'boolean'
            ? component(Checkbox, { ...attributes, disabled: value === null, checked: value === true, '@change': (event: Event) => set((event.target as HTMLInputElement).checked) })
            : select
            ? component(NativeSelect, { ...attributes, disabled: value === null, '@change': (event: Event) => set((event.target as HTMLSelectElement).value) }, html`
                ${value === null ? html`<option value="" selected>${__('Null')}</option>` : null}
                ${row.kind === 'enum' ? null : html`<option value="" ?selected=${!value}>—</option>`}
                ${row.choices.map(choice => html`<option value=${choice.value} ?selected=${choice.value === value}>${choice.label}</option>`)}`)
            : row.kind === 'text' ? component(Textarea, { ...attributes, disabled: value === null, rows: 5, '.value': String(value ?? ''), '@input': (event: Event) => set((event.target as HTMLTextAreaElement).value) })
            : component(Input, { ...attributes, disabled: value === null, type: row.kind === 'integer' || row.kind === 'number' ? 'number' : 'text', ...(row.min !== null && row.kind !== 'string' && row.kind !== 'text' ? { min: row.min } : {}), ...(row.max !== null && row.kind !== 'string' && row.kind !== 'text' ? { max: row.max } : {}),
                ...(row.kind === 'integer' ? { step: 1 } : row.kind === 'number' ? { step: 'any' } : {}),
                '.value': String(value ?? ''), '@input': (event: Event) => set((event.target as HTMLInputElement).value) }) });
    return html`<div class="space-y-2">${control}${row.nullable ? component(Checkbox, { id: `${id}-null`, label: `${__('Set to null')}: ${row.label}`, checked: value === null,
        '@change': (event: Event) => set((event.target as HTMLInputElement).checked ? null : row.kind === 'boolean' ? false : row.kind === 'integer' || row.kind === 'number' ? '0' : row.kind === 'enum' ? row.choices[0]?.value ?? '' : '') }) : null}</div>`;
}

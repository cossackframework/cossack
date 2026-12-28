import { Cossack, Page, State, Server, Client, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { AlertDialog, Badge, Button, Card, CardBody, CardHeader, Checkbox, Field, Input, NativeSelect, Tabs, Textarea } from '@cossackframework/ui';
import { html, component, type TemplateResult } from '@cossackframework/renderer';
import { hasPermission, isCmsError, PERMISSIONS, type Block, type RichTextDoc, type ThemePresets } from '@cossackframework/cms';
import {
    bindingPaths, findBlock, flattenBlocks, flattenGroupFields, RESERVED_FIELDS, SCHEMA_PROPERTIES, SCHEMA_TYPE_LABELS, SCHEMA_TYPES, SEO_TEMPLATE_VARIABLES,
    updateBlock, type SchemaType,
} from '@cossackframework/cms/internal';
import { collectionDraft, collectionInput, definitionOf, type CollectionDraft } from '#app/cms/builder';
import { blockPanel } from '#app/cms/block-panel';
import { BlockTree } from '#app/cms/block-tree';
import { blockFilePreviews, blockOptions, findMedia, optionsOf, sourceChoices } from '#app/cms/content';
import { EditorLayoutEditor, type EditorLayoutDraft } from '#app/cms/editor-layout-editor';
import { type EditorLayout } from '@cossackframework/cms';
import { CORE_FIELDS, editorBoxes, editorLayoutTypes, resolveEditorLayout, type EditorBox, type EditorLayoutAddition } from '@cossackframework/cms/internal';
import { blocksInput, controlValue, editorBlocks, editorInput, type BlockOption, type EditorBlock, type EditorField, type SourceChoices } from '#app/cms/editor';
import { bindingChoices, blockFields, moveItem, type BindingChoice, type MediaHooks, type MediaPreview } from '#app/cms/field-controls';
import { requireAny } from '#app/cms/guards';
import { iconSelect } from '#app/cms/term-icons';
import { chooserKind, closedChooser, mediaChooser, uploadMedia, withFile, type MediaChooserState } from '#app/cms/media-chooser';
import { RichTextField, richTextEditors } from '#app/cms/rich-text-field';
import { activePresets } from '#app/cms/site';
import { styleValues, withStyle, type BlockTab, type StyleValues } from '#app/cms/style-controls';
import { iconButton, linkButton, notice, pageHeader, rememberTab, tabFromQuery } from '#app/cms/ui';

interface BlockDialog { id: string; values: Record<string, unknown>; style: StyleValues; tab: BlockTab; errors: Record<string, string> }

interface GroupRow { id: string; title: string; placement: 'main' | 'sidebar'; fields: { name: string; label: string; kind: string }[]; plugin: string }

const TABS = ['general', 'seo', 'editor'] as const;


const BINDABLE: Record<string, EditorField['kind']> = { text: 'string', textarea: 'text', markdown: 'text', number: 'number', integer: 'integer', boolean: 'boolean', choice: 'enum', date: 'datetime' };

@Page({ transport: 'http', middlewares: [requireAny(PERMISSIONS.manageCollections)] })
export default class CollectionBuilder extends Cossack {
    @State() draft: CollectionDraft | null = null;
    @State() builtinFields: string[] = [];
    @State() builtinFeatures: string[] = [];
    @State() builtinTaxonomies: string[] = [];
    @State() groups: GroupRow[] = [];
    @State() available: { id: string; title: string }[] = [];
    @State() attaching = '';
    @State() taxonomies: { name: string; label: string }[] = [];
    @State() blocks: { name: string; label: string }[] = [];
    @State() targets: { name: string; label: string }[] = [];
    @State() fieldNames: { name: string; label: string }[] = [];
    @State() message = '';
    @State() error = '';
    @State() confirmDelete = false;
    @State() template: EditorBlock[] = [];
    @State() options: BlockOption[] = [];
    @State() previews: Record<string, MediaPreview> = {};
    @State() presets: Required<ThemePresets> = { colors: [], gradients: [], fontSizes: [], spacing: [] };
    @State() sources: SourceChoices = { forms: [], collections: [], terms: [], locations: [], authors: [], roles: [] };
    @State() dialog: BlockDialog | null = null;
    @State() chooser: MediaChooserState = closedChooser();
    @State() tab: (typeof TABS)[number] = 'general';
    @State() layout: EditorLayoutDraft = { tabs: [], sidebar: [] };
    @State() boxes: EditorBox[] = [];
    @State() layoutOptions: BlockOption[] = [];
    @State() missing: string[] = [];
    @State() added: Record<string, string> = {};
    @State() additions: EditorLayoutAddition[] = [];
    @State() layoutStored = false;

    head(): HeadValue {
        return { title: this.draft ? `${this.draft.label} — ${__('Collection')}` : __('Collection') };
    }

    async init() {
        await this.load(this.c.req.param('name') ?? '');
        if (this.c.req.query('created') === '1') this.message = __('Collection created. Add its fields, then save.');
        this.tab = tabFromQuery(this.c.req.query('tab'), TABS);
    }

    @Server({ input: input.args(input.string({ maxLength: 200 })) })
    async load(name: string) {
        const cms = this.c.get('cms');
        let definition;
        try { definition = cms.collections.get(name); }
        catch { this.error = __('This collection does not exist.'); this.c.status(404); return; }
        if (definition.managed) { this.error = __('This collection is managed by its module and has its own screens.'); this.c.status(404); return; }
        const builtin = cms.collections.builtin(name);
        this.draft = collectionDraft(definition);
        this.builtinTaxonomies = [...(builtin?.taxonomies ?? [])];
        this.builtinFields = Object.keys(builtin?.fields ?? {});
        this.builtinFeatures = Object.entries(builtin?.features ?? {}).filter(([, on]) => on).map(([feature]) => feature);
        const attached = cms.fieldGroups.for({ kind: 'collection', name });
        this.groups = attached.map(group => ({ id: group.id, title: group.title, placement: group.placement ?? 'main', fields: this.groupFields(group.blocks), plugin: group.plugin ?? '' }));
        this.available = (await cms.fieldGroups.all()).filter(group => !attached.some(entry => entry.id === group.id)).map(group => ({ id: group.id, title: group.title }));
        this.attaching = '';
        this.taxonomies = cms.taxonomies.declarations.map(taxonomy => ({ name: taxonomy.name, label: taxonomy.label }));
        this.blocks = (await cms.blocks.available()).map(block => ({ name: block.name, label: block.label }));
        this.targets = cms.collections.all().map(collection => ({ name: collection.name, label: collection.label }));
        const resource = cms.schema.resource(`cms/${name}`);
        this.fieldNames = Object.entries(resource.fields).filter(([field, declaration]) => !['slug', 'status', 'parent', 'menuOrder', 'seo', 'locale', 'translationGroup', 'commentsOpen', 'template', 'password', 'content'].includes(field) && !['blocks', 'richtext', 'json', 'vector', 'bigint'].includes(declaration.kind))
            .map(([field, declaration]) => ({ name: field, label: declaration.label ?? field }));
        const options = await blockOptions(cms);
        this.options = options.filter(option => option.name !== 'core/pattern' && !option.input && !option.field);
        this.template = editorBlocks((definition.template ?? []) as EditorBlock[], options);
        this.previews = await blockFilePreviews(cms, this.template);
        this.presets = await activePresets(cms);
        this.sources = await sourceChoices(cms);
        this.boxes = editorBoxes({ collection: definition, fields: resource.fields, groups: attached, taxonomies: this.taxonomies.filter(taxonomy => (definition.taxonomies ?? []).includes(taxonomy.name)), special: CORE_FIELDS });
        this.additions = cms.plugins.editorLayouts(name);
        const resolved = resolveEditorLayout(definition.editor, this.boxes, this.additions, { keep: true });
        this.missing = resolved.missing;
        this.added = resolved.added;
        this.layoutOptions = optionsOf(editorLayoutTypes(this.boxes, resolved.missing));
        this.layout = { tabs: editorBlocks(resolved.tabs as EditorBlock[], this.layoutOptions), sidebar: editorBlocks(resolved.sidebar as EditorBlock[], this.layoutOptions) };
        this.layoutStored = definition.editor !== undefined;
    }

    @Client()
    showTab(tab: (typeof TABS)[number]) {
        this.tab = tab;
        rememberTab(tab, TABS);
    }

    @Client()
    changeLayout(layout: EditorLayoutDraft) {
        this.layout = layout;
        this.layoutStored = true;
    }

    @Client()
    setDraft<K extends keyof CollectionDraft>(key: K, value: CollectionDraft[K]) {
        if (this.draft) this.draft = { ...this.draft, [key]: value };
    }

    @Client()
    toggleTaxonomy(name: string, checked: boolean) {
        if (!this.draft) return;
        this.setDraft('taxonomies', checked ? [...new Set([...this.draft.taxonomies, name])] : this.draft.taxonomies.filter(entry => entry !== name));
    }

    private groupFields(blocks: readonly Block[]): GroupRow['fields'] {
        return flattenGroupFields(blocks).flatMap(block => {
            const name = String(block.data.name ?? '');
            return name ? [{ name, label: String(block.data.label ?? name), kind: BINDABLE[block.type.replace(/^field\//, '')] ?? '' }] : [];
        });
    }

    @Client()
    moveGroup(index: number, delta: number) {
        this.groups = moveItem(this.groups, index, delta);
    }

    @Client()
    detachGroup(id: string) {
        const group = this.groups.find(entry => entry.id === id);
        this.groups = this.groups.filter(entry => entry.id !== id);
        if (group) this.available = [...this.available, { id: group.id, title: group.title }];
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 })) })
    async attachGroup(id: string) {
        if (!hasPermission(this.c.get('principal'), PERMISSIONS.manageCollections) || this.groups.some(entry => entry.id === id)) return;
        const group = await this.c.get('cms').fieldGroups.get(id);
        if (!group) return;
        this.groups = [...this.groups, { id: group.id, title: group.title, placement: group.placement ?? 'main', fields: this.groupFields(group.blocks), plugin: group.plugin ?? '' }];
        this.available = this.available.filter(entry => entry.id !== id);
        this.attaching = '';
    }

    @Client()
    async submit() {
        if (!this.draft) return;
        await this.save(this.draft, this.groups.map(group => group.id), this.template, this.layoutStored ? this.layout : null);
    }

    @Server({ input: input.args(collectionInput, input.array(input.string({ minLength: 1, maxLength: 200 })), input.array(input.record<EditorBlock>()).optional(), input.object({ tabs: input.array(input.record<EditorBlock>()), sidebar: input.array(input.record<EditorBlock>()) }).nullable().optional()) })
    async save(input: CollectionDraft, groups: string[], template: EditorBlock[] = [], layout: EditorLayoutDraft | null = null) {
        this.error = '';
        this.message = '';
        const name = this.c.req.param('name') ?? '';
        if (!this.c.get('cms').collections.all().some(collection => collection.name === name)) { this.error = __('Collection not found.'); return; }
        const draft: CollectionDraft = { ...input, name };
        const options = await blockOptions(this.c.get('cms'));
        const types = new Map(options.map(option => [option.name, option]));
        const converted = blocksInput(template, types);
        if ('error' in converted) { this.error = `${__('Content template')}: ${converted.error}`; return; }
        const layoutTypes = new Map(optionsOf(editorLayoutTypes()).map(option => [option.name, option]));
        const tabs = layout ? blocksInput(layout.tabs, layoutTypes) : { value: [] };
        const sidebar = layout ? blocksInput(layout.sidebar, layoutTypes) : { value: [] };
        if ('error' in tabs) { this.error = `${__('Editor layout')}: ${tabs.error}`; return; }
        if ('error' in sidebar) { this.error = `${__('Editor layout')}: ${sidebar.error}`; return; }
        const editor: EditorLayout | undefined = layout ? { tabs: tabs.value as Block[], sidebar: sidebar.value as Block[] } : undefined;
        try {
            const saved = await this.c.get('cms').collections.save(definitionOf(draft, converted.value as Block[], editor), this.c.get('principal'), { groups: groups.map((id, order) => ({ id, order })) });
            await this.load(saved.name);
            this.message = __('Collection saved.');
        } catch (error) {
            this.error = isCmsError(error) ? error.message : __('The collection could not be saved.');
        }
    }

    @Server()
    async remove() {
        try {
            await this.c.get('cms').collections.delete(this.c.req.param('name') ?? '', this.c.get('principal'));
            return this.redirect('/dashboard/collections');
        } catch (error) {
            this.error = isCmsError(error) ? error.message : __('The collection could not be deleted.');
        }
    }

    @Client()
    private changeTemplate(blocks: EditorBlock[]) {
        this.template = blocks;
    }

    @Client()
    editTemplateBlock(id: string) {
        const block = findBlock(this.template, id);
        const option = this.options.find(entry => entry.name === block?.type);
        if (!block || !option) return;
        this.dialog = { id, errors: {}, tab: 'general', style: styleValues(block), values: Object.fromEntries(option.fields.filter(field => field.kind !== 'richtext').map(field => [field.name, block.data[field.name] ?? controlValue(field, field.defaultValue)])) };
    }

    @Client()
    setDialogValue(name: string, value: unknown) {
        if (this.dialog) this.applyDialog({ ...this.dialog, values: { ...this.dialog.values, [name]: value }, errors: { ...this.dialog.errors, [name]: '' } });
    }

    @Client()
    setDialogStyle(style: StyleValues) {
        if (this.dialog) this.applyDialog({ ...this.dialog, style });
    }

    @Client()
    applyDialog(dialog: BlockDialog) {
        const block = findBlock(this.template, dialog.id);
        const option = this.options.find(entry => entry.name === block?.type);
        if (!block || !option) return;
        const fields = option.fields.filter(field => field.kind !== 'richtext');
        const { input, errors } = editorInput(fields, dialog.values);
        this.dialog = { ...dialog, errors: { ...dialog.errors, ...errors } };
        this.template = updateBlock(this.template, dialog.id, entry => withStyle({ ...entry, data: { ...Object.fromEntries(Object.entries(entry.data).filter(([name]) => option.fields.find(field => field.name === name)?.kind === 'richtext')), ...input } }, dialog.style));
    }

    private bindings(): BindingChoice[] {
        const own = this.groups.flatMap(group => group.fields).flatMap(field => field.kind ? [{ name: field.name, label: field.label, kind: field.kind as EditorField['kind'], media: false }] : []);
        return bindingChoices([{ name: 'title', label: __('Title'), kind: 'string', media: false }, ...(this.draft?.excerpt ? [{ name: 'excerpt', label: __('Excerpt'), kind: 'text' as const, media: false }] : []), ...own]);
    }

    private unresolvedBindings(): string[] {
        const known = new Set([...RESERVED_FIELDS, ...(this.draft?.taxonomies ?? []), ...this.builtinFields, ...this.groups.flatMap(group => group.fields.map(field => field.name))]);
        const paths = flattenBlocks(this.template as unknown as Block[]).flatMap(block => Object.values(block.data).flatMap(value => bindingPaths(value)));
        return [...new Set(paths.filter(path => !known.has(path.split('.')[0]!)))];
    }

    @Server({ input: input.args(input.string({ maxLength: 2000 })) })
    async searchMedia(search: string) {
        if (!hasPermission(this.c.get('principal'), PERMISSIONS.manageCollections)) return;
        this.chooser = { ...this.chooser, search, items: await findMedia(this.c.get('cms'), search, this.chooser.kind) };
    }

    @Client()
    async openChooser(field: string, multiple: boolean, kind = 'image') {
        this.chooser = { ...this.chooser, open: true, error: '', field, multiple, kind };
        await this.searchMedia(this.chooser.search);
    }

    @Client()
    async filterMedia(kind: string) {
        this.chooser = { ...this.chooser, kind };
        await this.searchMedia(this.chooser.search);
    }

    @Client()
    chooseFile(file: MediaPreview) {
        this.previews = { ...this.previews, [file.id]: file };
        if (this.chooser.field.startsWith('editor:')) {
            richTextEditors.get(this.chooser.field.slice('editor:'.length))?.insertImage({ src: file.url, alt: file.alt || file.title, mediaId: file.id });
            this.chooser = { ...this.chooser, open: false };
            return;
        }
        this.setDialogValue(this.chooser.field, withFile(this.dialog?.values[this.chooser.field], file.id, this.chooser.multiple));
        if (!this.chooser.multiple) this.chooser = { ...this.chooser, open: false };
    }

    @Client()
    async uploadFile(event: Event) {
        const { files, error } = await uploadMedia(event.currentTarget as HTMLInputElement);
        this.chooser = { ...this.chooser, error };
        for (const file of files) this.chooseFile(file);
        await this.searchMedia('');
    }

    private templateControl(field: EditorField, value: unknown, change: (value: unknown) => void, id: string): TemplateResult | null {
        if (field.kind !== 'richtext') return null;
        return component(RichTextField, {
            id, label: field.label, value: (value as RichTextDoc | null) ?? null, blocks: [], placeholder: __('Starting text, or leave it empty…'), onChange: (doc: RichTextDoc) => change(doc),
            onMedia: () => this.openChooser(`editor:${id}`, false), onInsertBlock: () => undefined, onEditBlock: () => undefined,
        });
    }

    private templateCard(draft: CollectionDraft): TemplateResult {
        const dialog = this.dialog;
        const block = dialog ? findBlock(this.template, dialog.id) : undefined;
        const option = this.options.find(entry => entry.name === block?.type) ?? null;
        const media = (field: string): MediaHooks => ({ previews: this.previews, choose: multiple => this.openChooser(field, multiple, chooserKind(option?.fields.find(entry => entry.name === field))) });
        const fields = option ? { ...option, fields: option.fields.filter(field => field.kind !== 'richtext') } : null;
        const unresolved = this.unresolvedBindings();
        return html`${component(Card, {}, html`
            ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Content template')}</h2>
                <p class="text-sm text-muted-foreground">${__('The blocks every new entry starts with, in this order: a structure such as a heading, an image and a rich text, with data blocks for what the entry stores. Editors fill them in.')}</p>`)}
            ${component(CardBody, { class: 'space-y-4' }, html`
                ${unresolved.length ? notice(`${__('These bindings name no field of the collection and show nothing on the site')}: ${unresolved.map(path => `{{ $.${path} }}`).join(', ')}.`, 'error') : null}
                ${component(BlockTree, {
                    id: 'template', blocks: this.template, options: this.options, allowed: [], previews: this.previews,
                    onChange: (blocks: EditorBlock[]) => this.changeTemplate(blocks), onEdit: (id: string) => this.editTemplateBlock(id),
                    control: (field: EditorField, value: unknown, change: (value: unknown) => void, _block: EditorBlock, id: string) => this.templateControl(field, value, change, id),
                })}
                ${this.template.length ? component(Field, { label: __('Editors may'), for: 'collection-template-lock', control: attributes => component(NativeSelect, { ...attributes, '@change': (event: Event) => this.setDraft('templateLock', (event.target as HTMLSelectElement).value as CollectionDraft['templateLock']) }, html`
                    <option value="" ?selected=${!draft.templateLock}>${__('Change the blocks freely')}</option>
                    <option value="insert" ?selected=${draft.templateLock === 'insert'}>${__('Reorder the blocks, but not add or remove any')}</option>
                    <option value="all" ?selected=${draft.templateLock === 'all'}>${__('Only fill the blocks in')}</option>`) }) : null}`)}
        `)}
        ${blockPanel({
            id: 'template-block', open: Boolean(dialog && option), option, tab: dialog?.tab ?? 'general', style: dialog?.style ?? styleValues({}), presets: this.presets,
            onTab: tab => { if (this.dialog) this.dialog = { ...this.dialog, tab }; }, onStyle: style => this.setDialogStyle(style),
            onClose: () => { this.dialog = null; },
            general: dialog && fields ? (fields.fields.length ? blockFields(fields, dialog.values, (name, value) => this.setDialogValue(name, value), `template-${dialog.id}`, media, dialog.errors, this.bindings(), this.sources)
                : html`<p class="text-sm text-muted-foreground">${__('This block has no settings.')}</p>`) : html``,
        })}
        ${mediaChooser(this.chooser, { search: text => this.searchMedia(text), filter: kind => this.filterMedia(kind), choose: file => this.chooseFile(file), upload: event => this.uploadFile(event), close: () => { this.chooser = { ...this.chooser, open: false }; } })}`;
    }

    private check(label: string, checked: boolean, change: (checked: boolean) => void, options: { disabled?: boolean; hint?: string } = {}): TemplateResult {
        return html`<div class="[&_.cs-checkbox]:items-start [&_.cs-checkbox>input]:mt-0.5">${component(Checkbox, { checked, disabled: options.disabled === true, '@change': (event: Event) => change((event.target as HTMLInputElement).checked) },
            html`<span>${label}${options.hint ? html`<span class="block text-xs text-muted-foreground">${options.hint}</span>` : null}</span>`)}</div>`;
    }

    private groupsCard(draft: CollectionDraft): TemplateResult {
        const row = (group: GroupRow, index: number) => html`<li class="flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2" data-group=${group.id}>
            <div class="min-w-0 flex-1">
                <a href=${`/dashboard/field-groups/${group.id}`} class="font-medium text-foreground hover:text-primary no-underline">${group.title}</a>
                <p class="text-xs text-muted-foreground">${group.fields.length === 1 ? __('1 field') : `${group.fields.length} ${__('fields')}`} · ${group.placement === 'sidebar' ? __('Sidebar') : __('Main column')}</p>
            </div>
            ${group.plugin ? component(Badge, { variant: 'outline' }, `${__('Plugin')} ${group.plugin}`) : html`
            ${iconButton(`group-${group.id}-up`, 'arrow-up', `${__('Move up')} ${group.title}`, () => this.moveGroup(index, -1), { disabled: index === 0 })}
            ${iconButton(`group-${group.id}-down`, 'arrow-down', `${__('Move down')} ${group.title}`, () => this.moveGroup(index, 1), { disabled: index === this.groups.length - 1 })}
            ${iconButton(`group-${group.id}-remove`, 'close-circle', `${__('Remove')} ${group.title}`, () => this.detachGroup(group.id), { danger: true })}`}
        </li>`;
        return component(Card, {}, html`
            ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Field groups')}</h2>
                <p class="text-sm text-muted-foreground">${__('The boxes of fields entries of this collection have, in this order. A group can show on several collections; edit its fields on its own page.')}
                ${this.builtinFields.length ? ` ${__('Built-in fields')}: ${this.builtinFields.join(', ')}.` : ''}</p>`)}
            ${component(CardBody, { class: 'space-y-4' }, html`
                ${this.groups.length ? html`<ol class="space-y-2">${this.groups.map(row)}</ol>` : html`<p class="text-sm text-muted-foreground">${__('No field groups attached. Entries have the features above only.')}</p>`}
                <div class="flex flex-wrap items-end gap-2">
                    ${this.available.length ? html`<div class="min-w-48 flex-1">${component(Field, { label: __('Attach a group'), for: 'collection-attach', control: attributes => component(NativeSelect, { ...attributes, '@change': (event: Event) => { this.attaching = (event.target as HTMLSelectElement).value; } }, html`
                        <option value="" ?selected=${!this.attaching}>${__('Choose a field group…')}</option>
                        ${this.available.map(group => html`<option value=${group.id} ?selected=${group.id === this.attaching}>${group.title}</option>`)}`) })}</div>
                    ${component(Button, { type: 'button', variant: 'outline', disabled: !this.attaching, '@click': () => this.attachGroup(this.attaching) }, __('Attach'))}` : null}
                    ${linkButton(__('New field group'), `/dashboard/field-groups/new?collection=${draft.name}`, 'outline')}
                </div>`)}`);
    }

    @Client()
    mapProperty(property: string, name: string) {
        if (!this.draft) return;
        const map = { ...this.draft.schemaMap };
        if (name) map[property] = name; else delete map[property];
        this.setDraft('schemaMap', map);
    }

    private searchCard(draft: CollectionDraft): TemplateResult {
        const properties = SCHEMA_PROPERTIES[draft.schemaType];
        const variables = Object.entries(SEO_TEMPLATE_VARIABLES).map(([name]) => `%${name}%`).join(', ');
        const text = (key: 'seoTitle' | 'seoDescription' | 'archiveTitle', label: string, placeholder: string) => component(Field, { label, for: `collection-${key}`, hint: `${__('Empty uses Settings → SEO.')} ${__('Variables')}: ${variables}`,
            control: attributes => component(Input, { ...attributes, placeholder, '.value': draft[key], '@input': (event: Event) => this.setDraft(key, (event.target as HTMLInputElement).value) }) });
        return component(Card, {}, html`
            ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Search engines')}</h2>
                <p class="text-sm text-muted-foreground">${__('How entries appear to search and answer engines: their structured data, robots directives and title templates.')}</p>`)}
            ${component(CardBody, { class: 'space-y-5' }, html`
                ${component(Field, { label: __('Structured data type'), for: 'collection-schema', hint: __('The schema.org type of each entry\'s JSON-LD. Articles name their author and publisher; other types take properties from the fields below.'),
                    control: attributes => component(NativeSelect, { ...attributes, '@change': (event: Event) => this.setDraft('schemaType', (event.target as HTMLSelectElement).value as SchemaType) }, html`
                        ${SCHEMA_TYPES.map(type => html`<option value=${type} ?selected=${type === draft.schemaType}>${__(SCHEMA_TYPE_LABELS[type])}</option>`)}`) })}
                ${properties.length ? html`<div class="grid gap-x-6 gap-y-3 md:grid-cols-2">
                    ${properties.map(property => component(Field, { label: __(property.label), for: `collection-schema-${property.name}`, hint: __(property.hint), control: attributes => component(NativeSelect, { ...attributes, '@change': (event: Event) => this.mapProperty(property.name, (event.target as HTMLSelectElement).value) }, html`
                        <option value="" ?selected=${!draft.schemaMap[property.name]}>—</option>
                        ${this.fieldNames.map(field => html`<option value=${field.name} ?selected=${draft.schemaMap[property.name] === field.name}>${field.label} (${field.name})</option>`)}`) }))}
                </div>` : null}
                <div class="grid gap-x-8 gap-y-3 md:grid-cols-2 border-t border-border pt-4">
                    ${this.check(__('Hide entries from search engines'), draft.noindex, checked => this.setDraft('noindex', checked), { hint: __('noindex on every entry; they leave the sitemap too.') })}
                    ${this.check(__('Do not follow links on entries'), draft.nofollow, checked => this.setDraft('nofollow', checked), { hint: __('nofollow: engines do not pass on the entries\' links.') })}
                    ${draft.path.trim() ? this.check(__('Hide the archive from search engines'), draft.archiveNoindex, checked => this.setDraft('archiveNoindex', checked), { hint: __('noindex on the archive and its pages; entries stay indexed.') }) : null}
                </div>
                <div class="grid gap-4 border-t border-border pt-4">
                    ${text('seoTitle', __('Entry title template'), '%title% %sep% %site%')}
                    ${text('seoDescription', __('Entry description template'), '%excerpt%')}
                    ${draft.path.trim() ? text('archiveTitle', __('Archive title template'), '%title% %sep% %site%') : null}
                </div>`)}`);
    }

    private seoTab(draft: CollectionDraft): TemplateResult {
        return html`<div class="max-w-4xl">${draft.public ? this.searchCard(draft)
            : notice(__('Entries of this collection are not on the site, so search engines do not see them. Turn on Show entries on the site in General to set their structured data, robots directives and title templates.'), 'info')}</div>`;
    }

    private editorTab(): TemplateResult {
        return html`<div class="space-y-4">
            <p class="text-sm text-muted-foreground">${__('How the entry editor is arranged: the tabs of its main column and the meta boxes of its sidebar. Save the collection to keep the layout.')}</p>
            ${component(EditorLayoutEditor, { id: 'layout', layout: this.layout, options: this.layoutOptions, boxes: this.boxes, missing: this.missing, added: this.added, additions: this.additions, error: this.error, onChange: (layout: EditorLayoutDraft) => this.changeLayout(layout) })}
        </div>`;
    }

    render() {
        const draft = this.draft;
        if (!draft) return notice(this.error || __('This collection does not exist.'), 'error');
        const locked = (feature: string) => draft.builtin && this.builtinFeatures.includes(feature);
        const control = (key: 'label' | 'singular' | 'description' | 'path', label: string, hint?: string) => component(Field, { label, for: `collection-${key}`, ...(hint ? { hint } : {}),
            control: attributes => component(Input, { ...attributes, '.value': draft[key], '@input': (event: Event) => this.setDraft(key, (event.target as HTMLInputElement).value) }) });
        return html`<div class="space-y-6">
            ${pageHeader(draft.label, {
                description: `${__('Collection')} cms/${draft.name}${draft.builtin ? ` · ${__('built in')}` : ''}`,
                actions: html`<a href=${`/dashboard/content/${draft.name}`} class="text-sm text-primary hover:underline">${__('View entries')}</a>
                    ${component(Button, { type: 'button', '@click': () => this.submit() }, __('Save collection'))}`,
            })}
            ${this.message ? notice(this.message, 'success') : null}
            ${this.error ? notice(this.error, 'error') : null}
            ${component(Tabs, {
                id: 'collection', label: __('Collection'), value: this.tab, variant: 'underline',
                onValueChange: (tab: string) => this.showTab(tab as (typeof TABS)[number]),
                items: [
                    { value: 'general', label: __('General'), content: html`<div class="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
                <div class="space-y-6">
                    ${component(Card, {}, html`
                        ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Features')}</h2>
                            <p class="text-sm text-muted-foreground">${__('The standard fields and behaviours every entry has, with fixed names themes and code rely on. Every entry has a title.')}</p>`)}
                        ${component(CardBody, {}, html`<div class="grid gap-x-8 gap-y-3 md:grid-cols-2">
                            ${this.check(__('Content'), draft.content, checked => this.setDraft('content', checked), { disabled: locked('content'), hint: __('Blocks: headings, images and rich text, which the content template starts.') })}
                            ${this.check(__('Excerpt'), draft.excerpt, checked => this.setDraft('excerpt', checked), { disabled: locked('excerpt'), hint: __('A short summary for lists, feeds and link previews.') })}
                            ${this.check(__('Featured image'), draft.featuredImage, checked => this.setDraft('featuredImage', checked), { disabled: locked('featuredImage'), hint: __('One image from the media library, in the sidebar.') })}
                            ${this.check(__('Password protection'), draft.password, checked => this.setDraft('password', checked), { disabled: locked('password'), hint: __('A password field in the sidebar: visitors type it to read the entry.') })}
                            ${this.check(__('Members only'), draft.members, checked => this.setDraft('members', checked), { disabled: locked('members'), hint: __('A switch in the sidebar: only signed-in users read the entry; visitors see its title and a sign-in link.') })}
                            ${this.check(__('Revisions'), draft.revisions, checked => this.setDraft('revisions', checked), { hint: __('Keep every version of an entry to compare and restore.') })}
                            ${this.check(__('Generate slugs from titles'), draft.slug, checked => this.setDraft('slug', checked), { disabled: draft.builtin })}
                            ${this.check(__('Drafts and publishing'), draft.publishable, checked => this.setDraft('publishable', checked), { disabled: draft.builtin, hint: __('Visitors see published entries only.') })}
                            ${this.check(__('Nested entries'), draft.hierarchical, checked => this.setDraft('hierarchical', checked), { disabled: draft.builtin, hint: __('Entries can have a parent, like pages.') })}
                            ${this.check(__('Comments'), draft.comments, checked => this.setDraft('comments', checked), { hint: __('Visitors can comment on published entries; Settings → Discussion moderates them.') })}
                        </div>
                        <div class="mt-5 border-t border-border pt-4">
                            <h3 class="mb-2 text-sm font-semibold text-foreground">${__('Taxonomies')}</h3>
                            <div class="grid gap-x-8 gap-y-2 md:grid-cols-2">
                                ${this.taxonomies.map(taxonomy => this.check(taxonomy.label, draft.taxonomies.includes(taxonomy.name), checked => this.toggleTaxonomy(taxonomy.name, checked), { disabled: this.builtinTaxonomies.includes(taxonomy.name) }))}
                            </div>
                            <a href="/dashboard/taxonomies" class="mt-2 inline-block text-sm text-primary hover:underline">${__('Manage taxonomies')}</a>
                        </div>`)}
                    `)}
                    ${this.groupsCard(draft)}
                    ${draft.content ? this.templateCard(draft) : null}
                </div>
                <aside aria-label=${__('Details')} class="space-y-6">
                    ${component(Card, {}, component(CardBody, { class: 'space-y-4' }, html`
                        <h2 class="text-base font-semibold text-foreground">${__('Settings')}</h2>
                        ${control('label', __('Plural name'))}
                        ${control('singular', __('Singular name'))}
                        ${control('description', __('Description'))}
                        ${iconSelect('collection-icon', draft.icon, value => this.setDraft('icon', value), undefined, { hint: __('Shown in the dashboard menu.'), allowEmpty: false })}
                        ${this.check(__('Show entries on the site'), draft.public, checked => this.setDraft('public', checked), { disabled: draft.builtin && draft.name === 'pages' })}
                        ${draft.public ? this.check(__('List entries in the XML sitemap'), draft.sitemap, checked => this.setDraft('sitemap', checked), { hint: __('Published entries not marked noindex, with their featured images.') }) : null}
                        ${draft.public && !(draft.builtin && draft.name === 'pages') ? control('path', __('URL path'), draft.path.trim()
                            ? `${__('Entries at')} /${draft.path.trim()}/${draft.slug ? 'slug' : 'id'}`
                            : `${__('Entries at the site root')}: /${draft.slug ? 'slug' : 'id'}. ${__('Slugs stay unique across pages and other root collections.')}`) : null}
                        ${draft.publishable ? null : component(Field, { label: __('Who can read entries'), for: 'collection-visibility', control: attributes => component(NativeSelect, { ...attributes, '@change': (event: Event) => this.setDraft('visibility', (event.target as HTMLSelectElement).value as 'public' | 'private') }, html`
                            <option value="private" ?selected=${draft.visibility === 'private'}>${__('Editors only')}</option>
                            <option value="public" ?selected=${draft.visibility === 'public'}>${__('Everyone')}</option>`) })}
                    `))}
                    ${draft.builtin ? null : component(Card, {}, component(CardBody, { class: 'space-y-3' }, html`
                        <h2 class="text-base font-semibold text-destructive">${__('Delete collection')}</h2>
                        <p class="text-sm text-muted-foreground">${__('Deletes the collection, its table and every entry.')}</p>
                        ${component(Button, { type: 'button', variant: 'destructive', size: 'sm', '@click': () => { this.confirmDelete = true; } }, __('Delete collection'))}
                    `))}
                </aside>
                    </div>` },
                    { value: 'seo', label: __('Search engines'), content: this.seoTab(draft) },
                    { value: 'editor', label: __('Editor'), content: this.editorTab() },
                ],
            })}
            ${component(AlertDialog, {
                id: 'delete-collection-dialog', open: this.confirmDelete, title: `${__('Delete')} ${draft.label}?`,
                description: __('Every entry of this collection is deleted with it. This cannot be undone.'),
                cancelLabel: __('Cancel'), actionLabel: __('Delete'), actionVariant: 'destructive',
                onAction: () => { this.confirmDelete = false; void this.remove(); }, onOpenChange: () => { this.confirmDelete = false; },
            })}
        </div>`;
    }
}

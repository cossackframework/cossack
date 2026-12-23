import { CORE_BLOCKS, flattenBlocks, validateBlocks, type Block, type BlockDeclaration } from './blocks';
import type { CollectionDefinition } from './collections';
import { field, slugify, SLUG_PATTERN, type FieldDeclaration } from './fields';
import type { FieldGroup } from './field-groups';

export const EDITOR_BOX = /^(?:field:[a-z][a-zA-Z0-9_]{0,62}|group:[A-Za-z0-9_-]{1,40}|taxonomy:[a-z][a-zA-Z0-9_]{0,40}|seo|attributes|authors|languages|template|discussion|revisions)$/;

export const EDITOR_OWN_BOXES: readonly { readonly id: string; readonly label: string; readonly placement: 'main' | 'sidebar'; readonly note: string }[] = Object.freeze([
    { id: 'seo', label: 'Search and sharing', placement: 'main', note: 'Shown when entries are on the site.' },
    { id: 'attributes', label: 'Attributes', placement: 'sidebar', note: 'Parent and order; shown when entries nest.' },
    { id: 'authors', label: 'Authors', placement: 'sidebar', note: 'Who wrote the entry; the first is its main author.' },
    { id: 'languages', label: 'Languages', placement: 'sidebar', note: 'Shown when the site has several languages.' },
    { id: 'template', label: 'Template', placement: 'sidebar', note: 'Shown when the active theme offers templates for entries.' },
    { id: 'discussion', label: 'Discussion', placement: 'sidebar', note: 'Shown when comments are on.' },
    { id: 'revisions', label: 'Revisions', placement: 'sidebar', note: 'Shown once the entry has revisions.' },
    { id: 'assistant', label: 'Assistant', placement: 'sidebar', note: 'Shown when the application has an AI provider.' },
]);

export interface EditorBox {
    readonly id: string;
    readonly label: string;
    readonly placement: 'main' | 'sidebar';
    readonly note?: string;
    readonly plugin?: string;
}

export function fieldPlacement(declaration: FieldDeclaration): 'main' | 'sidebar' {
    if (declaration.placement) return declaration.placement;
    const sidebar = declaration.kind === 'boolean' || (declaration.media === true && declaration.kind === 'string' && !declaration.multiple) || declaration.kind === 'reference';
    return sidebar ? 'sidebar' : 'main';
}

export interface EditorBoxesInput {
    readonly collection: Pick<CollectionDefinition, 'hierarchical' | 'comments' | 'path' | 'features'>;
    readonly fields: { readonly [name: string]: FieldDeclaration };
    readonly groups: readonly Pick<FieldGroup, 'id' | 'title' | 'placement' | 'blocks' | 'plugin'>[];
    readonly taxonomies: readonly { readonly name: string; readonly label: string }[];
    readonly special: readonly string[];
}

export function editorBoxes(input: EditorBoxesInput): EditorBox[] {
    const laidOut = new Set(input.groups.flatMap(group => flattenBlocks(group.blocks).filter(block => block.type.startsWith('field/')).map(block => String(block.data.name ?? ''))));
    const special = new Set([...input.special, ...input.taxonomies.map(taxonomy => taxonomy.name)]);
    const fields = Object.entries(input.fields).filter(([name, declaration]) => !special.has(name) && !laidOut.has(name) && !declaration.taxonomy)
        .map(([name, declaration]) => ({ id: `field:${name}`, label: declaration.label ?? name, placement: fieldPlacement(declaration) }));
    const groups = input.groups.map(group => ({ id: `group:${group.id}`, label: group.title, placement: group.placement ?? 'main' as const, ...(group.plugin ? { plugin: group.plugin } : {}) }));
    const own = (id: string) => EDITOR_OWN_BOXES.find(box => box.id === id)!;
    const main: EditorBox[] = [
        ...fields.filter(box => box.placement === 'main'),
        ...groups.filter(box => box.placement === 'main'),
        ...(input.collection.path !== null && input.collection.path !== undefined ? [own('seo')] : []),
    ];
    const sidebar: EditorBox[] = [
        ...(input.collection.hierarchical ? [own('attributes')] : []),
        own('authors'),
        own('languages'),
        ...(input.fields.template ? [own('template')] : []),
        ...input.taxonomies.map(taxonomy => ({ id: `taxonomy:${taxonomy.name}`, label: taxonomy.label, placement: 'sidebar' as const })),
        ...fields.filter(box => box.placement === 'sidebar'),
        ...groups.filter(box => box.placement === 'sidebar'),
        ...(input.collection.comments ? [own('discussion')] : []),
        ...(input.collection.features?.revisions !== false ? [own('revisions')] : []),
    ];
    return [...main, ...sidebar];
}

const BOX = field.string({ required: true, max: 120, pattern: EDITOR_BOX.source.slice(1, -1), label: 'Meta box' });

export const EDITOR_LAYOUT_BLOCKS: readonly BlockDeclaration[] = Object.freeze<BlockDeclaration[]>([
    { name: 'editor/tab', label: 'Tab', icon: 'widget-2', category: 'design', description: 'A tab of the main column.', fields: {
        label: field.string({ required: true, max: 80, label: 'Label' }),
        icon: field.string({ max: 60, pattern: SLUG_PATTERN, label: 'Icon', description: 'One of the dashboard\'s icons, shown before the label.' }),
    }, children: { allowed: ['editor/section', 'editor/box', 'core/columns', 'core/grid', 'core/paragraph'] } },
    { name: 'editor/section', label: 'Section', icon: 'layers', category: 'design', description: 'A titled part of a tab or the sidebar, holding meta boxes.', fields: {
        title: field.string({ required: true, max: 120, label: 'Title' }),
        description: field.string({ max: 500, label: 'Description' }),
    }, children: { allowed: ['editor/section', 'editor/box', 'core/columns', 'core/grid', 'core/paragraph'] } },
    { name: 'editor/box', label: 'Meta box', icon: 'card', category: 'design', description: 'One of the editor\'s meta boxes: a field, a field group, a taxonomy, or the editor\'s own.', fields: { box: BOX } },
]);

export const EDITOR_LAYOUT_CORE: readonly string[] = Object.freeze(['core/columns', 'core/column', 'core/grid', 'core/paragraph']);

export const EDITOR_LAYOUT_INSIDE: readonly string[] = Object.freeze(['editor/section', 'editor/box', 'core/columns', 'core/grid', 'core/paragraph']);

export const EDITOR_LAYOUT_TYPES: ReadonlySet<string> = new Set([...EDITOR_LAYOUT_BLOCKS.map(block => block.name), ...EDITOR_LAYOUT_CORE]);

export function editorLayoutTypes(boxes?: readonly EditorBox[], keep: readonly string[] = []): Map<string, BlockDeclaration> {
    const types = new Map<string, BlockDeclaration>();
    for (const name of EDITOR_LAYOUT_CORE) {
        const block = CORE_BLOCKS.find(entry => entry.name === name)!;
        types.set(name, block.children && !block.children.allowed ? { ...block, children: { ...block.children, allowed: EDITOR_LAYOUT_INSIDE } } : block);
    }
    for (const block of EDITOR_LAYOUT_BLOCKS) types.set(block.name, block);
    if (boxes) {
        const ids = [...new Set([...boxes.map(box => box.id), ...keep.filter(id => EDITOR_BOX.test(id))])];
        const choices = Object.fromEntries(ids.map(id => [id, boxes.find(box => box.id === id)?.label ?? `${id} (not available)`]));
        const box = types.get('editor/box')!;
        types.set('editor/box', { ...box, fields: { box: field.enum(ids, { required: true, label: 'Meta box', choices }) } });
    }
    return types;
}

export interface EditorLayout {
    readonly tabs: readonly Block[];
    readonly sidebar: readonly Block[];
}

export const EDIT_TAB = 'edit';
export const EDITOR_LAYOUT_LIMITS = Object.freeze({ tabs: 12, blocks: 200 });

export const EDITOR_TAB_ID = new RegExp(`^(?=.{1,40}$)${SLUG_PATTERN}$`);

export const EDITOR_TAB_RESERVED: readonly string[] = Object.freeze(['json', 'sidebar']);

export function editorTabId(label: string, taken: Iterable<string> = []): string {
    const used = new Set([...taken, ...EDITOR_TAB_RESERVED]);
    const base = slugify(label, 36) || 'tab';
    if (!used.has(base)) return base;
    for (let suffix = 2; ; suffix += 1) if (!used.has(`${base}-${suffix}`)) return `${base}-${suffix}`;
}

export function boxBlock(id: string): Block {
    return { _id: `box-${id.replace(/[^A-Za-z0-9_-]+/g, '-')}`, type: 'editor/box', data: { box: id } };
}

export function layoutBoxes(blocks: readonly Block[]): { id: string; block: Block }[] {
    return flattenBlocks(blocks).filter(block => block.type === 'editor/box' && typeof block.data.box === 'string').map(block => ({ id: block.data.box as string, block }));
}

export function defaultEditorLayout(boxes: readonly EditorBox[], options: { readonly editLabel?: string } = {}): EditorLayout {
    return {
        tabs: [{ _id: EDIT_TAB, type: 'editor/tab', data: { label: options.editLabel ?? 'Edit' }, children: boxes.filter(box => box.placement === 'main').map(box => boxBlock(box.id)) }],
        sidebar: boxes.filter(box => box.placement === 'sidebar').map(box => boxBlock(box.id)),
    };
}

export function editorLayoutShapeProblem(value: unknown): string | undefined {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return 'is tabs and a sidebar.';
    const layout = value as { tabs?: unknown; sidebar?: unknown };
    for (const key of ['tabs', 'sidebar'] as const) {
        const list = layout[key];
        if (!Array.isArray(list)) return `${key} is a list of blocks.`;
        if (list.some(block => !block || typeof block !== 'object' || typeof block._id !== 'string' || typeof block.type !== 'string')) return `${key}: every block needs an _id and a type.`;
    }
    if ((layout.tabs as unknown[]).length > EDITOR_LAYOUT_LIMITS.tabs) return `holds at most ${EDITOR_LAYOUT_LIMITS.tabs} tabs.`;
    const count = flattenBlocks(layout.tabs as Block[]).length + flattenBlocks(layout.sidebar as Block[]).length;
    if (count > EDITOR_LAYOUT_LIMITS.blocks) return `holds at most ${EDITOR_LAYOUT_LIMITS.blocks} blocks.`;
    return undefined;
}

/** A `partial` layout, such as a plugin's, does not need the Edit tab. */
export function editorLayoutProblems(layout: EditorLayout, options: { readonly partial?: boolean; readonly types?: ReadonlyMap<string, BlockDeclaration> } = {}): { problems: string[]; layout: EditorLayout } {
    const problems: string[] = [];
    const shape = editorLayoutShapeProblem(layout);
    if (shape) return { problems: [`The layout ${shape}`], layout: { tabs: [], sidebar: [] } };
    const types = options.types ?? editorLayoutTypes();
    const check = (blocks: readonly Block[], where: string, allowed?: readonly string[]) => {
        const { blocks: checked, errors } = validateBlocks(blocks, types, allowed ? { allowed } : {});
        problems.push(...Object.entries(errors).map(([path, message]) => `${where} block ${path}: ${message}`));
        for (const block of flattenBlocks(checked)) if (!EDITOR_LAYOUT_TYPES.has(block.type)) problems.push(`${where} block ${block._id}: ${block.type} does not go in an editor layout.`);
        return checked;
    };
    const tabs = check(layout.tabs, 'Tab', ['editor/tab']);
    const sidebar = check(layout.sidebar, 'Sidebar', EDITOR_LAYOUT_INSIDE);
    if (!options.partial && tabs[0]?._id !== EDIT_TAB) problems.push(`The first tab is ${EDIT_TAB}.`);
    const ids = tabs.map(tab => tab._id);
    for (const [index, id] of ids.entries()) {
        if (ids.indexOf(id) !== index) problems.push(`Tab ${id} is listed twice.`);
        else if (EDITOR_TAB_RESERVED.includes(id)) problems.push(`Tab ${id}: the ID ${id} is the editor's own.`);
        else if (!EDITOR_TAB_ID.test(id)) problems.push(`Tab ${id}: an ID is lowercase letters, digits and single hyphens, at most 40 characters, for the address (?tab=).`);
    }
    const seen = new Set<string>();
    for (const { id, block } of [...layoutBoxes(tabs), ...layoutBoxes(sidebar)]) {
        if (seen.has(id)) problems.push(`Block ${block._id}: the box ${id} is placed twice.`);
        seen.add(id);
    }
    return { problems, layout: { tabs, sidebar } };
}

export interface EditorLayoutAddition {
    readonly plugin: string;
    readonly layout: EditorLayout;
}

export interface ResolvedEditorLayout extends EditorLayout {
    readonly missing: string[];
    readonly added: { [tab: string]: string };
}

export function resolveEditorLayout(stored: EditorLayout | undefined, boxes: readonly EditorBox[], additions: readonly EditorLayoutAddition[] = [], options: { readonly editLabel?: string; readonly keep?: boolean } = {}): ResolvedEditorLayout {
    // Boxes that a plugin places must not also appear at their default place.
    const addedBoxes = new Set(additions.flatMap(addition => [...layoutBoxes(addition.layout.tabs), ...layoutBoxes(addition.layout.sidebar)].map(entry => entry.id)));
    const base = stored ?? defaultEditorLayout(boxes.filter(box => !addedBoxes.has(box.id)), options);
    let tabs = [...base.tabs];
    let sidebar = [...base.sidebar];
    const added: { [tab: string]: string } = {};
    const placed = () => new Set([...layoutBoxes(tabs), ...layoutBoxes(sidebar)].map(entry => entry.id));
    for (const addition of additions) {
        const known = placed();
        const prefix = (block: Block): Block => ({ ...block, _id: block._id.startsWith(`${addition.plugin}-`) ? block._id : `${addition.plugin}-${block._id}` });
        const without = (blocks: readonly Block[]): Block[] => blocks.flatMap(block => block.type === 'editor/box' && known.has(String(block.data.box)) ? [] : [block.children ? { ...block, children: without(block.children) } : block]);
        for (const tab of addition.layout.tabs) {
            const next = prefix(tab);
            if (tabs.some(entry => entry._id === next._id)) continue;
            tabs.push({ ...next, children: without(next.children ?? []) });
            added[next._id] = addition.plugin;
        }
        sidebar.push(...without(addition.layout.sidebar.map(prefix)));
    }
    const available = new Map(boxes.map(box => [box.id, box]));
    const named = placed();
    const missing = [...named].filter(id => !available.has(id));
    const prune = (blocks: readonly Block[]): Block[] => options.keep ? [...blocks] : blocks.flatMap(block => block.type === 'editor/box' ? (available.has(String(block.data.box)) ? [block] : []) : [block.children ? { ...block, children: prune(block.children) } : block]);
    tabs = tabs.map(tab => ({ ...tab, children: prune(tab.children ?? []) }));
    sidebar = prune(sidebar);
    const rest = boxes.filter(box => !named.has(box.id));
    if (!tabs.length) tabs = [{ _id: EDIT_TAB, type: 'editor/tab', data: { label: options.editLabel ?? 'Edit' }, children: [] }];
    tabs[0] = { ...tabs[0]!, children: [...(tabs[0]!.children ?? []), ...rest.filter(box => box.placement === 'main').map(box => boxBlock(box.id))] };
    sidebar = [...sidebar, ...rest.filter(box => box.placement === 'sidebar').map(box => boxBlock(box.id))];
    return { tabs, sidebar, missing, added };
}

export function boxFields(id: string, groups: readonly Pick<FieldGroup, 'id' | 'blocks'>[]): string[] {
    if (id.startsWith('field:')) return [id.slice('field:'.length)];
    if (id.startsWith('taxonomy:')) return [id.slice('taxonomy:'.length)];
    if (id.startsWith('group:')) {
        const group = groups.find(entry => entry.id === id.slice('group:'.length));
        return group ? flattenBlocks(group.blocks).filter(block => block.type.startsWith('field/')).map(block => String(block.data.name ?? '')).filter(Boolean) : [];
    }
    switch (id) {
        case 'seo': return ['seo', 'summary'];
        case 'attributes': return ['parent', 'menuOrder'];
        case 'authors': return ['authors'];
        case 'languages': return ['locale', 'translationGroup'];
        case 'template': return ['template'];
        case 'discussion': return ['commentsOpen'];
        default: return [];
    }
}

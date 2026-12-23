/** The `.client.ts` name keeps TipTap out of server bundles. */
import { Editor, type NodeViewRendererProps } from '@tiptap/core';
import { Placeholder } from '@tiptap/extensions';
import { safeImageUrl, safeLinkUrl, type EmbeddedBlock, type RichTextDoc } from '@cossackframework/cms';
import { blockOf, cmsBlock, richTextExtensions, type BlockView } from './rich-text-schema';
import { CollabSession, collabPlugins, type Caret, type CollabOptions } from './collab/rich-text-collab.client';
import { notesPlugin, setNotes, type NoteMark, type NoteMarkInput, type NotesPluginOptions } from './collab/rich-text-notes.client';

export type { Caret, CollabOptions, CollabTransport, StepsResult } from './collab/rich-text-collab.client';
export type { NoteMark, NoteMarkInput } from './collab/rich-text-notes.client';

export type RichTextCommand =
    | 'paragraph' | 'heading2' | 'heading3' | 'heading4' | 'bold' | 'italic' | 'underline' | 'strike' | 'code'
    | 'bulletList' | 'orderedList' | 'blockquote' | 'codeBlock' | 'horizontalRule' | 'alignLeft' | 'alignCenter' | 'alignRight' | 'undo' | 'redo' | 'unlink'
    | 'table' | 'tableRowAfter' | 'tableColumnAfter' | 'tableDeleteRow' | 'tableDeleteColumn' | 'tableDelete' | 'tableHeaderRow';

export interface RichTextHandle {
    run(command: RichTextCommand): void;
    link(href: string, newTab: boolean): void;
    linkAt(): { href: string; newTab: boolean } | null;
    insertImage(image: { src: string; alt: string; mediaId?: string }): void;
    insertLink(text: string, href: string): void;
    insertText(text: string): void;
    insertBlock(block: EmbeddedBlock): void;
    updateBlock(id: string, data: EmbeddedBlock['data']): void;
    insertContent(doc: RichTextDoc): void;
    replaceBlock(id: string, doc: RichTextDoc): void;
    setContent(doc: RichTextDoc | null): void;
    selection(): { anchor: number; head: number };
    textBetween(from: number, to: number): string;
    setNotes(inputs: readonly NoteMarkInput[], active: string | null): void;
    collab: CollabSession | null;
    focus(): void;
    destroy(): void;
}

export interface RichTextOptions {
    content: RichTextDoc | null;
    label: string;
    placeholder: string;
    className: string;
    blockLabel(type: string): string;
    blockSummary(block: EmbeddedBlock): string;
    onChange(doc: RichTextDoc): void;
    onSelection(active: string[]): void;
    onEditBlock(block: EmbeddedBlock): void;
    onCaret?(anchor: number, head: number): void;
    collab?: CollabOptions;
    notes?: NotesPluginOptions;
}

function blockCard(options: RichTextOptions): BlockView {
    return () => ({ node: initial, editor, getPos }: NodeViewRendererProps) => {
        let node = initial;
        const dom = document.createElement('div');
        dom.className = 'my-4 flex items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-muted/40 px-4 py-3 not-prose';
        dom.contentEditable = 'false';
        const text = document.createElement('div');
        text.className = 'min-w-0';
        const title = document.createElement('p');
        title.className = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground';
        const summary = document.createElement('p');
        summary.className = 'truncate text-sm text-foreground';
        text.appendChild(title);
        text.appendChild(summary);
        const actions = document.createElement('div');
        actions.className = 'flex shrink-0 gap-2';
        const button = (label: string, run: () => void) => {
            const element = document.createElement('button');
            element.type = 'button';
            element.textContent = label;
            element.className = 'rounded-md border border-border bg-background px-2.5 py-1 text-xs text-foreground hover:bg-muted cursor-pointer';
            element.addEventListener('click', event => { event.preventDefault(); run(); });
            return element;
        };
        const edit = button(__('Edit'), () => options.onEditBlock(blockOf(node)));
        const remove = button(__('Remove'), () => {
            const position = getPos();
            if (typeof position === 'number') editor.chain().focus().deleteRange({ from: position, to: position + node.nodeSize }).run();
        });
        actions.appendChild(edit);
        actions.appendChild(remove);
        dom.appendChild(text);
        dom.appendChild(actions);
        const paint = () => {
            const block = blockOf(node);
            title.textContent = options.blockLabel(block.type);
            summary.textContent = options.blockSummary(block);
            edit.setAttribute('aria-label', `${__('Edit')} ${title.textContent}`);
            remove.setAttribute('aria-label', `${__('Remove')} ${title.textContent}`);
        };
        paint();
        return {
            dom,
            update: updated => {
                if (updated.type.name !== 'cmsBlock') return false;
                node = updated;
                paint();
                return true;
            },
            selectNode: () => dom.classList.add('ring-2', 'ring-ring'),
            deselectNode: () => dom.classList.remove('ring-2', 'ring-ring'),
            stopEvent: event => event.target instanceof HTMLButtonElement,
            ignoreMutation: () => true,
        };
    };
}

export function mountRichText(element: HTMLElement, options: RichTextOptions): RichTextHandle {
    const active = (editor: Editor) => [
        ...(['bold', 'italic', 'underline', 'strike', 'code', 'bulletList', 'orderedList', 'blockquote', 'codeBlock', 'link', 'table'] as const).filter(name => editor.isActive(name)),
        ...([2, 3, 4] as const).filter(level => editor.isActive('heading', { level })).map(level => `heading${level}`),
        ...(['center', 'right'] as const).filter(align => editor.isActive({ textAlign: align })).map(align => `align${align[0]!.toUpperCase()}${align.slice(1)}`),
    ];
    let session: CollabSession | null = null;
    const editor = new Editor({
        element,
        extensions: [
            ...richTextExtensions(cmsBlock(blockCard(options))),
            Placeholder.configure({ placeholder: options.placeholder }),
        ],
        content: options.content && options.content.content.length ? options.content as never : '',
        editorProps: { attributes: { class: options.className, 'aria-label': options.label, 'aria-multiline': 'true', role: 'textbox' } },
        onUpdate: ({ editor }) => options.onChange(editor.getJSON() as RichTextDoc),
        onSelectionUpdate: ({ editor }) => { options.onSelection(active(editor)); options.onCaret?.(editor.state.selection.anchor, editor.state.selection.head); },
        onTransaction: ({ editor }) => { options.onSelection(active(editor)); session?.flush(); },
    });
    if (options.collab) {
        for (const plugin of collabPlugins(options.collab)) editor.registerPlugin(plugin);
        session = new CollabSession(editor, options.collab);
    }
    if (options.notes) editor.registerPlugin(notesPlugin(options.notes));
    const chain = () => editor.chain().focus();
    const find = (id: string): { position: number; size: number } | null => {
        let found: { position: number; size: number } | null = null;
        editor.state.doc.descendants((node, position) => {
            if (found) return false;
            if (node.type.name === 'cmsBlock' && node.attrs._id === id) found = { position, size: node.nodeSize };
            return !found;
        });
        return found;
    };
    return {
        run(command) {
            const run: Record<RichTextCommand, () => boolean> = {
                paragraph: () => chain().setParagraph().run(),
                heading2: () => chain().toggleHeading({ level: 2 }).run(),
                heading3: () => chain().toggleHeading({ level: 3 }).run(),
                heading4: () => chain().toggleHeading({ level: 4 }).run(),
                bold: () => chain().toggleBold().run(),
                italic: () => chain().toggleItalic().run(),
                underline: () => chain().toggleUnderline().run(),
                strike: () => chain().toggleStrike().run(),
                code: () => chain().toggleCode().run(),
                bulletList: () => chain().toggleBulletList().run(),
                orderedList: () => chain().toggleOrderedList().run(),
                blockquote: () => chain().toggleBlockquote().run(),
                codeBlock: () => chain().toggleCodeBlock().run(),
                horizontalRule: () => chain().setHorizontalRule().run(),
                alignLeft: () => chain().setTextAlign('left').run(),
                alignCenter: () => chain().setTextAlign('center').run(),
                alignRight: () => chain().setTextAlign('right').run(),
                undo: () => chain().undo().run(),
                redo: () => chain().redo().run(),
                unlink: () => chain().extendMarkRange('link').unsetLink().run(),
                table: () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
                tableRowAfter: () => chain().addRowAfter().run(),
                tableColumnAfter: () => chain().addColumnAfter().run(),
                tableDeleteRow: () => chain().deleteRow().run(),
                tableDeleteColumn: () => chain().deleteColumn().run(),
                tableDelete: () => chain().deleteTable().run(),
                tableHeaderRow: () => chain().toggleHeaderRow().run(),
            };
            run[command]();
        },
        link(href, newTab) {
            if (!safeLinkUrl(href)) return;
            const attributes = { href, target: newTab ? '_blank' : null };
            if (editor.state.selection.empty && !editor.isActive('link')) chain().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: attributes }] }).run();
            else chain().extendMarkRange('link').setLink(attributes).run();
        },
        linkAt() {
            if (!editor.isActive('link')) return null;
            const attributes = editor.getAttributes('link');
            return { href: String(attributes.href ?? ''), newTab: attributes.target === '_blank' };
        },
        insertImage(image) {
            if (!safeImageUrl(image.src)) return;
            chain().insertContent({ type: 'image', attrs: { src: image.src, alt: image.alt, mediaId: image.mediaId ?? null } }).run();
        },
        insertLink(text, href) {
            if (!safeLinkUrl(href)) return;
            chain().insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }).run();
        },
        insertText(text) {
            chain().insertContent({ type: 'text', text }).run();
        },
        insertBlock(block) {
            const { $from } = editor.state.selection;
            const position = $from.depth ? $from.after(1) : $from.pos;
            chain().insertContentAt(position, { type: 'cmsBlock', attrs: { _id: block._id, type: block.type, data: block.data } }).run();
        },
        updateBlock(id, data) {
            const found = find(id);
            if (!found) return;
            editor.chain().command(({ tr }) => {
                const node = tr.doc.nodeAt(found.position);
                if (!node) return false;
                tr.setNodeMarkup(found.position, undefined, { ...node.attrs, data });
                return true;
            }).run();
        },
        insertContent(doc) {
            const { $from } = editor.state.selection;
            const position = $from.depth ? $from.after(1) : $from.pos;
            chain().insertContentAt(position, doc.content).run();
        },
        replaceBlock(id, doc) {
            const found = find(id);
            if (found) chain().insertContentAt({ from: found.position, to: found.position + found.size }, doc.content).run();
        },
        setContent(doc) { editor.commands.setContent(doc && doc.content.length ? doc as never : '', { emitUpdate: false }); },
        selection() { const { anchor, head } = editor.state.selection; return { anchor, head }; },
        textBetween(from, to) { return editor.state.doc.textBetween(Math.max(0, from), Math.min(editor.state.doc.content.size, to), ' '); },
        setNotes(inputs, active) { if (options.notes) setNotes(editor.view, inputs, active); },
        collab: session,
        focus() { editor.commands.focus(); },
        destroy() { session?.destroy(); editor.destroy(); },
    };
}

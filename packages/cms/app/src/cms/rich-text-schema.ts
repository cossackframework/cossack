import { getSchema, Node, type Extensions, type NodeConfig } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';
import { Document } from '@tiptap/extension-document';
import { Image } from '@tiptap/extension-image';
import { TextAlign } from '@tiptap/extension-text-align';
import { TableKit } from '@tiptap/extension-table';
import { StarterKit } from '@tiptap/starter-kit';
import { safeImageUrl, safeLinkUrl, type EmbeddedBlock } from '@cossackframework/cms';

export function blockOf(node: { attrs: Record<string, unknown> }): EmbeddedBlock {
    return { _id: String(node.attrs._id), type: String(node.attrs.type), data: (node.attrs.data ?? {}) as EmbeddedBlock['data'] };
}

export type BlockView = NonNullable<NodeConfig['addNodeView']>;

export function cmsBlock(view?: BlockView) {
    return Node.create({
        name: 'cmsBlock',
        group: 'cmsBlock',
        atom: true,
        selectable: true,
        draggable: true,
        addAttributes() {
            return { _id: { default: null }, type: { default: null }, data: { default: {} } };
        },
        parseHTML() {
            return [{
                tag: 'div[data-cms-block]',
                getAttrs: element => {
                    try { return { _id: element.getAttribute('data-id'), type: element.getAttribute('data-type'), data: JSON.parse(element.getAttribute('data-data') ?? '{}') }; }
                    catch { return false; }
                },
            }];
        },
        renderHTML({ node }) {
            return ['div', { 'data-cms-block': '', 'data-id': node.attrs._id, 'data-type': node.attrs.type, 'data-data': JSON.stringify(node.attrs.data ?? {}) }];
        },
        ...(view ? { addNodeView: view } : {}),
    });
}

export const MediaImage = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            mediaId: {
                default: null,
                parseHTML: element => element.getAttribute('data-media-id'),
                renderHTML: attributes => attributes.mediaId ? { 'data-media-id': attributes.mediaId } : {},
            },
        };
    },
    parseHTML() {
        return [{ tag: 'img[src]', getAttrs: element => safeImageUrl(element.getAttribute('src')) ? null : false }];
    },
});

export function richTextExtensions(block = cmsBlock()): Extensions {
    return [
        Document.extend({ content: '(block | cmsBlock)+' }),
        StarterKit.configure({
            document: false,
            heading: { levels: [2, 3, 4] },
            link: { openOnClick: false, autolink: true, defaultProtocol: 'https', isAllowedUri: url => safeLinkUrl(url), shouldAutoLink: url => safeLinkUrl(url) },
        }),
        TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right'] }),
        MediaImage.configure({ inline: false, allowBase64: false }),
        TableKit.configure({ table: { resizable: false, HTMLAttributes: { class: 'cms-table' } } }),
        block,
    ];
}

let schema: Schema | undefined;

export function richTextSchema(): Schema {
    return schema ??= getSchema(richTextExtensions());
}

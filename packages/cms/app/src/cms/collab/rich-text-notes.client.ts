import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Node } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { findQuote, type NoteRange } from '@cossackframework/cms/internal';

export interface NoteMarkInput {
    readonly id: string;
    readonly range: NoteRange | null;
    readonly quote: string;
}

export interface NoteMark {
    readonly id: string;
    readonly from: number;
    readonly to: number;
}

interface NotesState {
    marks: readonly NoteMark[];
    active: string | null;
    set: DecorationSet;
}

export interface NotesPluginOptions {
    onClick(id: string): void;
    onMoved(marks: readonly NoteMark[]): void;
}

const notesKey = new PluginKey<NotesState>('cmsNotes');

const NOTE_STYLE = `.cms-note { background: rgba(245, 158, 11, 0.16); border-bottom: 2px solid rgb(245 158 11); cursor: pointer; }
.cms-note-active { background: rgba(245, 158, 11, 0.38); }`;

function ensureStyle(): void {
    if (document.getElementById('cms-note-style')) return;
    const style = document.createElement('style');
    style.id = 'cms-note-style';
    style.textContent = NOTE_STYLE;
    document.head.appendChild(style);
}

function flatten(doc: Node): { text: string; positions: number[] } {
    let text = '';
    const positions: number[] = [];
    doc.descendants((node, position) => {
        if (node.isText && node.text) {
            for (let index = 0; index < node.text.length; index++) positions.push(position + index);
            text += node.text;
        } else if (node.isBlock && text && !text.endsWith('\n')) {
            // The separator stops a quote from matching across two blocks.
            positions.push(position);
            text += '\n';
        }
        return true;
    });
    return { text, positions };
}

export function anchorNote(doc: Node, input: NoteMarkInput): NoteRange | null {
    const size = doc.content.size;
    const range = input.range && input.range.to <= size ? input.range : null;
    const quote = input.quote.replace(/\s+/g, ' ').trim();
    if (!quote) return range;
    if (range && doc.textBetween(range.from, range.to, ' ').replace(/\s+/g, ' ').trim() === quote) return range;
    const flat = flatten(doc);
    const at = findQuote(flat.text, quote, range ? flat.positions.findIndex(position => position >= range.from) : 0);
    if (at === -1 || at + quote.length > flat.positions.length) return null;
    return { from: flat.positions[at]!, to: flat.positions[at + quote.length - 1]! + 1 };
}

function decorate(doc: Node, marks: readonly NoteMark[], active: string | null): DecorationSet {
    const size = doc.content.size;
    return DecorationSet.create(doc, marks.filter(mark => mark.from < mark.to && mark.to <= size)
        .map(mark => Decoration.inline(mark.from, mark.to, { class: mark.id === active ? 'cms-note cms-note-active' : 'cms-note', 'data-note': mark.id })));
}

export function notesPlugin(options: NotesPluginOptions): Plugin<NotesState> {
    return new Plugin<NotesState>({
        key: notesKey,
        state: {
            init: () => ({ marks: [], active: null, set: DecorationSet.empty }),
            apply(transaction, value) {
                const meta = transaction.getMeta(notesKey) as { inputs: readonly NoteMarkInput[]; active: string | null } | undefined;
                if (meta) {
                    const placed = new Map(value.marks.map(mark => [mark.id, mark]));
                    const marks = meta.inputs.flatMap(input => {
                        const known = placed.get(input.id);
                        if (known) return [known];
                        const range = anchorNote(transaction.doc, input);
                        return range ? [{ id: input.id, from: range.from, to: range.to }] : [];
                    });
                    const same = marks.length === value.marks.length && marks.every((mark, index) => mark === value.marks[index]);
                    if (!same) queueMicrotask(() => options.onMoved(marks));
                    return { marks, active: meta.active, set: decorate(transaction.doc, marks, meta.active) };
                }
                if (!transaction.docChanged) return value;
                const marks = value.marks.map(mark => ({ id: mark.id, from: transaction.mapping.map(mark.from, 1), to: transaction.mapping.map(mark.to, -1) })).filter(mark => mark.from < mark.to);
                if (marks.length !== value.marks.length || marks.some((mark, index) => mark.from !== value.marks[index]!.from || mark.to !== value.marks[index]!.to)) queueMicrotask(() => options.onMoved(marks));
                return { marks, active: value.active, set: decorate(transaction.doc, marks, value.active) };
            },
        },
        props: {
            decorations: state => notesKey.getState(state)?.set,
            handleClick(_view, _position, event) {
                const target = event.target instanceof Element ? event.target.closest('[data-note]') : null;
                const id = target?.getAttribute('data-note');
                if (!id) return false;
                options.onClick(id);
                return false;
            },
        },
        view: () => { ensureStyle(); return {}; },
    });
}

export function setNotes(view: { state: import('@tiptap/pm/state').EditorState; dispatch(tr: import('@tiptap/pm/state').Transaction): void }, inputs: readonly NoteMarkInput[], active: string | null): void {
    view.dispatch(view.state.tr.setMeta(notesKey, { inputs, active }).setMeta('addToHistory', false));
}

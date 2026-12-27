import type { Note } from '@cossackframework/cms/internal';
import type { Someone } from './collab/presence';
import type { EditorBlock, EditorValues, EditorView } from './editor';
import type { MediaPreview } from './field-controls';
import type { MediaChooserState } from './media-chooser';

export interface SiteEditable {
    collection: string;
    id: string;
    dashboard: string;
}

export interface SiteDocument {
    key: string;
    kind: 'area' | 'pattern';
    name: string;
    label: string;
    /** Is 0 while the theme's default blocks show. */
    revision: number;
    blocks: EditorBlock[];
    editable: boolean;
    changed: boolean;
    error: string;
    conflict: boolean;
}

export interface SiteDraft {
    collection: string;
    id: string;
    rev: number;
    view: EditorView;
    values: EditorValues;
    previews: Record<string, MediaPreview>;
    references: Record<string, { id: string; title: string }[]>;
    blocksField: string | null;
    bodyField: string | null;
    documents: SiteDocument[];
    changed: boolean;
    error: string;
    errors: Record<string, string>;
    conflict: boolean;
    chooser: MediaChooserState;
    notes: Note[];
    people: Record<string, Someone>;
    me: string;
    admin: boolean;
    mentionable: { id: string; name: string }[];
}

export type DraftBlock = EditorBlock;

export { blockRows, nestRows, reorderBlocks } from './block-rows';

export type SiteEditorProps = {
    draft: SiteDraft;
    saving: boolean;
    onChange(values: EditorValues, preview: boolean): void;
    onSave(): void;
    onExit(): void;
    onReload(): void;
    onSearchMedia(search: string): void;
    onChooser(state: MediaChooserState): void;
    onPreviews(previews: Record<string, MediaPreview>): void;
    onNotes(notes: Note[]): void;
    onDocumentChange(key: string, blocks: EditorBlock[]): void;
};

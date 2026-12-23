import { createStore } from '@cossackframework/core';
import type { EditorBlock } from './editor';

export interface AreaDraft { name: string; blocks: EditorBlock[] }
export interface PatternDraft { id: string; blocks: EditorBlock[] }

export interface SiteEditingSession {
    areas: AreaDraft[];
    patterns: PatternDraft[];
}

export interface SiteEditingContext {
    areas: AreaDraft[];
    editable: boolean;
    patterns: { id: string; editable: boolean }[];
}

declare module 'hono' {
    interface ContextVariableMap {
        'cms.editing': SiteEditingContext | undefined;
    }
}

export const siteSession = createStore<SiteEditingSession | null>(null);

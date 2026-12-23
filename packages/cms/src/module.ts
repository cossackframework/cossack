import type { HookRegistry } from '@cossackframework/core/hooks';
import type { BlockDeclaration } from './blocks';
import type { CollectionDefinition } from './collections';
import type { ResourceDeclaration } from './resource';
import type { SettingsGroup, SiteSettings } from './settings';
import type { TaxonomyDeclaration, TermShape } from './taxonomy';

export interface ModuleContext {
    readonly hooks: HookRegistry;
    readonly settings: { all(): Promise<SiteSettings> };
    readonly taxonomies: { get(id: string): Promise<TermShape | null> };
    readonly collection: (name: string) => CollectionDefinition | undefined;
    readonly blocks: () => ReadonlyMap<string, BlockDeclaration>;
    readonly now: () => number;
}

export interface CmsModule {
    readonly owner: string;
    readonly resources: readonly ResourceDeclaration[];
    readonly collections?: readonly CollectionDefinition[];
    readonly taxonomies?: readonly TaxonomyDeclaration[];
    readonly blocks?: readonly BlockDeclaration[];
    readonly settings?: readonly SettingsGroup[];
    readonly register?: (context: ModuleContext) => void;
}

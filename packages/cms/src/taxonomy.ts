export interface TaxonomyDeclaration {
    readonly name: string;
    readonly label: string;
    readonly singular: string;
    readonly hierarchical: boolean;
    /** Null keeps the archives off the site. */
    readonly path?: string | null;
    readonly description?: string;
    readonly noindex?: boolean;
    readonly builtin?: boolean;
}

export function taxonomyProblems(taxonomy: TaxonomyDeclaration): string[] {
    const problems: string[] = [];
    if (typeof taxonomy?.name !== 'string' || !/^[a-z][a-zA-Z0-9]{0,40}$/.test(taxonomy.name)) problems.push('The name starts with a lowercase letter and uses letters and digits.');
    for (const key of ['label', 'singular'] as const) {
        if (typeof taxonomy?.[key] !== 'string' || !taxonomy[key].trim() || taxonomy[key].length > 60) problems.push(`The ${key === 'label' ? 'plural label' : 'singular label'} must be 1-60 characters.`);
    }
    if (typeof taxonomy?.hierarchical !== 'boolean') problems.push('Choose whether terms nest.');
    if (taxonomy.path !== undefined && taxonomy.path !== null && (typeof taxonomy.path !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(taxonomy.path))) problems.push('The URL path uses lowercase letters, digits and hyphens.');
    if (taxonomy.description !== undefined && (typeof taxonomy.description !== 'string' || taxonomy.description.length > 500)) problems.push('The description can be at most 500 characters.');
    if (taxonomy.noindex !== undefined && typeof taxonomy.noindex !== 'boolean') problems.push('Noindex is on or off.');
    return problems;
}

export interface TermShape {
    readonly id: string;
    readonly taxonomy: string;
    readonly name: string;
    readonly slug: string;
    readonly description: string;
    readonly parent: string | null;
    readonly icon: string;
    readonly meta: { readonly [field: string]: unknown };
    readonly path: string;
    readonly depth: number;
    readonly createdAt: number;
    readonly updatedAt: number;
}

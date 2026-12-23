export interface RecordShape {
    readonly id: string;
    readonly rev: number;
    readonly createdAt: number;
    readonly updatedAt: number;
    readonly owner: string | null;
    readonly [field: string]: unknown;
}

export interface RecordPage {
    readonly records: readonly RecordShape[];
    /** Pass it as `after` to read the next page. */
    readonly next?: string;
    readonly more?: boolean;
}

export interface RevisionShape {
    readonly revision: number;
    readonly at: number;
    readonly actor: string | null;
    readonly data: RecordShape;
}

type Scalar = string | number | boolean;

export type FieldFilter = Scalar | null
    | { readonly ne: Scalar | null }
    /** A `null` in the list also matches an unset field. */
    | { readonly in: readonly (Scalar | null)[] }
    | { readonly gt?: number; readonly gte?: number; readonly lt?: number; readonly lte?: number }
    | { readonly contains: Scalar }
    | { readonly containsAny: readonly Scalar[] };

export interface ListFilter {
    readonly where?: { readonly [field: string]: FieldFilter };
    readonly owner?: string;
}

export interface ListOptions extends ListFilter {
    readonly order?: { readonly field: string; readonly direction?: 'asc' | 'desc' };
    /** 1 to 100. The default is 20. */
    readonly limit?: number;
    readonly after?: string;
    /** Up to 10,000. */
    readonly offset?: number;
}

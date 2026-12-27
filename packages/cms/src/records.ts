export type RecordMeta = {
    readonly id: string;
    /** Grows with each write. */
    readonly rev: number;
    readonly createdAt: number;
    readonly updatedAt: number;
    readonly owner: string | null;
};

export interface RecordShape extends RecordMeta {
    readonly [field: string]: unknown;
}

/** The records of your site by resource ID. `cossack cms types` writes them. */
export interface CmsRecords {}

/** The record of a resource, such as `RecordOf<'cms/posts'>`. */
export type RecordOf<Id extends string> = Id extends keyof CmsRecords ? CmsRecords[Id] extends RecordMeta ? CmsRecords[Id] : RecordShape : RecordShape;

type Loose<R> = string extends keyof R ? true : false;

/** The fields that a write takes. */
export type RecordInput<R extends RecordMeta = RecordShape> = Loose<R> extends true ? { readonly [field: string]: unknown }
    : { readonly [K in Exclude<keyof R, keyof RecordMeta>]?: R[K] | null };

export interface RecordPage<R extends RecordMeta = RecordShape> {
    readonly records: readonly R[];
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

export interface ListFilter<R extends RecordMeta = RecordShape> {
    readonly where?: Loose<R> extends true ? { readonly [field: string]: FieldFilter } : { readonly [K in keyof R]?: FieldFilter };
    readonly owner?: string;
}

export interface ListOptions<R extends RecordMeta = RecordShape> extends ListFilter<R> {
    readonly order?: { readonly field: Loose<R> extends true ? string : keyof R & string; readonly direction?: 'asc' | 'desc' };
    /** 1 to 100. The default is 20. */
    readonly limit?: number;
    readonly after?: string;
    /** Up to 10,000. */
    readonly offset?: number;
}

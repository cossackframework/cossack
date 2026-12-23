/** RomeDB drops tokens of 40 bytes or more. This parser splits words the same way. */

export const SEARCH_LIMITS = { input: 500, terms: 32, excluded: 8, bytes: 4096, tokenBytes: 40 } as const;

export interface SearchQuery {
    readonly all: string;
    readonly any: string | null;
}

const WORD = /[\p{Alphabetic}\p{N}]+/gu;
const encoder = new TextEncoder();

export function searchWords(text: string): string[] {
    return (text.match(WORD) ?? []).map(word => word.toLowerCase()).filter(word => encoder.encode(word).byteLength < SEARCH_LIMITS.tokenBytes);
}

export function searchQuery(text: string): SearchQuery | null {
    if (typeof text !== 'string') return null;
    const input = text.slice(0, SEARCH_LIMITS.input);
    const include = new Map<string, string[]>();
    const exclude = new Map<string, string[]>();
    let tail: string | null = null;
    const add = (into: Map<string, string[]>, words: string[]) => {
        if (!words.length) return null;
        const key = words.join(' ');
        into.set(key, words);
        return key;
    };
    const segments = input.split('"');
    for (const [index, segment] of segments.entries()) {
        if (index % 2 === 1 && index < segments.length - 1) {
            add(/(^|\s)-$/.test(segments[index - 1]!) ? exclude : include, searchWords(segment));
            tail = null;
            continue;
        }
        for (const chunk of segment.split(/\s+/)) {
            const negative = chunk.length > 1 && chunk.startsWith('-');
            const key = add(negative ? exclude : include, searchWords(negative ? chunk.slice(1) : chunk));
            tail = negative ? null : key;
        }
    }
    const included = [...include.values()].slice(0, SEARCH_LIMITS.terms);
    if (!included.length) return null;
    const keys = new Set(include.keys());
    const excluded = [...exclude.entries()].filter(([key]) => !keys.has(key)).map(([, words]) => words).slice(0, SEARCH_LIMITS.excluded);
    // RomeDB needs two characters before `*` in a one-word prefix.
    const prefix = tail === null ? null : include.get(tail)!;
    const growing = prefix !== null && (prefix.length > 1 || [...prefix[0]!].length > 1) ? prefix : null;
    const term = (words: string[]) => `"${words.join(' ')}"${words === growing ? '*' : ''}`;
    const not = excluded.map(words => `-"${words.join(' ')}"`);
    const all = [...included.map(words => `+${term(words)}`), ...not].join(' ');
    const any = included.length > 1 ? [...included.map(term), ...not].join(' ') : null;
    return { all, any };
}

export function isSearchSyntaxError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string' ? (error as { message: string }).message : '';
    return /\bfulltext:|full-text query|FTS parse error/.test(message);
}

export interface SnippetPart {
    readonly text: string;
    readonly match: boolean;
}

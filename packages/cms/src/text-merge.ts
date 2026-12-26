interface Hunk { readonly from: number; readonly to: number; readonly insert: string }

const LCS_MAX = 1_000_000;
const high = (text: string, at: number): boolean => (text.charCodeAt(at) & 0xfc00) === 0xd800;
const low = (text: string, at: number): boolean => (text.charCodeAt(at) & 0xfc00) === 0xdc00;

function hunks(before: string, after: string): Hunk[] {
    if (before === after) return [];
    const shorter = Math.min(before.length, after.length);
    let start = 0;
    while (start < shorter && before[start] === after[start]) start++;
    if (start && high(before, start - 1)) start--;
    let end = 0;
    while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    if (end && low(before, before.length - end)) end--;
    const whole: Hunk = { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
    const was = Array.from(before.slice(whole.from, whole.to));
    const is = Array.from(whole.insert);
    if (!was.length || !is.length || was.length * is.length > LCS_MAX) return [whole];
    const width = is.length + 1;
    const common = new Uint16Array((was.length + 1) * width);
    for (let a = was.length - 1; a >= 0; a--) for (let b = is.length - 1; b >= 0; b--) {
        common[a * width + b] = was[a] === is[b] ? common[(a + 1) * width + b + 1]! + 1 : Math.max(common[(a + 1) * width + b]!, common[a * width + b + 1]!);
    }
    const found: Hunk[] = [];
    let at = whole.from;
    let from = at;
    let insert = '';
    const close = () => { if (at > from || insert) found.push({ from, to: at, insert }); };
    for (let a = 0, b = 0; a < was.length || b < is.length;) {
        if (a < was.length && b < is.length && was[a] === is[b]) {
            close();
            at += was[a]!.length;
            from = at;
            insert = '';
            a++; b++;
        } else if (b >= is.length || (a < was.length && common[(a + 1) * width + b]! >= common[a * width + b + 1]!)) at += was[a++]!.length;
        else insert += is[b++]!;
    }
    close();
    return found;
}

/** Applies the change from `base` to `mine` onto `theirs`. At one place, the text of `first` comes first. */
export function mergeText(base: string, mine: string, theirs: string, first: 'mine' | 'theirs' = 'theirs'): string {
    if (mine === base) return theirs;
    if (theirs === base) return mine;
    const removed = new Set<number>();
    const inserts = new Map<number, string>();
    for (const side of first === 'mine' ? [mine, theirs] : [theirs, mine]) for (const hunk of hunks(base, side)) {
        for (let at = hunk.from; at < hunk.to; at++) removed.add(at);
        if (hunk.insert) inserts.set(hunk.from, (inserts.get(hunk.from) ?? '') + hunk.insert);
    }
    let merged = '';
    for (let at = 0; at <= base.length; at++) {
        merged += inserts.get(at) ?? '';
        if (at < base.length && !removed.has(at)) merged += base[at];
    }
    return merged;
}

/** The place of a selection of `before` in `after`. Text inserted at a caret goes after it. */
export function moveSelection(before: string, after: string, start: number, end: number): { start: number; end: number } {
    const changes = hunks(before, after);
    const move = (position: number, follow: boolean): number => {
        let shift = 0;
        for (const hunk of changes) {
            if (hunk.from > position || (hunk.from === position && !(follow && hunk.to === position))) break;
            if (hunk.to > position) return hunk.from + shift + (follow ? hunk.insert.length : 0);
            shift += hunk.insert.length - (hunk.to - hunk.from);
        }
        return position + shift;
    };
    const first = move(start, end > start);
    return { start: first, end: Math.max(first, move(end, false)) };
}

export interface TextChange { readonly base: string; readonly value: string }

/** The texts that this editor changed and the room did not confirm yet. Each text has one change in flight. */
export class SharedTexts {
    readonly #open = new Map<string, { base: string; sent: string; change: TextChange | null }>();

    get keys(): string[] {
        return [...this.#open.keys()];
    }

    has(key: string): boolean {
        return this.#open.has(key);
    }

    /** Returns the change to send. Returns null while an earlier change is in flight. */
    changed(key: string, previous: string, value: string): TextChange | null {
        const open = this.#open.get(key);
        if (open?.change) return null;
        return this.#send(key, open?.base ?? previous, value);
    }

    /** Returns the new local text after another editor changed the text of the room to `value`. */
    received(key: string, local: string, value: string): string {
        const open = this.#open.get(key);
        if (!open) return value;
        if (value === open.sent) return local;
        const sent = mergeText(open.base, open.sent, value);
        const next = mergeText(open.sent, local, sent, 'mine');
        open.base = value;
        open.sent = sent;
        return next;
    }

    /** The room applied the change in flight, and its text is now `value`. */
    confirmed(key: string, local: string, value: string): { local: string; change: TextChange | null } {
        const open = this.#open.get(key);
        if (!open) return { local: value, change: null };
        const next = mergeText(open.sent, local, value, 'mine');
        this.#open.delete(key);
        return { local: next, change: next === value ? null : this.#send(key, value, next) };
    }

    /** The room did not apply `change`. The next change of the text includes it. */
    failed(key: string, change: TextChange): void {
        const open = this.#open.get(key);
        if (open?.change === change) open.change = null;
    }

    drop(key: string): void {
        this.#open.delete(key);
    }

    clear(): void {
        this.#open.clear();
    }

    #send(key: string, base: string, value: string): TextChange {
        const change = { base, value };
        this.#open.set(key, { base, sent: value, change });
        return change;
    }
}

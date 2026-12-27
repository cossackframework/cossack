import { describe, expect, it } from 'vitest';
import { applyTreeOp, mergeText, mergeValue, moveSelection, parsePatchKey, patchKey, SharedTexts, type TextChange } from '../src/internal';

describe('merging text', () => {
    it('keeps the changes of both sides', () => {
        expect(mergeText('one two', 'one big two', 'one two three')).toBe('one big two three');
        expect(mergeText('one two three', 'one three', 'one two three four')).toBe('one three four');
        expect(mergeText('a middle z', 'A middle z', 'a middle Z')).toBe('A middle Z');
        expect(mergeText('start end', 'start mid end', '>start end<')).toBe('>start mid end<');
        expect(mergeText('', 'mine', 'theirs')).toBe('theirsmine');
        expect(mergeText('', 'mine', 'theirs', 'mine')).toBe('minetheirs');
    });

    it('does not split a character that takes two code units', () => {
        expect(mergeText('😀', '😁', '😀!')).toBe('😁!');
        expect(mergeText('a😀b', 'a😁b', 'a😀bc')).toBe('a😁bc');
    });

    it('replaces a value that is not text', () => {
        expect(mergeValue('a', 'ab', 'xa')).toBe('xab');
        expect(mergeValue('', 'ab', undefined)).toBe('ab');
        expect(mergeValue(undefined, 'ab', 'xa')).toBe('ab');
        expect(mergeValue('a', null, 'xa')).toBeNull();
    });

    it('merges a block patch with a base', () => {
        const blocks = [{ _id: 'p', type: 'core/paragraph', data: { text: 'one two' } }];
        const op = { kind: 'patch', field: 'content', id: 'p', path: 'data.text' } as const;
        const first = applyTreeOp(blocks, { ...op, base: 'one two', value: 'one two!' })!;
        expect(applyTreeOp(first, { ...op, base: 'one two', value: 'My one two' })![0]!.data.text).toBe('My one two!');
        expect(applyTreeOp(first, { ...op, value: 'last' })![0]!.data.text).toBe('last');
    });

    it('reads the key of a block text', () => {
        expect(parsePatchKey(patchKey('content', 'b1', 'data.text'))).toEqual({ field: 'content', id: 'b1', path: 'data.text' });
        expect(parsePatchKey('field:title')).toBeNull();
    });
});

describe('moving a selection', () => {
    it('stays at its place in the text', () => {
        expect(moveSelection('hello world', 'hello world!', 5, 5)).toEqual({ start: 5, end: 5 });
        expect(moveSelection('hello world', 'oh hello world', 5, 5)).toEqual({ start: 8, end: 8 });
        expect(moveSelection('hello world', 'lo world', 5, 5)).toEqual({ start: 2, end: 2 });
        expect(moveSelection('hello world', 'world', 3, 3)).toEqual({ start: 0, end: 0 });
        expect(moveSelection('hello', 'hello!', 5, 5)).toEqual({ start: 5, end: 5 });
    });

    it('covers the same words', () => {
        expect(moveSelection('one two three', 'one >two< three', 4, 7)).toEqual({ start: 5, end: 8 });
        expect(moveSelection('one two three', 'one twenty two three', 0, 13)).toEqual({ start: 0, end: 20 });
        expect(moveSelection('one two three', 'three', 2, 6)).toEqual({ start: 0, end: 0 });
    });
});

/** Two editors, one room, and messages that arrive in order but late. */
function session(text: string, random: () => number) {
    let room = text;
    const people = ['a', 'b', 'c'].map(name => ({ name, local: text, caret: 0, texts: new SharedTexts(), up: [] as TextChange[], down: [] as { from: string; value: string }[] }));
    type Person = (typeof people)[number];
    const show = (person: Person, next: string) => { person.caret = moveSelection(person.local, next, person.caret, person.caret).start; person.local = next; };
    return {
        people,
        type(person: Person, insert: string, removed = 0) {
            const from = Math.max(0, person.caret - removed);
            const next = person.local.slice(0, from) + insert + person.local.slice(person.caret);
            const change = person.texts.changed('t', person.local, next);
            person.local = next;
            person.caret = from + insert.length;
            if (change) person.up.push(change);
        },
        deliver(person: Person) {
            if (random() < 0.5 && person.up.length) {
                const change = person.up.shift()!;
                room = mergeText(change.base, change.value, room);
                for (const other of people) other.down.push({ from: person.name, value: room });
            } else if (person.down.length) {
                const { from, value } = person.down.shift()!;
                if (from !== person.name) { show(person, person.texts.received('t', person.local, value)); return; }
                const { local, change } = person.texts.confirmed('t', person.local, value);
                show(person, local);
                if (change) person.up.push(change);
            }
        },
        get busy() { return people.some(person => person.up.length || person.down.length); },
        get room() { return room; },
    };
}

function seeded(seed: number): () => number {
    return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
}

describe('typing at the same time', () => {
    it.each(Array.from({ length: 40 }, (_, seed) => seed))('keeps every word whole in all editors (order %i)', seed => {
        const random = seeded(seed + 1);
        const run = session('Start. Middle. End.', random);
        const words = ['the quick brown fox', 'jumps over it', '0123456789'];
        run.people[0]!.caret = 6;
        run.people[1]!.caret = 14;
        run.people[2]!.caret = 19;
        const left = words.map(word => [...word]);
        while (left.some(letters => letters.length) || run.busy) {
            const index = Math.floor(random() * 3);
            if (random() < 0.4 && left[index]!.length) run.type(run.people[index]!, left[index]!.shift()!);
            else run.deliver(run.people[index]!);
        }
        expect(run.room).toBe('Start.the quick brown fox Middle.jumps over it End.0123456789');
        for (const person of run.people) expect(person.local).toBe(run.room);
    });

    it.each(Array.from({ length: 40 }, (_, seed) => seed))('ends with one text after random typing and deleting (order %i)', seed => {
        const random = seeded(seed + 100);
        const run = session('Some text to start from.', random);
        for (let turn = 0; turn < 300; turn++) {
            const person = run.people[Math.floor(random() * 3)]!;
            if (random() < 0.3) {
                if (random() < 0.2) person.caret = Math.floor(random() * (person.local.length + 1));
                run.type(person, random() < 0.7 ? 'abc '[Math.floor(random() * 4)]! : '', random() < 0.3 ? 2 : 0);
            } else run.deliver(person);
        }
        while (run.busy) for (const person of run.people) run.deliver(person);
        for (const person of run.people) expect(person.local).toBe(run.room);
    });

    it('sends typing that a failed change left behind', () => {
        const texts = new SharedTexts();
        const first = texts.changed('t', 'a', 'ab')!;
        expect(texts.changed('t', 'ab', 'abc')).toBeNull();
        texts.failed('t', first);
        expect(texts.received('t', 'abc', 'xa')).toBe('xabc');
        expect(texts.changed('t', 'xabc', 'xabcd')).toEqual({ base: 'xa', value: 'xabcd' });
        texts.clear();
        expect(texts.has('t')).toBe(false);
    });
});

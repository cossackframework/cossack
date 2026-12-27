import { moveSelection } from '@cossackframework/cms/internal';

const TURNS = 200;

/** Call it before a remote change. When the new text is in the focused input, the selection moves with the text around it. */
export function keepCaret(): void {
    const element = document.activeElement;
    if (!(element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement)) return;
    const { value, selectionStart, selectionEnd, selectionDirection, scrollTop } = element;
    if (selectionStart === null || selectionEnd === null) return;
    void (async () => {
        // The update writes the text in a microtask. A timer or a frame would let a key press come first.
        for (let turn = 0; turn < TURNS && element.value === value; turn++) await Promise.resolve();
        if (element.value === value || document.activeElement !== element) return;
        const { start, end } = moveSelection(value, element.value, selectionStart, selectionEnd);
        element.setSelectionRange(start, end, selectionDirection ?? undefined);
        element.scrollTop = scrollTop;
    })();
}

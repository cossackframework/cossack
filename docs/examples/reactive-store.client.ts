import { ClientState, Cossack, createStore, connectStore, html } from '@cossackframework/core';

export const messages = createStore<string[]>([]);
export function showMessage(message: string) { messages.update(current => [...current, message]); }

export class Messages extends Cossack {
    @ClientState() items: string[] = [];
    private disconnect?: () => void;
    onMount() { this.disconnect = connectStore(messages, this, 'items'); }
    onCleanup() { this.disconnect?.(); }
    render() { return html`<ul>${this.items.map(item => html`<li>${item}</li>`)}</ul>`; }
}

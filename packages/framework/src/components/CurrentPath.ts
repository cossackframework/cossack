import { ClientState, Component, Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Component()
export class CurrentPath extends Cossack {
    @ClientState() private path = '';

    onNavigateComplete(pathname: string) {
        this.path = pathname;
    }

    render() {
        return html`<code class="hidden font-mono text-sm text-muted-foreground lg:block" data-testid="current-path">${this.path}</code>`;
    }
}

import { Cossack, Component } from "@cossackframework/core";
import { html } from "@cossackframework/renderer";

@Component()
export class ContextCard extends Cossack {
    render() {
        // Do not log the whole context: workerd fails when it prints Durable Object bindings.
        console.log('[ContextCard] path:', this.c?.req?.path);
        return html`
            <div class="border border-gray-300 p-2.5 my-2.5">
                <h3>Context Access from Nested Component</h3>
                <p><strong>User:</strong> ${this.user?.id ?? 'Guest'}</p>
                <p><strong>Path (Request Context):</strong> ${this.c?.req.path}</p>
                <p><strong>Env (Mock):</strong> ${this.env ? 'Available' : 'Not Available'}</p>
            </div>
        `;
    }
}

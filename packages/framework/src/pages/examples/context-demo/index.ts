import { Cossack, Page, html, component } from "@cossackframework/core";
import { ContextCard } from "@/components/ContextCard";

@Page()
export class ContextDemoPage extends Cossack {
    render() {
        return html`
            <div class="p-5">
                <h1>Context API Demo</h1>
                <p>This page demonstrates how nested components access global context.</p>
                ${component(ContextCard)}
            </div>
        `;
    }
}

export default ContextDemoPage;

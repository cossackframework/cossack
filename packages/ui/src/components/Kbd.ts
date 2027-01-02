import type { GlobalAttributes } from '../native-attributes';
import { Cossack, Component, html } from "@cossackframework/core";

export type KbdProps = GlobalAttributes<HTMLElement>;

@Component()
export class Kbd extends Cossack<KbdProps> {
    render() {
        return html`<kbd class="cs-kbd" ...=${this.props}>${this.children}</kbd>`;
    }
}

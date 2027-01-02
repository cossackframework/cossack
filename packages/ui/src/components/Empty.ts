import type { GlobalAttributes } from "../native-attributes";
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type EmptyProps = Omit<GlobalAttributes<HTMLDivElement>, 'title'> & {
    /** Icon or illustration. */
    icon?: unknown;
    /** Title text. */
    title?: string;
    /** Text under the title. */
    description?: string;
}

@Component()
export class Empty extends Cossack<EmptyProps> {
    render() {
        const { icon, title, description, ...rest } = this.props;

        return html`
            <div class="cs-empty" ...=${rest}>
                ${icon ? html`<div class="cs-empty__icon">${icon}</div>` : null}
                ${title ? html`<p class="cs-empty__title">${title}</p>` : null}
                ${description ? html`<p class="cs-empty__description">${description}</p>` : null}
                ${this.children ? html`<div class="cs-empty__action">${this.children}</div>` : null}
            </div>
        `;
    }
}

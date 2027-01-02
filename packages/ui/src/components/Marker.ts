import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";
import type { GlobalAttributes } from "../native-attributes";

export type MarkerProps = GlobalAttributes<HTMLDivElement> & {
    /** "unread" changes only the look. */
    variant?: "default" | "unread";
};

@Component()
export class Marker extends Cossack<MarkerProps> {
    render() {
        const { variant = "default", ...rest } = this.props;
        if (!['default', 'unread'].includes(variant)) throw new Error('Marker variant must be default or unread.');
        return html`
            <div class=${`cs-marker cs-marker--${variant}`} ...=${rest}>
                <span aria-hidden="true" class="cs-marker__line"></span>
                <span class="cs-marker__label">${this.children}</span>
                <span aria-hidden="true" class="cs-marker__line"></span>
            </div>
        `;
    }
}

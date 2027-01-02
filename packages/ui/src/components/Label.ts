import type { LabelAttributes } from "../native-attributes";
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type LabelProps = LabelAttributes & {
    /** ID of the form control. */
    for?: string;
    /** Uses the secondary text color. */
    muted?: boolean;
}

@Component()
export class Label extends Cossack<LabelProps> {
    render() {
        const { muted = false, ...rest } = this.props;

        return html`
            <label class=${`cs-label${muted ? " cs-label--muted" : ""}`} ...=${rest}>
                ${this.children}
            </label>
        `;
    }
}

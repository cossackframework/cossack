import type { LabelAttributes } from "../native-attributes";
import { html, classMap } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type LabelProps = LabelAttributes & {
    /** ID of the form control. */
    for?: string;
    /** Uses the secondary text color. */
    muted?: boolean;
}

@Component()
export class Label extends Cossack {
    declare props: LabelProps;

    render() {
        const { muted = false, ...rest } = this.props;

        const classes = classMap({
            "cs-label": true,
            "inline-block text-sm font-medium leading-none select-none": true,
            "text-muted-foreground": muted,
            "text-foreground": !muted,
            "peer-disabled:cursor-not-allowed peer-disabled:opacity-70": true,
        });

        return html`
            <label class="${classes}" ...=${rest}>
                ${this.children}
            </label>
        `;
    }
}

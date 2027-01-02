import type { InputAttributes } from "../native-attributes";
import { Cossack, Component, html } from "@cossackframework/core";

export type InputProps = InputAttributes & {
    /** "error" shows a red border. */
    variant?: "default" | "error";
    /** Default: "default". */
    size?: "default" | "sm" | "lg";
}

@Component()
export class Input extends Cossack<InputProps> {
    render() {
        const { variant = "default", size = "default", ...rest } = this.props;

        const classes = `cs-input${size === "default" ? "" : ` cs-input--${size}`} cs-input--${variant}`;

        return html`
            <input class="${classes}" ...=${rest} />
        `;
    }
}

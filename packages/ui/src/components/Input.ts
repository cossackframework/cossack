import type { InputAttributes } from "../native-attributes";
import { html, classMap } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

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

        const classes = classMap({
            "cs-input": true,
            [`cs-input--${size}`]: size !== "default",
            [`cs-input--${variant}`]: true,
        });

        return html`
            <input class="${classes}" ...=${rest} />
        `;
    }
}

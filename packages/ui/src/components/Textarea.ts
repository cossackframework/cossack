import type { TextareaAttributes } from "../native-attributes";
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type TextareaProps = TextareaAttributes & {
    /** "error" shows a red border. */
    variant?: "default" | "error";
    /** Default: "default". */
    size?: "default" | "sm" | "lg";
    /** Visible text rows. */
    rows?: number;
}

@Component()
export class Textarea extends Cossack<TextareaProps> {
    render() {
        const {
            variant = "default",
            size = "default",
            rows = 4,
            ...rest
        } = this.props;

        const classes = `cs-textarea cs-textarea--${variant}${size === "default" ? "" : ` cs-textarea--${size}`}`;

        return html`
            <textarea class=${classes} rows=${rows} ...=${rest}></textarea>
        `;
    }
}

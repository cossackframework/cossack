import type { ButtonAttributes } from "../native-attributes";
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type ButtonProps = ButtonAttributes & {
    /** Visual style. Defaults to "default" (primary fill). */
    variant?:
        | "default"
        | "secondary"
        | "destructive"
        | "outline"
        | "ghost"
        | "link";
    /** "icon" is a square button. Default: "default". */
    size?: "default" | "sm" | "lg" | "icon";
    /** Uses the full width. */
    block?: boolean;
}

@Component()
export class Button extends Cossack<ButtonProps> {
    render() {
        const { variant = "default", size = "default", block = false, ...rest } =
            this.props;

        const classes = `cs-button${size === "default" ? "" : ` cs-button--${size}`} cs-button--${variant}${block ? " cs-button--block" : ""}`;

        return html`
            <button class="${classes}" ...=${rest}>
                ${this.children}
            </button>
        `;
    }
}

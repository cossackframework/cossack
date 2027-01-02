import type { ButtonAttributes } from "../native-attributes";
import { html, classMap } from "@cossackframework/renderer";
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

        const classes = classMap({
            "cs-button": true,
            [`cs-button--${size}`]: size !== "default",
            [`cs-button--${variant}`]: true,
            "cs-button--block": block,
        });

        return html`
            <button class="${classes}" ...=${rest}>
                ${this.children}
            </button>
        `;
    }
}

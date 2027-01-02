import type { GlobalAttributes } from '../native-attributes';
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type BadgeProps = GlobalAttributes<HTMLSpanElement> & {
    /** Color. Default: "default" (primary). */
    variant?:
        | "default"
        | "secondary"
        | "success"
        | "warning"
        | "destructive"
        | "outline";
}

const VARIANTS = ["default", "secondary", "success", "warning", "destructive", "outline"];

@Component()
export class Badge extends Cossack<BadgeProps> {
    render() {
        const { variant = "default", ...rest } = this.props;
        if (!VARIANTS.includes(variant)) throw new Error("Badge requires a supported variant.");

        return html`
            <span class=${`cs-badge cs-badge--${variant}`} ...=${rest}>
                ${this.children}
            </span>
        `;
    }
}

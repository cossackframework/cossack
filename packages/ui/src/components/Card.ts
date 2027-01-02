import type { GlobalAttributes } from '../native-attributes';
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type CardProps = GlobalAttributes<HTMLDivElement> & {
    /** Lifts the card on hover. */
    hoverable?: boolean;
    /** Use it for content without CardHeader, CardBody or CardFooter. Defaults to none. */
    padding?: "none" | "sm" | "default" | "lg";
}

@Component()
export class Card extends Cossack<CardProps> {
    render() {
        const { hoverable = false, padding = "none", ...rest } = this.props;
        if (!["none", "sm", "default", "lg"].includes(padding)) throw new Error("Card padding must be none, sm, default or lg.");

        const modifiers = `${padding === "none" ? "" : ` cs-card--padding-${padding}`}${hoverable ? " cs-card--hoverable" : ""}`;

        return html`
            <div class=${`cs-card${modifiers}`} ...=${rest}>
                ${this.children}
            </div>
        `;
    }
}

export type CardHeaderProps = GlobalAttributes<HTMLDivElement>;
export type CardBodyProps = GlobalAttributes<HTMLDivElement>;
export type CardFooterProps = GlobalAttributes<HTMLDivElement>;

@Component()
export class CardHeader extends Cossack<CardHeaderProps> {
    render() {
        return html`
            <div class="cs-card-header" ...=${this.props}>
                ${this.children}
            </div>
        `;
    }
}

@Component()
export class CardBody extends Cossack<CardBodyProps> {
    render() {
        return html`
            <div class="cs-card-body" ...=${this.props}>
                ${this.children}
            </div>
        `;
    }
}

@Component()
export class CardFooter extends Cossack<CardFooterProps> {
    render() {
        return html`
            <div class="cs-card-footer" ...=${this.props}>
                ${this.children}
            </div>
        `;
    }
}

import type { GlobalAttributes } from "../native-attributes";
import { html, classMap, component, ifDefined } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";
import { Icon } from "../icons/Icon";
import type { IconEntry } from "@cossackframework/solar-icons/types";
import { InfoCircleIcon } from "@cossackframework/solar-icons/info-circle";
import { CheckCircleIcon } from "@cossackframework/solar-icons/check-circle";
import { DangerTriangleIcon } from "@cossackframework/solar-icons/danger-triangle";
import { DangerCircleIcon } from "@cossackframework/solar-icons/danger-circle";

export type AlertProps = Omit<GlobalAttributes<HTMLDivElement>, 'title' | 'role' | 'aria-live' | 'aria-atomic'> & {
    /** `assertive` for urgent messages, `polite` for status, `off` for static text. */
    announcement?: 'assertive' | 'polite' | 'off';
    /** Color of the border and background. */
    variant?: "default" | "success" | "warning" | "destructive";
    /** Adds a stripe on the left edge. */
    accent?: boolean;
    /** Title above the text. */
    title?: string;
    /** Solar icon at the start. */
    icon?: IconEntry | null;
}

const VARIANTS: Record<NonNullable<AlertProps["variant"]>, string> = {
    default: "bg-card text-card-foreground border",
    success: "bg-success/10 text-success-text",
    warning: "bg-warning/10 text-warning-text",
    destructive: "bg-destructive/10 text-destructive",
};

const ICONS: Record<string, IconEntry> = {
    default: InfoCircleIcon,
    success: CheckCircleIcon,
    warning: DangerTriangleIcon,
    destructive: DangerCircleIcon,
};

@Component()
export class Alert extends Cossack {
    declare props: AlertProps;

    render() {
        const { variant = "default", accent = false, title, icon, announcement = "assertive", ...rest } = this.props;
        if (!Object.hasOwn(VARIANTS, variant)) throw new Error('Alert requires a supported variant.');
        if (!['assertive', 'polite', 'off'].includes(announcement)) throw new Error('Alert announcement must be assertive, polite or off.');
        const iconEntry: IconEntry | undefined = icon !== undefined ? (icon ?? undefined) : ICONS[variant];

        const classes = classMap({
            "cs-alert": true,
            [`cs-alert--${variant}`]: true,
            "relative w-full grid gap-0.5 rounded-lg p-3 text-left text-sm [&_svg]:size-4 [&_svg]:translate-y-0.5 [&_svg]:text-current": true,
            "has-[svg]:grid-cols-[auto_1fr] has-[svg]:gap-x-2": !!iconEntry,
            "border-l-4": accent,
            [VARIANTS[variant]]: true,
        });

        return html`
            <div class="${classes}" role=${ifDefined(announcement === 'off' ? undefined : announcement === 'polite' ? 'status' : 'alert')} ...=${rest}>
                ${iconEntry
                    ? html`<span aria-hidden="true" class="inline-flex items-start [&_svg]:size-4 [&_svg]:text-current">${component(Icon, { entry: iconEntry, size: 16 })}</span>`
                    : null}
                <div class=${iconEntry ? "col-start-2" : ""}>
                    ${title ? html`<div class="font-medium">${title}</div>` : null}
                    <div class=${variant === 'default' ? 'text-sm text-muted-foreground' : 'text-sm text-foreground/80'}>${this.children}</div>
                </div>
            </div>
        `;
    }
}

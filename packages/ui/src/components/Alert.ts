import type { GlobalAttributes } from "../native-attributes";
import { html, component, ifDefined } from "@cossackframework/renderer";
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

const ICONS: Record<NonNullable<AlertProps["variant"]>, IconEntry> = {
    default: InfoCircleIcon,
    success: CheckCircleIcon,
    warning: DangerTriangleIcon,
    destructive: DangerCircleIcon,
};

@Component()
export class Alert extends Cossack<AlertProps> {
    render() {
        const { variant = "default", accent = false, title, icon, announcement = "assertive", ...rest } = this.props;
        if (!Object.hasOwn(ICONS, variant)) throw new Error('Alert requires a supported variant.');
        if (!['assertive', 'polite', 'off'].includes(announcement)) throw new Error('Alert announcement must be assertive, polite or off.');
        const iconEntry: IconEntry | undefined = icon !== undefined ? (icon ?? undefined) : ICONS[variant];

        return html`
            <div class=${`cs-alert cs-alert--${variant}${accent ? " cs-alert--accent" : ""}`} role=${ifDefined(announcement === 'off' ? undefined : announcement === 'polite' ? 'status' : 'alert')} ...=${rest}>
                ${iconEntry
                    ? html`<span aria-hidden="true" class="cs-alert__icon">${component(Icon, { entry: iconEntry, size: 16 })}</span>`
                    : null}
                <div>
                    ${title ? html`<div class="cs-alert__title">${title}</div>` : null}
                    <div class="cs-alert__description">${this.children}</div>
                </div>
            </div>
        `;
    }
}

import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";
import type { GlobalAttributes } from "../native-attributes";

export type MessageProps = GlobalAttributes<HTMLDivElement> & {
    /** Name of the sender. */
    name?: string;
    /** Time as shown. */
    time?: string;
    /** Machine-readable time. Needs `time`. */
    datetime?: string;
    variant?: "sent" | "received";
    /** Avatar content. */
    avatar?: unknown;
};

@Component()
export class Message extends Cossack<MessageProps> {
    render() {
        const { name, time, datetime, variant = "received", avatar, ...rest } = this.props;
        if (!['sent', 'received'].includes(variant)) throw new Error('Message variant must be sent or received.');
        if ([name, time].some(value => value !== undefined && typeof value !== 'string')) throw new Error('Message name and time must be strings.');
        if (datetime !== undefined && (typeof datetime !== 'string' || !datetime.trim() || !time?.trim())) throw new Error('Message datetime requires nonempty time and datetime strings.');
        return html`
            <div class=${`cs-message cs-message--${variant}`} ...=${rest}>
                ${avatar != null ? html`<div class="cs-message__avatar">${avatar}</div>` : null}
                <div class="cs-message__body">
                    ${name || time ? html`<div class="cs-message__meta">
                        ${name ? html`<span class="cs-message__name">${name}</span>` : null}
                        ${time ? html`<span class="cs-message__time">
                            ${datetime ? html`<time datetime=${datetime}>${time}</time>` : html`<span>${time}</span>`}
                        </span>` : null}
                    </div>` : null}
                    ${this.children}
                </div>
            </div>
        `;
    }
}

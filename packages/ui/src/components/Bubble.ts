import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";
import type { GlobalAttributes } from "../native-attributes";

export interface BubbleReaction {
    /** Decorative character. */
    emoji: string;
    /** Text equivalent, such as "Like". */
    label: string;
    /** A whole number from 0. Omit it to show no count. */
    count?: number;
}

export type BubbleProps = GlobalAttributes<HTMLDivElement> & {
    variant?: "sent" | "received";
    shape?: "default" | "pill" | "square";
    /** Time as shown. */
    time?: string;
    /** Machine-readable time. Needs `time`. */
    datetime?: string;
    /** Reactions to show. Put interactive ones in the children. */
    reactions?: readonly BubbleReaction[];
    /** Accessible name of the reactions. Default: "Reactions". */
    reactionsLabel?: string;
};

@Component()
export class Bubble extends Cossack<BubbleProps> {
    render() {
        const { variant = "received", shape = "default", time, datetime, reactions = [], reactionsLabel = 'Reactions', ...rest } = this.props;
        if (!['sent', 'received'].includes(variant)) throw new Error('Bubble variant must be sent or received.');
        if (!['default', 'pill', 'square'].includes(shape)) throw new Error('Bubble shape must be default, pill or square.');
        if (time !== undefined && typeof time !== 'string') throw new Error('Bubble time must be a string.');
        if (datetime !== undefined && (typeof datetime !== 'string' || !datetime.trim() || !time?.trim())) throw new Error('Bubble datetime requires nonempty time and datetime strings.');
        if (typeof reactionsLabel !== 'string' || !reactionsLabel.trim()) throw new Error('Bubble reactionsLabel must be nonempty.');
        if (!Array.isArray(reactions)) throw new Error('Bubble reactions must be an array.');
        for (const reaction of reactions) {
            if (!reaction || typeof reaction.emoji !== 'string' || !reaction.emoji.trim() || typeof reaction.label !== 'string' || !reaction.label.trim()) throw new Error('Bubble reactions require nonempty emoji and label strings.');
            if (reaction.count !== undefined && (!Number.isSafeInteger(reaction.count) || reaction.count < 0)) throw new Error('Bubble reaction counts must be nonnegative safe integers.');
        }
        return html`
            <div class=${`cs-bubble cs-bubble--${variant} cs-bubble--${shape}`} ...=${rest}>
                <div class="cs-bubble__body">
                    <div class="cs-bubble__content">${this.children}</div>
                    ${reactions.length ? html`<ul aria-label=${reactionsLabel} class="cs-bubble__reactions">${reactions.map(reaction => html`<li class="cs-bubble__reaction">
                        <span aria-hidden="true">${reaction.emoji}</span><span class="cs-bubble__reaction-label">${reaction.label} </span>
                        ${reaction.count !== undefined ? html`<span class="cs-bubble__reaction-count">${reaction.count}</span>` : null}
                    </li>`)}</ul>` : null}
                    ${time ? html`<div class="cs-bubble__time">
                        ${datetime ? html`<time datetime=${datetime}>${time}</time>` : html`<span>${time}</span>`}
                    </div>` : null}
                </div>
            </div>
        `;
    }
}

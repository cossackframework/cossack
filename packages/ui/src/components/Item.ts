import type { GlobalAttributes } from "../native-attributes";
import { html, classMap } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type ItemProps = GlobalAttributes<HTMLDivElement> & {
    /** Content at the start, such as an avatar. */
    media?: unknown;
    /** Content at the end, such as a badge. */
    trailing?: unknown;
    /** Adds a bottom border. Default: true. */
    divider?: boolean;
    /** Adds a hover background. It does not make the item clickable. */
    hoverable?: boolean;
    /** Uses less vertical padding. */
    compact?: boolean;
}

@Component()
export class Item extends Cossack<ItemProps> {
    render() {
        const {
            media,
            trailing,
            divider = true,
            hoverable = false,
            compact = false,
            ...rest
        } = this.props;

        if ([divider, hoverable, compact].some(value => typeof value !== 'boolean')) throw new Error('Item divider, hoverable and compact must be boolean.');
        return html`
            <div
                class=${classMap({
                    "cs-item": true,
                    "cs-item--compact": compact,
                    "cs-item--divider": divider,
                    "cs-item--hoverable": hoverable,
                })}
                ...=${rest}
            >
                ${media != null
                    ? html`<div class="cs-item__media">${media}</div>`
                    : null}
                <div class="cs-item__content">
                    ${this.children}
                </div>
                ${trailing != null
                    ? html`<div class="cs-item__trailing">${trailing}</div>`
                    : null}
            </div>
        `;
    }
}

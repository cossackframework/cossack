import type { InputAttributes } from "../native-attributes";
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type InputGroupProps = InputAttributes & {
    /** Content before the input, such as an icon or a unit. */
    prefix?: unknown;
    /** Content after the input, such as an icon or a button. */
    suffix?: unknown;
}

@Component()
export class InputGroup extends Cossack<InputGroupProps> {
    render() {
        const { prefix, suffix, ...inputAttrs } = this.props;

        return html`
            <div class="cs-input-group">
                ${prefix != null
                    ? html`<span class="cs-input-group__prefix">${prefix}</span>`
                    : null}
                <input
                    class="cs-input-group__input"
                    ...=${inputAttrs}
                />
                ${suffix != null
                    ? html`<span class="cs-input-group__suffix">${suffix}</span>`
                    : null}
            </div>
        `;
    }
}

import type { CheckControlAttributes } from "../native-attributes";
import { html, live } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type CheckboxProps = CheckControlAttributes & {
    /** Omit it to let the browser keep the state. */
    checked?: boolean;
    /** Set by a field of `createForm()`. */
    '.checked'?: boolean;
    /** Shows the mixed state. */
    indeterminate?: boolean;
    /** Visible label. Used instead of the children. */
    label?: string;
}

@Component()
export class Checkbox extends Cossack<CheckboxProps> {
    render() {
        const { '.checked': bound, checked = bound, indeterminate = false, label, ...rest } = this.props;

        return html`
            <label class="cs-checkbox">
                <input
                    type="checkbox"
                    class="cs-checkbox__input"
                    .indeterminate=${indeterminate}
                    ...=${checked === undefined ? rest : { '.checked': live(checked), ...rest }}
                />
                ${label ?? this.children}
            </label>
        `;
    }
}

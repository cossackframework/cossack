import type { CheckControlAttributes } from "../native-attributes";
import { html, live } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type SwitchProps = CheckControlAttributes & {
    /** Omit it to let the browser keep the state. */
    checked?: boolean;
    /** Set by a field of `createForm()`. */
    '.checked'?: boolean;
}

@Component()
export class Switch extends Cossack<SwitchProps> {
    render() {
        const { '.checked': bound, checked = bound, ...rest } = this.props;

        return html`
            <label class="cs-switch">
                <input
                    type="checkbox"
                    role="switch"
                    class="cs-switch__input"
                    ...=${checked === undefined ? rest : { '.checked': live(checked), ...rest }}
                />
                <span class="cs-switch__track"></span>
                <span class="cs-switch__thumb"></span>
                ${this.children}
            </label>
        `;
    }
}

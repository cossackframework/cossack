import type { CheckControlAttributes } from "../native-attributes";
import { html, classMap, live } from "@cossackframework/renderer";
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

        const wrapperClasses = classMap({
            "cs-checkbox": true,
            "inline-flex items-center gap-2 text-sm text-foreground": true,
            "has-[>input:disabled]:opacity-50 has-[>input:disabled]:cursor-not-allowed": true,
        });

        return html`
            <label class=${wrapperClasses}>
                <input
                    type="checkbox"
                    class="cs-checkbox__input disabled:cursor-not-allowed size-4 shrink-0 rounded-[4px] border border-input shadow-xs accent-primary outline-none transition-[color,box-shadow] focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:border-ring"
                    .indeterminate=${indeterminate}
                    ...=${checked === undefined ? rest : { '.checked': live(checked), ...rest }}
                />
                ${label ?? this.children}
            </label>
        `;
    }
}

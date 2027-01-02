import type { SelectAttributes } from "../native-attributes";
import { html, component } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";
import { Icon } from "../icons/Icon";
import { AltArrowDownIcon as altArrowDownIcon } from "@cossackframework/solar-icons/alt-arrow-down";

export type NativeSelectProps = SelectAttributes & {
    /** Default: "default". */
    size?: "default" | "sm" | "lg";
    /** "error" shows a red border. */
    variant?: "default" | "error";
    /** Fits the content instead of the full width. */
    inline?: boolean;
}

@Component()
export class NativeSelect extends Cossack<NativeSelectProps> {
    render() {
        const { size = "default", variant = "default", inline = false, ...rest } = this.props;

        return html`
            <div class=${`cs-native-select${inline ? " cs-native-select--inline" : ""}`}>
                <select
                    class=${`cs-native-select__input cs-native-select--${variant}${size === "default" ? "" : ` cs-native-select--${size}`}`}
                    ...=${rest}
                >
                    ${this.children}
                </select>
                <span class="cs-native-select__icon">
                    ${component(Icon, { entry: altArrowDownIcon, size: 16 })}
                </span>
            </div>
        `;
    }
}

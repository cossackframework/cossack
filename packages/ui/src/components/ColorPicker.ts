import { html } from "@cossackframework/renderer";
import { Client, Component, Cossack } from "@cossackframework/core";

export type ColorPickerProps = {
    /** ID of the color input. */
    id?: string;
    /** Any CSS color. The picker starts from black when it is not a hex color. */
    value: string;
    /** Accessible name and tooltip. */
    label: string;
    disabled?: boolean;
    /** Classes of the swatch. Default: a 2rem square. */
    class?: string;
    onChange?(value: string): void;
};

const HEX = /^#[0-9a-f]{6}$/i;

@Component()
export class ColorPicker extends Cossack<ColorPickerProps> {
    @Client()
    private pick(event: Event) {
        this.props.onChange?.((event.target as HTMLInputElement).value);
    }

    render() {
        const { id, value = "", label, disabled = false } = this.props;
        return html`<span class=${`cs-color-picker ${this.props.class ?? ""}`}
            style=${`background: ${value || "transparent"}`} title=${label}>
            <input type="color" id=${id} class="cs-color-picker__input" .value=${HEX.test(value) ? value : "#000000"}
                aria-label=${label} ?disabled=${disabled} @input=${(event: Event) => this.pick(event)} />
        </span>`;
    }
}

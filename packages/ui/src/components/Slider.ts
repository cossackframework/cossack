import type { RangeAttributes } from "../native-attributes";
import { html, classMap, live } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type SliderProps = RangeAttributes & {
    value?: number;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    label?: string;
}

@Component()
export class Slider extends Cossack {
    declare props: SliderProps;

    render() {
        const {
            value = 0,
            min = 0,
            max = 100,
            step = 1,
            disabled = false,
            label,
            "aria-label": ariaLabel,
            ...rest
        } = this.props;

        if (![value, min, max, step].every(Number.isFinite) || max < min || step <= 0) {
            throw new Error('Slider requires finite values, max >= min and a positive step.');
        }

        const classes = classMap({
            "cs-slider": true,
            "w-full cursor-pointer": true,
            "disabled:opacity-50 disabled:cursor-not-allowed": true,
        });

        const style = "accent-color: var(--color-primary);";

        // Set min and max before the value, or the browser limits the value to the old range.
        return html`
            <input
                type="range"
                class=${classes}
                style=${style}
                min=${min}
                max=${max}
                step=${step}
                ?disabled=${disabled}
                aria-label=${label ?? ariaLabel}
                ...=${rest}
                .value=${live(value)}
            />
        `;
    }
}

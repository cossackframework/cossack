import { html, ifDefined } from '@cossackframework/renderer';
import { Cossack, Component } from '@cossackframework/core';
import type { GlobalAttributes } from '../native-attributes';

export type ProgressProps = Omit<GlobalAttributes<HTMLDivElement>,
    'role' | 'aria-label' | 'aria-labelledby' | 'aria-valuenow' | 'aria-valuemin' | 'aria-valuemax' | 'aria-valuetext' |
    'tabindex' | 'autofocus' | '?autofocus' | 'contenteditable'> & {
    /** Accessible name. */
    label: string;
    /** Omit it when the progress is unknown. */
    value?: number | null;
    /** Default: 100. */
    max?: number;
    /** Text of the value, such as "3 of 8 files". */
    valueText?: string;
    size?: 'sm' | 'md' | 'lg';
};

@Component()
export class Progress extends Cossack<ProgressProps> {
    render() {
        const { label, value, max = 100, valueText, size = 'md', ...rest } = this.props;
        if (typeof label !== 'string' || !label.trim()) throw new Error('Progress requires a nonempty label.');
        if (!Number.isFinite(max) || max <= 0) throw new Error('Progress max must be positive and finite.');
        if (value != null && !Number.isFinite(value)) throw new Error('Progress value must be finite, null or omitted.');
        if (!['sm', 'md', 'lg'].includes(size)) throw new Error('Progress size must be sm, md or lg.');
        if (valueText !== undefined && (typeof valueText !== 'string' || !valueText.trim())) throw new Error('Progress valueText must be nonempty when supplied.');
        const current = value == null ? undefined : Math.min(max, Math.max(0, value));
        return html`<div class=${`cs-progress cs-progress--${size}`} role="progressbar" aria-label=${label}
            aria-valuenow=${ifDefined(current)} aria-valuemin="0" aria-valuemax=${max}
            aria-valuetext=${ifDefined(valueText)} data-state=${current === undefined ? 'indeterminate' : 'determinate'} ...=${rest}>
            <div class="cs-progress__bar"
                style=${`width:${current === undefined ? 100 : current / max * 100}%`}></div>
        </div>`;
    }
}

import { html } from '@cossackframework/renderer';
import { Cossack, Component } from '@cossackframework/core';
import type { GlobalAttributes } from '../native-attributes';

type SeparatorAttributes<Element extends HTMLElement> = Omit<GlobalAttributes<Element>, 'role' | 'tabindex' | 'aria-hidden' | 'aria-orientation' | 'aria-valuenow' | 'aria-valuemin' | 'aria-valuemax'>;
export type SeparatorProps = { decorative?: boolean } & (
    { orientation?: 'horizontal' } & SeparatorAttributes<HTMLHRElement> |
    { orientation: 'vertical' } & SeparatorAttributes<HTMLDivElement>
);

@Component()
export class Separator extends Cossack<SeparatorProps> {
    render() {
        const { orientation = 'horizontal', decorative = false, ...rest } = this.props;
        if (!['horizontal', 'vertical'].includes(orientation)) throw new Error('Separator orientation must be horizontal or vertical.');
        if (orientation === 'horizontal') return html`<hr class="cs-separator" aria-hidden=${decorative ? 'true' : undefined} ...=${rest}>`;
        return html`<div class="cs-separator cs-separator--vertical" role=${decorative ? undefined : 'separator'} aria-orientation=${decorative ? undefined : 'vertical'} aria-hidden=${decorative ? 'true' : undefined} ...=${rest}></div>`;
    }
}

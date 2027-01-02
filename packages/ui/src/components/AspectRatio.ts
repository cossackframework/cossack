import { html } from '@cossackframework/renderer';
import { Cossack, Component } from '@cossackframework/core';
import type { GlobalAttributes } from '../native-attributes';

export type AspectRatioProps = GlobalAttributes<HTMLDivElement> & {
    /** Width divided by height. Default: 1. */
    ratio?: number;
};

@Component()
export class AspectRatio extends Cossack<AspectRatioProps> {
    render() {
        const { ratio = 1, ...rest } = this.props;
        if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) throw new Error('AspectRatio ratio must be a positive finite number.');
        return html`<div class="cs-aspect-ratio" ...=${rest}>
            <div class="cs-aspect-ratio__box" style=${`aspect-ratio:${ratio}`}>
                <div class="cs-aspect-ratio__content">${this.children}</div>
            </div>
        </div>`;
    }
}

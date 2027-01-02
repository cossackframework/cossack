import { html, PreventDefaultResult, preventDefault } from "@cossackframework/renderer";
import { Cossack, Component, ClientState } from "@cossackframework/core";

import type { ButtonAttributes, ControlEvent } from '../native-attributes';
import { ControlledValue } from '../native-attributes';

export type ToggleProps = Omit<ButtonAttributes, 'type' | 'role' | 'aria-pressed' | 'popovertarget' | 'popovertargetaction'> & {
    pressed?: boolean;
    defaultPressed?: boolean;
    size?: 'default' | 'sm' | 'lg' | 'icon';
    onPressedChange?: (pressed: boolean) => unknown;
};

const SIZES = ["default", "sm", "lg", "icon"];

@Component()
export class Toggle extends Cossack<ToggleProps> {
    @ClientState() private localPressed: boolean | undefined;
    private initialPressed?: boolean;
    private controlled = new ControlledValue<boolean>();
    private currentPressed() {
        this.initialPressed ??= !!this.props.defaultPressed;
        return this.props.pressed ?? this.localPressed ?? this.initialPressed;
    }
    render() {
        const { size = 'default', pressed: _pressed, defaultPressed: _default, onPressedChange: _change, '@click': supplied, ...rest } = this.props;
        if (!SIZES.includes(size)) throw new Error('Toggle size must be default, sm, lg or icon.');
        const pressed = this.currentPressed();
        const click: EventListener = event => {
            if (typeof supplied === 'function') supplied(event as ControlEvent<HTMLButtonElement, PointerEvent>);
            else if (supplied instanceof PreventDefaultResult) supplied.handler.call(event.currentTarget, event);
            if (event.defaultPrevented || (event.currentTarget as HTMLButtonElement).matches(':disabled')) return;
            const next = !this.controlled.base(this.props, this.currentPressed());
            if (this.props.pressed === undefined) this.localPressed = next;
            this.props.onPressedChange?.(this.controlled.emit(this.props, next));
        };

        return html`
            <button
                type="button"
                class=${`cs-toggle${size === "default" ? "" : ` cs-toggle--${size}`}`}
                aria-pressed=${pressed ? "true" : "false"}
                ...=${{ ...rest, '@click': supplied instanceof PreventDefaultResult ? preventDefault(click, { novalidate: supplied.novalidate }) : click }}
            >${this.children}</button>
        `;
    }
}

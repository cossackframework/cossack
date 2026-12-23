import type { InputAttributes } from "../native-attributes";
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type InputGroupProps = InputAttributes & {
    /** Content before the input, such as an icon or a unit. */
    prefix?: unknown;
    /** Content after the input, such as an icon or a button. */
    suffix?: unknown;
}

@Component()
export class InputGroup extends Cossack {
    declare props: InputGroupProps;

    render() {
        const { prefix, suffix, ...inputAttrs } = this.props;

        return html`
            <div class="cs-input-group flex items-center w-full rounded-md border bg-background shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px] has-[>input[aria-invalid=true]]:border-destructive has-[>input[aria-invalid=true]]:ring-destructive/20">
                ${prefix != null
                    ? html`<span class="cs-input-group__prefix inline-flex items-center pl-3 text-sm text-muted-foreground shrink-0 [&_svg]:size-4">${prefix}</span>`
                    : null}
                <input
                    class="cs-input-group__input flex-1 min-w-0 h-9 bg-transparent border-none outline-none focus-visible:outline-none focus-visible:ring-0 px-3 text-sm text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    ...=${inputAttrs}
                />
                ${suffix != null
                    ? html`<span class="cs-input-group__suffix inline-flex items-center pr-3 text-sm text-muted-foreground shrink-0 [&_svg]:size-4">${suffix}</span>`
                    : null}
            </div>
        `;
    }
}

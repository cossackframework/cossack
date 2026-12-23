import type { FormAttributes, ControlEvent } from "../native-attributes";
import { html } from "@cossackframework/renderer";
import { Cossack, Component, type FormBindingAttributes } from "@cossackframework/core";

export type FormProps = Omit<FormAttributes, "novalidate" | "?novalidate"> & {
    /** Usually a `@Server()` method. The page does not reload.
Without it, the browser sends the form to the page's post() method. */
    bindings?: FormBindingAttributes;
    submit?: (event: ControlEvent<HTMLFormElement, SubmitEvent>) => unknown;
    /** Defaults to true with `submit` or `bindings`, otherwise false. */
    novalidate?: boolean;
}

@Component()
export class Form extends Cossack {
    declare props: FormProps;

    private wrapSubmit(submit: (event: ControlEvent<HTMLFormElement, SubmitEvent>) => unknown) {
        return (event: ControlEvent<HTMLFormElement, SubmitEvent>) => {
            event.preventDefault();
            submit(event);
        };
    }

    render() {
        const { submit, bindings, novalidate, ...attributes } = this.props;
        if (bindings && submit) throw new TypeError('[Cossack] Form accepts either typed bindings or submit, not both.');
        // Another @submit listener here is silently lost, so throw.
        if ((submit || bindings) && attributes['@submit'] !== undefined) throw new TypeError('[Cossack] Form accepts either a native @submit or submit/bindings, not both.');
        if (bindings && attributes['@reset'] !== undefined) throw new TypeError('[Cossack] Form accepts either a native @reset or bindings, not both.');
        const rest: FormAttributes = { ...bindings, ...attributes };
        if (bindings) {
            rest['@submit'] = bindings['@submit'];
            rest['@reset'] = bindings['@reset'];
            rest['aria-busy'] = bindings['aria-busy'];
        }

        const wantsNovalidate = novalidate ?? (submit !== undefined || bindings !== undefined);

        if (submit) {
            rest["@submit"] = this.wrapSubmit(submit);
        }
        if (wantsNovalidate) {
            rest["novalidate"] = true;
        } else {
            delete rest["novalidate"];
        }

        return html`
            <form ...=${rest}>
                ${this.children}
            </form>
        `;
    }
}

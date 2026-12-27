import type { FormAttributes, ControlEvent } from "../native-attributes";
import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

export type FormProps = Omit<FormAttributes, "novalidate" | "?novalidate"> & {
    /** Usually a `@Server()` method. The page does not reload.
Without it, the browser sends the form to the page's post() method. */
    submit?: (event: ControlEvent<HTMLFormElement, SubmitEvent>) => unknown;
    /** Defaults to true with `submit`, otherwise false. */
    novalidate?: boolean;
}

@Component()
export class Form extends Cossack<FormProps> {
    private wrapSubmit(submit: (event: ControlEvent<HTMLFormElement, SubmitEvent>) => unknown) {
        return (event: ControlEvent<HTMLFormElement, SubmitEvent>) => {
            event.preventDefault();
            submit(event);
        };
    }

    render() {
        const { submit, novalidate, ...attributes } = this.props;
        // Another @submit listener here is silently lost, so throw.
        if (submit && attributes['@submit'] !== undefined) throw new TypeError('[Cossack] Form accepts either a native @submit or submit, not both.');
        const rest: FormAttributes = { ...attributes };

        const wantsNovalidate = novalidate ?? submit !== undefined;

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

import type { GlobalAttributes, QuoteAttributes, OrderedListAttributes } from "../native-attributes";
import { html, IfDefinedResult } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

type TextAttributes<Element extends HTMLElement> = GlobalAttributes<Element> & {
    cite?: never; start?: never; reversed?: never; '?reversed'?: never; type?: never;
};
export type TypographyProps =
    | (TextAttributes<HTMLParagraphElement> & { variant?: 'p' | 'lead' | 'muted' })
    | (TextAttributes<HTMLHeadingElement> & { variant: 'h1' | 'h2' | 'h3' | 'h4' })
    | (QuoteAttributes & { variant: 'blockquote'; start?: never; reversed?: never; '?reversed'?: never; type?: never })
    | (OrderedListAttributes & { variant: 'ol'; cite?: never })
    | (TextAttributes<HTMLUListElement> & { variant: 'ul' })
    | (TextAttributes<HTMLElement> & { variant: 'code' | 'kbd' | 'small' });

const LIST_STYLES: Record<string, string> = { a: 'lower-alpha', A: 'upper-alpha', i: 'lower-roman', I: 'upper-roman' };

const TAGS: Record<NonNullable<TypographyProps["variant"]>, string> = {
    h1: "h1",
    h2: "h2",
    h3: "h3",
    h4: "h4",
    p: "p",
    lead: "p",
    small: "small",
    muted: "p",
    blockquote: "blockquote",
    code: "code",
    kbd: "kbd",
    ul: "ul",
    ol: "ol",
};

@Component()
export class Typography extends Cossack<TypographyProps> {
    render() {
        const { variant = "p", ...rest } = this.props;
        if (!Object.hasOwn(TAGS, variant)) throw new Error('Typography requires a supported variant.');
        const tag = TAGS[variant];
        const rawListType = 'type' in rest ? rest.type : undefined;
        const listType = rawListType instanceof IfDefinedResult ? rawListType.value : rawListType;
        const listStyle = variant === 'ol' && typeof listType === 'string' && Object.hasOwn(LIST_STYLES, listType) ? ` cs-typography--${LIST_STYLES[listType]}` : '';
        const classes = `cs-typography cs-typography--${variant}${listStyle}`;

        switch (tag) {
            case "h1":
                return html`<h1 class=${classes} ...=${rest}>${this.children}</h1>`;
            case "h2":
                return html`<h2 class=${classes} ...=${rest}>${this.children}</h2>`;
            case "h3":
                return html`<h3 class=${classes} ...=${rest}>${this.children}</h3>`;
            case "h4":
                return html`<h4 class=${classes} ...=${rest}>${this.children}</h4>`;
            case "blockquote":
                return html`<blockquote class=${classes} ...=${rest}>${this.children}</blockquote>`;
            case "code":
                return html`<code class=${classes} ...=${rest}>${this.children}</code>`;
            case "kbd":
                return html`<kbd class=${classes} ...=${rest}>${this.children}</kbd>`;
            case "small":
                return html`<small class=${classes} ...=${rest}>${this.children}</small>`;
            case "ul":
                return html`<ul class=${classes} ...=${rest}>${this.children}</ul>`;
            case "ol":
                return html`<ol class=${classes} ...=${rest}>${this.children}</ol>`;
            default:
                return html`<p class=${classes} ...=${rest}>${this.children}</p>`;
        }
    }
}

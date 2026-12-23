import { forEachHtmlToken, RAW_TEXT_TAGS, type HtmlAttribute, type HtmlToken } from './template-analysis';

type StartTag = Extract<HtmlToken, { type: 'start-tag' }>;

const VOID_ELEMENTS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

// Without `<template>` and `<noscript>`, because their content can render.
const HEAD_ELEMENTS = new Set(['base', 'basefont', 'bgsound', 'link', 'meta', 'noframes', 'script', 'style', 'title']);

const PREFORMATTED = new Set(['pre', 'listing', 'xmp', 'plaintext']);
const RAW_PREFORMATTED = new Set(['xmp', 'plaintext']);

const PRESERVING_WHITE_SPACE = new Set(['pre', 'pre-wrap', 'break-spaces', 'preserve', 'preserve-spaces']);
const PRESERVING_UTILITIES = new Set(['whitespace-pre', 'whitespace-pre-wrap', 'whitespace-break-spaces']);

const UNQUOTED_VALUE = /^[a-zA-Z0-9_.-]+$/;

// Conditional comments and hydration markers.
const KEPT_COMMENT = /^<!--(?:\[if\s|\/?CRP|CSA-[SE])/;

// Without the comment, the text around it could become a tag or an entity.
const joinIsUnsafe = (textBefore: string): boolean => /(?:<|&[a-zA-Z0-9#]*)$/.test(textBefore);

const isDefaultType = (tag: string, value: string): boolean => {
    const type = value.toLowerCase();
    return tag === 'script' ? type === 'text/javascript' : (tag === 'style' || tag === 'link') && type === 'text/css';
};

// CSS keeps form feeds and no-break spaces, so they stay.
const collapseWhitespace = (text: string): string => {
    let out = '';
    let copied = 0;
    for (let i = 0; i < text.length;) {
        const code = text.charCodeAt(i);
        if (code !== 32 && code !== 9 && code !== 10 && code !== 13) {
            i++;
            continue;
        }
        let end = i;
        let lineBreak = false;
        for (; end < text.length; end++) {
            const next = text.charCodeAt(end);
            if (next === 10 || next === 13) lineBreak = true;
            else if (next !== 32 && next !== 9) break;
        }
        if (end - i > 1 || code === 9 || code === 13) {
            out += text.slice(copied, i) + (lineBreak ? '\n' : ' ');
            copied = end;
        }
        i = end;
    }
    return copied === 0 ? text : out + text.slice(copied);
};
const LEADING_PARSER_WHITESPACE = /^[ \t\n\f\r]+/;

const preservesWhitespace = (html: string, attributes: readonly HtmlAttribute[]): boolean => {
    for (const attr of attributes) {
        if (attr.valueStart < 0) continue;
        const name = attr.name.toLowerCase();
        if (name !== 'style' && name !== 'class') continue;
        const value = html.slice(attr.valueStart, attr.valueEnd).toLowerCase();
        if (name === 'style') {
            if (!value.includes('white-space')) continue;
            for (const [, declared] of value.matchAll(/(?:^|;)\s*white-space(?:-collapse)?\s*:([^;]*)/g)) {
                if (declared.replace('!important', '').trim().split(/\s+/).some((v) => PRESERVING_WHITE_SPACE.has(v))) return true;
            }
        } else if (value.includes('whitespace-')) {
            if (value.split(/[ \t\n\f\r]+/).some((token) => PRESERVING_UTILITIES.has(token.slice(token.lastIndexOf(':') + 1).replace(/^!/, '')))) return true;
        }
    }
    return false;
};

const enum Phase { BeforeHtml, BeforeHead, InHead, AfterHead, Body }

/** Keeps spaces in `<pre>`, inline styles and Tailwind classes. It cannot see stylesheets. */
export function minifyHtml(html: string): string {
    let out = '';
    let text = '';
    let phase = Phase.BeforeHtml;
    let verbatim: { name: string; depth: number; raw: boolean } | null = null;

    const flushText = () => {
        if (!text) return;
        if (phase !== Phase.Body) {
            text = text.replace(LEADING_PARSER_WHITESPACE, '');
            if (text) phase = Phase.Body;
        }
        out += collapseWhitespace(text);
        text = '';
    };

    const startTagPhase = (name: string) => {
        switch (phase) {
            case Phase.BeforeHtml:
            case Phase.BeforeHead:
                if (name === 'html') phase = Phase.BeforeHead;
                else phase = name === 'head' || HEAD_ELEMENTS.has(name) ? Phase.InHead : Phase.Body;
                break;
            case Phase.InHead:
            case Phase.AfterHead:
                if (name !== 'html' && name !== 'head' && !HEAD_ELEMENTS.has(name)) phase = Phase.Body;
                break;
        }
    };

    const attribute = (tag: string, attr: HtmlAttribute, beforeSlash: boolean): string => {
        if (attr.valueStart < 0) return ` ${attr.name}`;
        let value = html.slice(attr.valueStart, attr.valueEnd);
        const name = attr.name.toLowerCase();
        if (name === 'type' && isDefaultType(tag, value)) return '';
        if (name === 'class') value = value.replace(/[ \t\n\f\r]+/g, ' ').replace(/^ | $/g, '');
        // An unquoted value would include the `/`.
        if (!beforeSlash && (!attr.quote || UNQUOTED_VALUE.test(value))) return ` ${attr.name}=${value}`;
        if (attr.quote) return ` ${attr.name}=${attr.quote}${value}${attr.quote}`;
        return ` ${attr.name}="${value.replace(/"/g, '&quot;')}"`;
    };

    const startTagAsWritten = (token: StartTag): string => {
        const type = token.attributes.find((attr) => attr.name.toLowerCase() === 'type' && attr.valueStart >= 0 &&
            isDefaultType(token.name, html.slice(attr.valueStart, attr.valueEnd)));
        if (!type) return html.slice(token.start, token.end);
        let start = type.nameStart;
        while (start > token.nameEnd && /[ \t\n\f\r]/.test(html[start - 1])) start--;
        const end = type.valueEnd + (type.quote ? 1 : 0);
        return html.slice(token.start, start) + html.slice(end, token.end);
    };

    const startTag = (token: StartTag): string => {
        if (!token.closed || token.attributes.some((attr) => attr.name.startsWith('='))) {
            return html.slice(token.start, token.end);
        }
        const { name, attributes } = token;
        const slash = token.selfClosing && !VOID_ELEMENTS.has(name);
        let tag = html.slice(token.start, token.nameEnd);
        attributes.forEach((attr, index) => {
            tag += attribute(name, attr, slash && index === attributes.length - 1);
        });
        return tag + (slash ? '/>' : '>');
    };

    forEachHtmlToken(html, (token: HtmlToken) => {
        if (verbatim) {
            out += html.slice(token.start, token.end);
            if (token.type === 'end-tag' && token.name === verbatim.name && verbatim.name !== 'plaintext') {
                if (verbatim.raw || --verbatim.depth === 0) verbatim = null;
            } else if (token.type === 'start-tag' && token.name === verbatim.name && !verbatim.raw) {
                verbatim.depth++;
            }
            return;
        }
        switch (token.type) {
            case 'text':
                text += html.slice(token.start, token.end);
                break;
            case 'comment':
                if (KEPT_COMMENT.test(html.slice(token.start, token.end)) || joinIsUnsafe(text)) {
                    flushText();
                    out += html.slice(token.start, token.end);
                }
                break;
            case 'start-tag': {
                flushText();
                startTagPhase(token.name);
                const { name } = token;
                const preserving = !VOID_ELEMENTS.has(name) && (PREFORMATTED.has(name) || preservesWhitespace(html, token.attributes));
                out += preserving || RAW_TEXT_TAGS.has(name) ? startTagAsWritten(token) : startTag(token);
                if (preserving) verbatim = { name, depth: 1, raw: RAW_PREFORMATTED.has(name) };
                break;
            }
            case 'end-tag':
                flushText();
                if (phase === Phase.InHead && token.name === 'head') phase = Phase.AfterHead;
                else if (phase !== Phase.Body && !HEAD_ELEMENTS.has(token.name)) phase = Phase.Body;
                out += `${html.slice(token.start, token.nameEnd)}>`;
                break;
            case 'raw-text':
            case 'other':
                flushText();
                out += html.slice(token.start, token.end);
                break;
        }
    });
    flushText();
    return out;
}

import { isAlphaCode, opensRawText, RAW_TEXT_TAGS, readHtmlToken, type HtmlAttribute, type HtmlToken } from './template-analysis';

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
const isKeptComment = (html: string, start: number): boolean =>
    html.startsWith('CSA-', start + 4) ? /[SE]/.test(html[start + 8]!)
        : html.startsWith('CRP', start + 4) || html.startsWith('/CRP', start + 4) || /^\[if\s/.test(html.slice(start + 4, start + 8));

// Without the comment, the text around it could become a tag or an entity.
const joinIsUnsafe = (textBefore: string): boolean => /(?:<|&[a-zA-Z0-9#]*)$/.test(textBefore);

const isDefaultType = (tag: string, value: string): boolean => {
    const type = value.toLowerCase();
    return tag === 'script' ? type === 'text/javascript' : (tag === 'style' || tag === 'link') && type === 'text/css';
};

const isParserWhitespace = (code: number): boolean => code === 32 || (code <= 13 && code >= 9 && code !== 11);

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

const COPIED_AS_WRITTEN = new Set([...RAW_TEXT_TAGS, ...PREFORMATTED]);

const simplePart = { html: '', end: 0 };

/**
 * Minifies text, tags without attributes and hydration markers, up to the first part that is something else.
 * They are most of a page, and this loop makes no objects for them.
 */
const minifySimplePart = (html: string, start: number): typeof simplePart => {
    let out = '';
    let copied = start;
    let i = start;
    while (i < html.length) {
        const open = html.indexOf('<', i);
        if (open < 0) break;
        const next = html.charCodeAt(open + 1);
        let end = open + 1;
        if (next === 33) {
            if (!html.startsWith('<!--', open) || !isKeptComment(html, open)) break;
            end = html.indexOf('-->', open + 4) + 3;
            if (end < 3) break;
        } else {
            const nameStart = next === 47 ? open + 2 : open + 1;
            if (!isAlphaCode(html.charCodeAt(nameStart))) break;
            end = nameStart + 1;
            for (let code = html.charCodeAt(end); isAlphaCode(code) || (code >= 48 && code <= 57) || code === 45; code = html.charCodeAt(end)) end++;
            if (html.charCodeAt(end) !== 62) break;
            // No shorter name is in the set.
            if (next !== 47 && end - nameStart > 2 && COPIED_AS_WRITTEN.has(html.slice(nameStart, end).toLowerCase())) break;
            end++;
        }
        while (i < open) {
            const code = html.charCodeAt(i++);
            if (code !== 32 && code !== 9 && code !== 10 && code !== 13) continue;
            const run = i - 1;
            let lineBreak = code === 10 || code === 13;
            for (; i < open; i++) {
                const following = html.charCodeAt(i);
                if (following === 10 || following === 13) lineBreak = true;
                else if (following !== 32 && following !== 9) break;
            }
            if (code === (lineBreak ? 10 : 32)) {
                if (i === run + 1) continue;
                out += html.slice(copied, run + 1);
            } else {
                out += html.slice(copied, run) + (lineBreak ? '\n' : ' ');
            }
            copied = i;
        }
        i = end;
    }
    simplePart.html = copied < i ? out + html.slice(copied, i) : out;
    simplePart.end = i;
    return simplePart;
};

const enum Phase { BeforeHtml, BeforeHead, InHead, AfterHead, Body }

/** Keeps spaces in `<pre>`, inline styles and Tailwind classes. It cannot see stylesheets. @internal */
export function minifyHtml(html: string): string {
    let out = '';
    // The part of `html` that goes to the output as it is, and is not in `out` yet.
    let keptStart = 0;
    let keptEnd = 0;
    // The text since the last tag: one part of `html`, or a string when a removed comment was in it.
    let textStart = 0;
    let textEnd = 0;
    let joinedText = '';
    let phase = Phase.BeforeHtml as Phase;
    let verbatim: { name: string; depth: number; raw: boolean } | null = null;

    const keep = (start: number, end: number) => {
        if (start !== keptEnd) {
            out += html.slice(keptStart, keptEnd);
            keptStart = start;
        }
        keptEnd = end;
    };

    const write = (text: string) => {
        out += html.slice(keptStart, keptEnd) + text;
        keptStart = keptEnd = 0;
    };

    // CSS keeps form feeds and no-break spaces, so they stay.
    const writeCollapsed = (source: string, start: number, end: number) => {
        const put = source === html ? keep : (from: number, to: number) => write(source.slice(from, to));
        let copied = start;
        for (let i = start; i < end;) {
            const code = source.charCodeAt(i);
            if (code !== 32 && code !== 9 && code !== 10 && code !== 13) {
                i++;
                continue;
            }
            let runEnd = i;
            let lineBreak = false;
            for (; runEnd < end; runEnd++) {
                const next = source.charCodeAt(runEnd);
                if (next === 10 || next === 13) lineBreak = true;
                else if (next !== 32 && next !== 9) break;
            }
            if (runEnd - i > 1 || code === 9 || code === 13) {
                const first = code === (lineBreak ? 10 : 32);
                if (first || i > copied) put(copied, first ? i + 1 : i);
                if (!first) write(lineBreak ? '\n' : ' ');
                copied = runEnd;
            }
            i = runEnd;
        }
        if (end > copied) put(copied, end);
    };

    const flushText = () => {
        if (textStart === textEnd && !joinedText) return;
        const source = joinedText || html;
        let start = joinedText ? 0 : textStart;
        const end = joinedText ? joinedText.length : textEnd;
        textStart = textEnd = 0;
        joinedText = '';
        if (phase !== Phase.Body) {
            while (start < end && isParserWhitespace(source.charCodeAt(start))) start++;
            if (start === end) return;
            phase = Phase.Body;
        }
        writeCollapsed(source, start, end);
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

    const visit = (token: HtmlToken) => {
        if (verbatim) {
            keep(token.start, token.end);
            if (token.type === 'end-tag' && token.name === verbatim.name && verbatim.name !== 'plaintext') {
                if (verbatim.raw || --verbatim.depth === 0) verbatim = null;
            } else if (token.type === 'start-tag' && token.name === verbatim.name && !verbatim.raw) {
                verbatim.depth++;
            }
            return;
        }
        switch (token.type) {
            case 'text':
                if (joinedText) joinedText += html.slice(token.start, token.end);
                else if (textStart === textEnd) [textStart, textEnd] = [token.start, token.end];
                else joinedText = html.slice(textStart, textEnd) + html.slice(token.start, token.end);
                break;
            case 'comment':
                if (isKeptComment(html, token.start) || joinIsUnsafe(joinedText || html.slice(textStart, textEnd))) {
                    flushText();
                    keep(token.start, token.end);
                }
                break;
            case 'start-tag': {
                flushText();
                startTagPhase(token.name);
                const { name } = token;
                const preserving = !VOID_ELEMENTS.has(name) && (PREFORMATTED.has(name) || preservesWhitespace(html, token.attributes));
                if (token.attributes.length === 0 && !token.selfClosing && token.end === token.nameEnd + 1) keep(token.start, token.end);
                else write(preserving || RAW_TEXT_TAGS.has(name) ? startTagAsWritten(token) : startTag(token));
                if (preserving) verbatim = { name, depth: 1, raw: RAW_PREFORMATTED.has(name) };
                break;
            }
            case 'end-tag':
                flushText();
                if (phase === Phase.InHead && token.name === 'head') phase = Phase.AfterHead;
                else if (phase !== Phase.Body && !HEAD_ELEMENTS.has(token.name)) phase = Phase.Body;
                if (token.end === token.nameEnd + 1) keep(token.start, token.end);
                else write(`${html.slice(token.start, token.nameEnd)}>`);
                break;
            case 'raw-text':
            case 'other':
                flushText();
                keep(token.start, token.end);
                break;
        }
    };

    let rawTextTag = '';
    for (let start = 0; start < html.length;) {
        if (phase === Phase.Body && !verbatim && !rawTextTag && textStart === textEnd && !joinedText) {
            const simple = minifySimplePart(html, start);
            if (simple.end > start) {
                write(simple.html);
                start = simple.end;
                continue;
            }
        }
        const token = readHtmlToken(html, start, rawTextTag);
        visit(token);
        rawTextTag = opensRawText(token);
        start = token.end;
    }
    flushText();
    return out + html.slice(keptStart, keptEnd);
}

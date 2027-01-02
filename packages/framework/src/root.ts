import { HeadTag } from '@cossackframework/core';
import { __stringifyWire, isStyleTag } from '@cossackframework/core/internal';
import { escapeHtml } from '@cossackframework/renderer';
import { minifyHtml, renderComponentStyles, type ComponentStyle } from '@cossackframework/renderer/server';

export interface TemplateHelpers {
    cossackScripts: () => string;
    cossackBody: () => string;
    /** The nonce of the request's Content Security Policy, or an empty string. */
    cossackNonce: string;
}

/** @internal */
export const STATE_ELEMENT_ID = 'cossack-state';

/** The name of the client entry changes with every file that it imports, also with the files that it loads later. @internal */
export function clientBuild(manifest: Record<string, any> | undefined): string | undefined {
    const entry = manifest?.['src/client/entry-client.ts'];
    return entry?.file ? [entry.file, ...(entry.css ?? [])].join(',') : undefined;
}

/** JSON.stringify does not escape `</script>`, which ends the script element. @internal */
export const serializeInitialState = (state: unknown): string =>
    __stringifyWire(state)
        .replace(/[<>&\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);

type RenderRootProps = {
    body: string;
    initialState?: Record<string, any>;
    /** Set to false to leave out the client entry and the state. */
    hydrate?: boolean;
    manifest: Record<string, any>;
    headTags?: HeadTag[];
    componentStyles?: readonly ComponentStyle[];
    inlineCss?: string;
    modulePreloads?: string[];
    htmlTemplate?: string | ((helpers: TemplateHelpers) => string);
    lang?: string;
    localePreloadHref?: string;
    nonce?: string;
}

const renderTag = (tag: HeadTag, nonce?: string) => {
    const attributes = { ...(nonce && tag.tag === 'script' ? { nonce } : {}), ...tag.attributes, 'data-cossack': '' };
    const attrs = Object.entries(attributes)
        .map(([key, value]) => {
            if (value === undefined) return '';
            if (typeof value === 'boolean') {
                return value ? key : '';
            }
            return `${key}="${escapeHtml(String(value))}"`;
        })
        .filter(Boolean)
        .join(' ');

    if (['meta', 'link', 'base'].includes(tag.tag)) {
        return `<${tag.tag} ${attrs}>`;
    }
    const children = tag.children ? renderTagChildren(tag) : '';
    return `<${tag.tag} ${attrs}>${children}</${tag.tag}>`;
};

/** Browsers do not decode entities in `<script>` and `<style>`, so HTML escaping breaks the code. */
const renderTagChildren = (tag: HeadTag): string => {
    const children = String(tag.children);
    if (tag.tag === 'script') {
        const type = String(tag.attributes?.type ?? '').toLowerCase();
        if (type.includes('json')) return children.replace(/</g, '\\u003c');
        return escapeRawScript(children);
    }
    if (tag.tag === 'style') return escapeRawStyle(children);
    return escapeHtml(children);
};

/** @internal */
export const escapeRawScript = (text: string): string =>
    text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '\\x3C!--');

/** @internal */
export const escapeRawStyle = (text: string): string =>
    text.replace(/<\/(style)/gi, '<\\/$1');

/** @internal */
export const renderRoot = (props: RenderRootProps) => {
    // The SSG build has no import.meta.env.DEV. Only a production build has a manifest.
    const entry = props.manifest?.['src/client/entry-client.ts'];
    const isDev = !entry;
    const clientScript = isDev
        ? '/src/client/entry-client.ts'
        : `/${entry.file}`;

    const css = isDev
        ? '/src/style.css'
        : entry.css?.[0] ? `/${entry.css[0]}` : undefined;

    const build = isDev ? undefined : clientBuild(props.manifest);

    const nonce = props.nonce ? ` nonce="${escapeHtml(props.nonce)}"` : '';

    // A Content Security Policy does not block a data block, so static pages need no nonce.
    const initialStateScript = props.initialState && props.hydrate !== false
        ? `<script type="application/json" ${build ? `data-build="${escapeHtml(build)}" ` : ''}id="${STATE_ELEMENT_ID}">${serializeInitialState(props.initialState)}</script>`
        : '';

    const renderTags = (tags: HeadTag[]) => tags.map(tag => renderTag(tag, props.nonce)).join('\n');
    const headTagsHtml = renderTags((props.headTags || []).filter(tag => !isStyleTag(tag)));

    let cssHtml = '';
    if (isDev) {
        cssHtml = `<link rel="stylesheet" href="${escapeHtml(css!)}">`;
    } else if (css) {
        // A policy with a nonce blocks the `onload` attribute.
        cssHtml = props.inlineCss && !nonce
            ? `<style>${escapeRawStyle(props.inlineCss)}</style><link rel="stylesheet" href="${escapeHtml(css)}" media="print" onload="this.media='all'"><noscript><link rel="stylesheet" href="${escapeHtml(css)}"></noscript>`
            : `<link rel="stylesheet" href="${escapeHtml(css)}">`;
    }

    // After the application CSS, so component rules win a tie.
    const componentStylesHtml = [renderComponentStyles(props.componentStyles ?? []), renderTags((props.headTags || []).filter(isStyleTag))]
        .filter(Boolean).join('\n');

    const modulePreloadHtml = (props.modulePreloads || [])
        .map(href => `<link rel="modulepreload" href="${escapeHtml(href)}">`)
        .join('\n');

    const localePreloadHtml = props.localePreloadHref
        ? `<link rel="modulepreload" href="${escapeHtml(props.localePreloadHref)}">`
        : '';

    const cossackScripts = () => props.hydrate === false
        ? `${headTagsHtml}\n${cssHtml}\n${componentStylesHtml}${isDev ? `\n<script type="module"${nonce} src="/@vite/client"></script>` : ''}`
        : `${headTagsHtml}\n${cssHtml}\n${componentStylesHtml}\n${initialStateScript}\n${modulePreloadHtml}\n${localePreloadHtml}\n<script type="module"${nonce} src="${escapeHtml(clientScript)}"></script>`;

    const cossackBody = () => `<div id="root">${props.body}</div>`;

    const langAttr = escapeHtml(props.lang || 'en');

    let raw: string;

    if (typeof props.htmlTemplate === 'function') {
        raw = props.htmlTemplate({ cossackScripts, cossackBody, cossackNonce: props.nonce ?? '' });
    } else if (typeof props.htmlTemplate === 'string') {
        // Function replacers, because a string replacement expands `$&`.
        const values: Record<string, () => string> = {
            cossackScripts, cossackBody, cossackLang: () => langAttr, cossackNonce: () => escapeHtml(props.nonce ?? ''),
        };
        const used = new Set<string>();
        raw = props.htmlTemplate.replace(/\{\{ (cossackScripts|cossackBody|cossackLang|cossackNonce) \}\}/g, (match, name: string) => {
            if (name !== 'cossackNonce' && used.has(name)) return match;
            used.add(name);
            return values[name]!();
        });
    } else {
        raw = `<!DOCTYPE html>
        <html lang="${langAttr}">
            <head>
                <meta charset="utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <link rel="icon" type="image/png" href="/favicon-96x96.png" sizes="96x96" />
                <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
                <link rel="shortcut icon" href="/favicon.ico" />
                <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
                <link rel="manifest" href="/site.webmanifest" />
                ${cossackScripts()}
            </head>
            <body class="antialiased">
                ${cossackBody()}
            </body>
        </html>
    `;
    }

    if (!isDev) {
        return minifyHtml(raw);
    }
    return raw;
}

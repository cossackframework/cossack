import { describe, it, expect } from 'vitest';
import { renderRoot, serializeInitialState } from '../src/root';

const props = {
    body: '<p>Hello</p>',
    initialState: { message: 'hello' },
    manifest: {},
    headTags: [{ tag: 'title', children: 'Test' }],
    modulePreloads: ['/chunk.js'],
};

describe('renderRoot', () => {
    it('writes the stylesheets of head() after the application CSS, as the browser places them', () => {
        const out = renderRoot({ ...props, headTags: [
            { tag: 'link', attributes: { rel: 'stylesheet', href: '/theme.css' } },
            { tag: 'meta', attributes: { name: 'description', content: 'about' } },
        ] });
        const at = ['content="about"', '/src/style.css', '/theme.css'].map(text => out.indexOf(text));
        expect(at.every(index => index > 0)).toBe(true);
        expect(at).toEqual([...at].sort((a, b) => a - b));
    });

    it('emits head() script and style children as raw text, neutralising only closing sequences', () => {
        const out = renderRoot({ ...props, headTags: [
            { tag: 'script', children: 'if (a && b < c) { x("</script><img src=x>"); y("<!--"); }' },
            { tag: 'script', attributes: { type: 'application/ld+json' }, children: '{"name":"A & B </script> <!--"}' },
            { tag: 'style', children: 'a > b { content: "&"; } </STYLE><script>' },
            { tag: 'title', children: 'A & B' },
        ] });
        expect(out).toContain(String.raw`if (a && b < c) { x("<\/script><img src=x>"); y("\x3C!--"); }`);
        expect(out).not.toMatch(/&amp;&amp;/);
        expect(out).toContain('{"name":"A & B \\u003c/script> \\u003c!--"}');
        expect(JSON.parse(/ld\+json" data-cossack="">(.*?)<\/script>/.exec(out)![1])).toEqual({ name: 'A & B </script> <!--' });
        expect(out).toContain(String.raw`a > b { content: "&"; } <\/STYLE><script>`);
        expect(out).toContain('<title data-cossack="">A &amp; B</title>');
        expect(out.match(/<\/script>/gi)?.length).toBe(4);
        expect(out.match(/<\/style>/gi)?.length).toBe(1);
    });

    it('renders the real default template, state, styles and scripts', () => {
        const out = renderRoot(props);
        expect(out).toContain('<!DOCTYPE html>');
        expect(out).toContain('<html lang="en">');
        expect(out).toContain('<div id="root"><p>Hello</p></div>');
        expect(out).toContain('<script type="module" src="/src/client/entry-client.ts"></script>');
        expect(out).toContain('<title data-cossack="">Test</title>');
        expect(out).toContain('<link rel="stylesheet" href="/src/style.css">');
        expect(out).toContain('id="cossack-state">{"message":"hello"}');
        expect(out).toContain('<link rel="modulepreload" href="/chunk.js">');
    });

    it('puts the nonce on scripts and keeps the state as data', () => {
        const manifest = { 'src/client/entry-client.ts': { file: 'assets/entry.js', css: ['assets/style.css'] } };
        const out = renderRoot({ body: 'x', initialState: { a: 1 }, manifest, inlineCss: 'a{}', nonce: 'abc"',
            headTags: [{ tag: 'script', children: 'one()' }],
            htmlTemplate: '<head><script nonce="{{ cossackNonce }}">two()</script><script nonce="{{ cossackNonce }}">three()</script>{{ cossackScripts }}</head><body>{{ cossackBody }}</body>' });
        const scripts = out.match(/<script[^>]*>/g)!;
        expect(scripts).toHaveLength(5);
        for (const tag of scripts) expect(tag.includes('nonce="abc&quot;"')).toBe(!tag.includes('application/json'));
        expect(out).not.toContain('onload');
        expect(renderRoot({ body: 'x', manifest, htmlTemplate: '<script nonce="{{ cossackNonce }}"></script>{{ cossackScripts }}' })).not.toContain('{{');
    });

    it('emits one component style per scope after the application CSS, in first-use order', () => {
        const out = renderRoot({ ...props, componentStyles: [
            { scopeId: 'cfirst', cssText: '.a[data-cossack-scope="cfirst"]{color:red}' },
            { scopeId: 'csecond', cssText: '.b::after{content:"</style>"}' },
        ] });
        const head = out.slice(0, out.indexOf('</head>'));
        const first = head.indexOf('<style data-cossack-style="cfirst">.a[data-cossack-scope="cfirst"]{color:red}</style>');
        const second = head.indexOf(String.raw`<style data-cossack-style="csecond">.b::after{content:"<\/style>"}</style>`);
        expect(head.indexOf('<link rel="stylesheet" href="/src/style.css">')).toBeLessThan(first);
        expect(first).toBeGreaterThan(-1);
        expect(second).toBeGreaterThan(first);
        expect(out.slice(out.indexOf('<body'))).not.toContain('data-cossack-style');
    });

    it('passes real helpers to a function template', () => {
        const out = renderRoot({
            ...props,
            htmlTemplate: ({ cossackScripts, cossackBody }) =>
                `<html lang="ar" dir="rtl"><head>${cossackScripts()}</head><body class="custom">${cossackBody()}</body></html>`,
        });
        expect(out).toContain('<html lang="ar" dir="rtl">');
        expect(out).toContain('<body class="custom"><div id="root"><p>Hello</p></div>');
        expect(out).toContain('id="cossack-state">');
    });

    it('replaces string template placeholders including the locale', () => {
        const out = renderRoot({
            ...props, lang: 'fr',
            htmlTemplate: '<html lang="{{ cossackLang }}"><head>{{ cossackScripts }}</head><body>{{ cossackBody }}</body></html>',
        });
        expect(out).toContain('<html lang="fr">');
        expect(out).toContain('<div id="root"><p>Hello</p></div>');
        expect(out).toContain('type="module"');
        expect(out).not.toContain('{{');
    });

    it('inserts string template values literally without replacement patterns', () => {
        const message = "$' $& $$ $` {{ cossackBody }}";
        const out = renderRoot({
            ...props, initialState: { message }, body: '<p>$& $$</p>',
            htmlTemplate: '<html lang="{{ cossackLang }}"><head>{{ cossackScripts }}</head><body>{{ cossackBody }}</body></html>',
        });
        const json = out.match(/id="cossack-state">(.*?)<\/script>/s)?.[1];
        expect(json && JSON.parse(json.trim().replace(/;$/, '')).message).toBe(message);
        expect(out).toContain('<div id="root"><p>$& $$</p></div>');
        expect(out.split('<div id="root">')).toHaveLength(2);
    });

    it('escapes metadata values so they cannot inject tags or attributes', () => {
        const value = '\"><script>alert(1)</script><meta content="&';
        const out = renderRoot({ ...props, headTags: [
            { tag: 'meta', attributes: { name: 'description', content: value } },
        ] });
        expect(out).toContain('content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;meta content=&quot;&amp;"');
        expect(out).not.toContain('<script>alert(1)</script>');
    });

    it('omits undefined and false attributes while preserving true booleans', () => {
        const out = renderRoot({ ...props, headTags: [
            { tag: 'script', attributes: { src: '/extra.js', async: true, defer: false, nonce: undefined } },
        ] });
        expect(out).toContain('src="/extra.js" async data-cossack=""');
        expect(out).not.toContain('nonce=');
        expect(out).not.toContain('defer');
    });

    it.each([{ css: undefined }, { css: [] }])('supports a production manifest with CSS $css', ({ css }) => {
        const out = renderRoot({ ...props, manifest: {
            'src/client/entry-client.ts': { file: 'assets/app.js', css },
        } });
        expect(out).toContain('src="/assets/app.js"');
        expect(out).not.toMatch(/rel=["']?stylesheet/);
        expect(out).not.toContain('/undefined');
    });
});

describe('serializeInitialState (XSS hardening)', () => {
    it('escapes `</script>` sequences so they cannot break out of the script element', () => {
        const malicious = { comment: '</script><script>alert(1)</script>' };
        const serialized = serializeInitialState(malicious);
        expect(serialized).not.toContain('</script>');
        expect(serialized).not.toContain('<script>');
        expect(serialized).toContain('\\u003c');
        expect(serialized).toContain('\\u003e');
        expect(JSON.parse(serialized)).toEqual(malicious);
    });

    it('escapes U+2028 and U+2029 line separators', () => {
        const state = { a: 'line\u2028sep\u2029here' };
        const serialized = serializeInitialState(state);
        expect(serialized).not.toContain('\u2028');
        expect(serialized).not.toContain('\u2029');
        expect(JSON.parse(serialized)).toEqual(state);
    });

    it('escapes ampersands (defense in depth for attribute/URL re-use)', () => {
        const state = { url: 'https://example.com/?a=1&b=2' };
        const serialized = serializeInitialState(state);
        expect(serialized).toContain('\\u0026');
        expect(JSON.parse(serialized)).toEqual(state);
    });

    it('round-trips arbitrary nested state unchanged', () => {
        const state = { n: 1, s: 'hi', arr: [1, 'two', { deep: '</x>' }], nil: null };
        const serialized = serializeInitialState(state);
        expect(JSON.parse(serialized)).toEqual(state);
    });
});

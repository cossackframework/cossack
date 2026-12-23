import type { HeadValue } from '@cossackframework/core';

export interface SeoView {
    title: string;
    ogTitle: string;
    ogDescription: string;
    description: string;
    canonical: string;
    image: string;
    imageWidth: number | null;
    imageHeight: number | null;
    imageAlt: string;
    robots: string;
    type: 'website' | 'article' | 'profile';
    siteName: string;
    locale: string;
    twitterSite: string;
    publishedTime: string;
    modifiedTime: string;
    alternates: { hreflang: string; href: string }[];
    jsonLd: string;
    markdownUrl: string;
}

export function emptySeo(): SeoView {
    return { title: '', ogTitle: '', ogDescription: '', description: '', canonical: '', image: '', imageWidth: null, imageHeight: null, imageAlt: '', robots: '', type: 'website', siteName: '', locale: '', twitterSite: '', publishedTime: '', modifiedTime: '', alternates: [], jsonLd: '', markdownUrl: '' };
}

export function seoHead(seo: SeoView): HeadValue {
    const meta = (property: string, content: string) => content ? [{ tag: 'meta', attributes: { property, content } }] : [];
    const name = (key: string, content: string) => content ? [{ tag: 'meta', attributes: { name: key, content } }] : [];
    return {
        ...(seo.title ? { title: seo.title } : {}),
        ...(seo.image ? { image: seo.image } : {}),
        meta: [
            ...name('description', seo.description),
            ...meta('og:description', seo.ogDescription || seo.description),
            ...name('robots', seo.robots),
            ...meta('og:type', seo.type),
            ...meta('og:title', seo.ogTitle),
            ...meta('og:url', seo.canonical),
            ...meta('og:site_name', seo.siteName),
            ...meta('og:locale', seo.locale.replace('-', '_')),
            ...meta('og:image:width', seo.image && seo.imageWidth ? String(seo.imageWidth) : ''),
            ...meta('og:image:height', seo.image && seo.imageHeight ? String(seo.imageHeight) : ''),
            ...meta('og:image:alt', seo.image ? seo.imageAlt : ''),
            ...meta('article:published_time', seo.type === 'article' ? seo.publishedTime : ''),
            ...meta('article:modified_time', seo.type === 'article' ? seo.modifiedTime : ''),
            ...name('twitter:card', seo.image ? 'summary_large_image' : 'summary'),
            ...name('twitter:site', seo.twitterSite),
            ...name('twitter:title', seo.ogTitle),
            ...name('twitter:description', seo.ogDescription || seo.description),
        ],
        links: [
            ...(seo.canonical ? [{ tag: 'link', attributes: { rel: 'canonical', href: seo.canonical } }] : []),
            ...seo.alternates.map(alternate => ({ tag: 'link', attributes: { rel: 'alternate', hreflang: alternate.hreflang, href: alternate.href } })),
            ...(seo.markdownUrl ? [{ tag: 'link', attributes: { rel: 'alternate', type: 'text/markdown', href: seo.markdownUrl } }] : []),
        ],
        scripts: seo.jsonLd ? [{ tag: 'script', attributes: { type: 'application/ld+json' }, children: seo.jsonLd }] : [],
    };
}

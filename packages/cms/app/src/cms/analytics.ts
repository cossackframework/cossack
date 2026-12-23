import type { HeadTag } from '@cossackframework/core';

export interface AnalyticsServices {
    readonly cloudflareToken: string;
    readonly googleMeasurementId: string;
}

export const NO_ANALYTICS: AnalyticsServices = { cloudflareToken: '', googleMeasurementId: '' };

const CLOUDFLARE_TOKEN = /^[A-Za-z0-9]{1,80}$/;
const GOOGLE_ID = /^G-[A-Z0-9]{4,20}$/;

/** The client replaces head tags on navigation and runs this again, so it starts only once. */
const googleScript = (id: string) => `if(!window.gtag&&navigator.doNotTrack!=='1'&&!navigator.globalPrivacyControl){window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments)};gtag('js',new Date());gtag('config','${id}');var s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id=${id}';document.head.appendChild(s)}`;

export function analyticsTags(services: AnalyticsServices): HeadTag[] {
    const { cloudflareToken: token, googleMeasurementId: id } = services;
    return [
        ...(CLOUDFLARE_TOKEN.test(token) ? [{ tag: 'script', attributes: { defer: '', src: 'https://static.cloudflareinsights.com/beacon.min.js', 'data-cf-beacon': JSON.stringify({ token }) }, children: '' }] : []),
        ...(GOOGLE_ID.test(id) ? [{ tag: 'script', attributes: { 'data-cms-google-analytics': '' }, children: googleScript(id) }] : []),
    ];
}

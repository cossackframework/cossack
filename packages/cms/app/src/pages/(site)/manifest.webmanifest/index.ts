import { defineApi } from '@cossackframework/framework/api';
import { cacheHeaders } from '#app/cms/cache';

export const GET = defineApi({ handler: async ({ c }) => {
    const cms = c.get('cms');
    let name = 'Site';
    let icon = '';
    try {
        const settings = await cms.settings.all();
        name = settings['general.siteTitle'];
        icon = settings['general.appIcon'];
    } catch { }
    const resizable = icon.startsWith('/media/') && (cms.files?.resizes ?? false);
    const icons = !icon ? [
        { src: '/web-app-manifest-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
        { src: '/web-app-manifest-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ] : resizable ? [192, 512].map(size => ({ src: `${icon}?w=${size}&h=${size}`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any maskable' }))
        : [{ src: icon, sizes: 'any', purpose: 'any maskable' }];
    const manifest = { name, short_name: name.slice(0, 30), start_url: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#ffffff', icons };
    return new Response(JSON.stringify(manifest), { headers: { 'content-type': 'application/manifest+json', ...await cacheHeaders(cms, []) } });
} });

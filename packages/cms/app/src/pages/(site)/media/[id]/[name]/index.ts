import { Cossack, Page } from '@cossackframework/core';
import { cacheTagHeader } from '@cossackframework/cms/internal';

const HEADERS = {
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
};

/** Each edit changes `v`, so browsers can keep a variant for a year.
Other responses expire in an hour, so a deleted file disappears soon. */
const VARIANT_KEPT = 'public, max-age=31536000, immutable';
const KEPT = 'public, max-age=3600';
@Page({ transport: 'http' })
export default class MediaFile extends Cossack {
    async get() {
        const cms = this.c.get('cms');
        const files = cms.files;
        const tag = cacheTagHeader([cms.purge.tag.site()]);
        const id = this.c.req.param('id') ?? '';
        const width = Number(this.c.req.query('w'));
        if (files && Number.isSafeInteger(width) && width > 0) {
            const height = Number(this.c.req.query('h'));
            const variant = await files.variant(id, {
                width, ...(Number.isSafeInteger(height) && height > 0 ? { height } : {}), accept: this.c.req.header('accept') ?? '', signal: this.c.req.raw.signal,
            });
            if (variant) {
                const current = this.c.req.query('v') === String(variant.file.updatedAt);
                return new Response(variant.body, {
                    headers: { ...HEADERS, 'content-type': variant.contentType, 'content-length': String(variant.size), 'cache-control': current ? VARIANT_KEPT : KEPT, 'cache-tag': tag, vary: 'Accept' },
                });
            }
        }
        const opened = files ? await files.open(id, { signal: this.c.req.raw.signal }) : null;
        if (!opened) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
        const { file, body } = opened;
        const inline = /^(image|video|audio)\//.test(file.contentType) || file.contentType === 'application/pdf';
        return new Response(body, {
            headers: {
                ...HEADERS,
                'content-type': file.contentType === 'text/plain' ? 'text/plain; charset=utf-8' : file.contentType,
                'content-length': String(file.size),
                'cache-control': KEPT,
                'cache-tag': tag,
                'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
            },
        });
    }
}

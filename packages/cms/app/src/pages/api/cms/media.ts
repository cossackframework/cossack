import { defineApi } from '@cossackframework/framework/api';
import { formFiles, uploadFiles } from '#app/cms/uploads';
import { cappedRequest, cmsRead, writeAllowed } from '#app/cms/content-api';
import { mediaList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => mediaList(c, c.req.query()));

export const POST = defineApi({ timeoutMs: Infinity, maxBodyBytes: Infinity, handler: async ({ c }) => {
    const refused = writeAllowed(c);
    if (refused) return refused;
    const principal = c.get('principal');
    const maxMb = Number(await c.get('cms').settings.get('media.maxUploadMb').catch(() => 64)) || 64;
    const posted = await cappedRequest(c, (maxMb * 10 + 1) * 1024 * 1024);
    if (!posted) return c.json({ error: 'The upload is too large.', code: 'CMS_LIMIT' }, 413);
    let form: FormData;
    try { form = await posted.formData(); } catch { return c.json({ error: 'Send the files as multipart form data.', code: 'CMS_VALIDATION' }, 400); }
    const result = await uploadFiles(c.get('cms'), formFiles(form), principal, c.req.raw.signal);
    if (!result.files.length) return c.json({ error: result.errors.join(' ') || 'Choose a file to upload.', code: 'CMS_VALIDATION' }, 422);
    return c.json(result, 201);
} });

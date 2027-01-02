import { input } from '@cossackframework/core/input';
import { defineApi } from '@cossackframework/framework/api';

export const GET = defineApi({
    handler: ({ c }) => c.json({ success: true, payload: 'Hello from a custom API response!' }, 201, { 'X-Custom-Header': 'Cossack-Framework' }),
});

export const POST = defineApi({
    input: { body: input.object({ message: input.string() }) },
    output: input.object({ mirrored: input.string() }),
    handler: ({ input: { body } }) => ({ mirrored: body.message }),
});

export const PUT = defineApi({
    input: { query: input.object({ validation: input.string({ required: true, message: 'The query parameter validation is required.' }) }) },
    handler: ({ c }) => c.json({ success: true }),
});

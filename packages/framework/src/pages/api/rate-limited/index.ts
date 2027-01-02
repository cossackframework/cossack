import { RateLimit } from '@cossackframework/core';
import { defineApi } from '@cossackframework/framework/api';

export const GET = RateLimit({ window: 10_000, max: 3 }, defineApi({
    handler: ({ c }) => c.json({ success: true, message: 'Allowed within rate limit' }),
}));

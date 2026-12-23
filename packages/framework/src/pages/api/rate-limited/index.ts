import { RateLimit } from '@cossackframework/core';

export const GET = RateLimit({ window: 10_000, max: 3 }, (c: any) => {
    return c.json({ success: true, message: 'Allowed within rate limit' });
});

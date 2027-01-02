import { defineApi } from '@cossackframework/framework/api';

export const GET = defineApi({ handler: async ({ c }) => {
    return c.redirect('/dashboard/media?upload=1');
} });

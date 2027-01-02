import { defineApi } from '@cossackframework/framework/api';

export const GET = defineApi({ handler: () => new Response('KIT_API_SECRET') });

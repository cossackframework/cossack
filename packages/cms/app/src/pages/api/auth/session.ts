import { isSameOriginPost } from '@cossackframework/cms/internal';
import { defineApi } from '@cossackframework/framework/api';
import { passesBotCheck } from '#app/auth-bot-check';
import { auth, completeTwoFactor, beginTwoFactor, createSession, loginUser, logout, SignInLockedError, SignInPasskeyError } from '#app/auth';

export const POST = auth.createLoginHandler({
    createSession: (user, c) => createSession(user.id, c, { secondFactor: c.get('cms.signInSecondFactor') === true }),
    validateCredentials: async (credentials, c) => {
        const { email, password, code, turnstile } = credentials as { email?: unknown; password?: unknown; code?: unknown; turnstile?: unknown };
        if (typeof email !== 'string' || typeof password !== 'string') return null;
        if (!(await passesBotCheck(turnstile, 'login'))) return Response.json({ error: 'This site checks sign-ins for bots: send a Turnstile token as `turnstile`, or use an application password (`--token`).', code: 'CMS_BOT_CHECK' }, { status: 403 });
        let user: Awaited<ReturnType<typeof loginUser>>;
        try { user = await loginUser(email, password); }
        catch (error) {
            if (!(error instanceof SignInLockedError)) throw error;
            return Response.json({ error: error.message, code: 'CMS_RATE_LIMITED' }, { status: 429, headers: { 'retry-after': String(Math.ceil(error.retryAfterMs / 1000)) } });
        }
        if (!user) return null;
        let pending: string | null;
        try { pending = await beginTwoFactor(user.id); }
        catch (error) {
            if (!(error instanceof SignInPasskeyError)) throw error;
            return Response.json({ error: error.message, code: 'CMS_PASSKEY_REQUIRED' }, { status: 401 });
        }
        if (!pending) return user;
        if (typeof code !== 'string' || !code.trim()) return Response.json({ error: 'Enter the code from your authenticator app.', twoFactorRequired: true }, { status: 401 });
        const result = await completeTwoFactor(pending, code);
        if ('user' in result) c.set('cms.signInSecondFactor', true);
        return 'user' in result ? result.user : Response.json({ error: result.error, twoFactorRequired: true }, { status: 401 });
    },
});

export const DELETE = defineApi({ handler: async ({ c }) => {
    if (!c.get('user')) return c.json({ error: 'No session.', code: 'CMS_UNAUTHENTICATED' }, 401);
    if (!isSameOriginPost(c.req.raw)) return c.json({ error: 'Cross-site requests are not allowed.', code: 'CMS_FORBIDDEN' }, 403);
    const { headers } = await logout(c);
    return new Response(null, { status: 204, headers });
} });

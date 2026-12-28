import { Cossack, Page, State, Server, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { notice, pageHeader } from '@cossackframework/ui/blocks';
import { Card, CardBody, CardHeader, Button } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { getCookie } from 'hono/cookie';
import {
    authSessions,
    listUserSessions,
    revokeSession,
    revokeAllUserSessions,
    expiredSessionCookie,
    type SessionInfo,
} from '#app/auth';
import { sessionTable } from '#app/dashboard/session-list';

@Page({ transport: 'http' })
export default class SessionsPage extends Cossack {
    @State() sessions: SessionInfo[] = [];
    @State() error = '';

    head(): HeadValue {
        return { title: __('Sessions') };
    }

    @Server()
    async init() {
        this.sessions = [];
        this.error = '';
        try {
            this.sessions = await listUserSessions(this.c);
        } catch {
            this.error = 'Could not load sessions.';
        }
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 })) })
    async revoke(reference: string) {
        this.error = '';
        try {
            const revoked = await revokeSession(this.c, reference);
            this.sessions = await listUserSessions(this.c);
            if (!revoked) this.error = 'Could not revoke session.';
        } catch {
            this.error = 'Could not revoke session.';
        }
    }

    @Server()
    async rotateCurrent() {
        this.error = '';
        try {
            const result = await authSessions.rotate(getCookie(this.c, authSessions.cookieName) ?? '', this.c);
            if (!result) { this.error = 'Could not rotate session. Try again.'; return; }
            result.headers.forEach((value, key) => this.c.header(key, value));
            // Reload, so the list uses the new cookie.
            this.redirect('/dashboard/sessions');
        } catch {
            this.error = 'Could not rotate session. Try again.';
        }
    }

    @Server()
    async revokeAllExceptCurrent() {
        this.error = '';
        try {
            await revokeAllUserSessions(this.c, true);
            this.sessions = await listUserSessions(this.c);
        } catch {
            this.error = 'Could not revoke sessions.';
        }
    }

    @Server()
    async revokeAll() {
        this.error = '';
        try {
            await revokeAllUserSessions(this.c);
            expiredSessionCookie().forEach((value, key) => this.c.header(key, value));
            this.redirect(config('auth.redirectAfterLogout'));
        } catch {
            this.error = 'Could not revoke sessions.';
        }
    }

    render() {
        return html`
            <div class="max-w-5xl space-y-6">
                ${pageHeader(__('Sessions'), { description: __('Devices currently signed in to your account.') })}
                ${this.error ? notice(this.error, 'error') : null}

                ${component(Card, {}, html`
                    ${component(CardHeader, {}, html`<h2 class="text-base font-semibold text-foreground">${__('Active sessions')}</h2>`)}
                    ${component(CardBody, {}, sessionTable(this.sessions, { id: 'account-sessions', onRevoke: (reference) => this.revoke(reference) }))}
                `)}

                <div class="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
                    ${component(Button, { variant: 'outline', size: 'sm', '@click': () => this.rotateCurrent() },
                        __('Rotate current session'))}
                    ${component(Button, { variant: 'outline', size: 'sm', '@click': () => this.revokeAllExceptCurrent() },
                        __('Sign out other sessions'))}
                    ${component(Button, { variant: 'destructive', size: 'sm', '@click': () => this.revokeAll() },
                        __('Sign out everywhere'))}
                </div>
            </div>
        `;
    }
}

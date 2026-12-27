import { ClientVisibleError, getRequestContext } from '@cossackframework/core';
import { isCmsError } from '@cossackframework/cms';
import { currentCms } from './cms/index';

export interface AuthUserRef { id: string; email: string; name: string }

export const authEvents = {
  async beforeRegister(draft: { email: string; name: string }): Promise<{ name: string }> {
    const cms = currentCms();
    const c = getRequestContext();
    try {
      const settings = await cms.settings.all();
      const role = settings['general.defaultRole'];
      const result = await cms.users.registrationDraft({ email: draft.email, name: draft.name.trim() || draft.email.split('@')[0]!, roles: role && (await cms.users.role(role)) ? [role] : [], approval: settings['general.approveRegistrations'] === true },
        { origin: c ? new URL(c.req.url).origin : '' });
      return { name: result.name };
    } catch (error) {
      if (isCmsError(error)) throw new ClientVisibleError(error.message);
      throw error;
    }
  },
  async registered(user: AuthUserRef, state: 'active' | 'verification' | 'approval' = 'active'): Promise<void> {
    await currentCms().users.registered(user, state).catch(() => undefined);
  },
  async signedIn(user: { id: string }): Promise<void> {
    const cms = currentCms();
    const member = await cms.users.get(user.id).catch(() => null);
    if (member) await cms.users.signedIn({ id: member.id, email: member.email, name: member.name }, '').catch(() => undefined);
  },
};

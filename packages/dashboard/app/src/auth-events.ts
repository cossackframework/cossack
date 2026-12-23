// The CMS replaces this module.

export interface AuthUserRef { id: string; email: string; name: string }

export const authEvents = {
  /** Return the name to use, or throw a `ClientVisibleError` to refuse the registration. */
  async beforeRegister(draft: { email: string; name: string }): Promise<{ name: string }> {
    return { name: draft.name };
  },
  async registered(_user: AuthUserRef, _state: 'active' | 'verification' | 'approval' = 'active'): Promise<void> {},
  async signedIn(_user: { id: string }): Promise<void> {},
};

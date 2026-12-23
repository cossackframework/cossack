// The CMS replaces this module with the site's mailer.

export type MailKind = 'verification' | 'reset' | 'magic-link' | 'invitation' | 'other';

export interface Mail { to: string; subject: string; text: string; kind?: MailKind }

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}

export function mailer(): { send(mail: Mail): Promise<void> } | null {
  const sender = binding<{ send: (message: unknown) => Promise<unknown> }>('EMAIL');
  if (!sender) return null;
  const from = env('MAIL_FROM', 'no-reply@example.com');
  return { async send(mail) {
    const { kind: _kind, ...message } = mail;
    await sender.send({ ...message, from, html: `<p>${escapeHtml(mail.text).replace(/\n/g, '<br>')}</p>` }); } };
}

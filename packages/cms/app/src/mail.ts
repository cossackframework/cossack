import { currentCms } from './cms/index';

export interface Mail { to: string; subject: string; text: string; kind?: 'verification' | 'reset' | 'magic-link' | 'invitation' | 'other' }

export function mailer(): { send(mail: Mail): Promise<void> } | null {
  let cms;
  try { cms = currentCms(); } catch { return null; }
  const mail = cms.mail;
  if (!mail) return null;
  return { async send(message) { await mail.send({ ...(message.kind ? { kind: message.kind } : {}), to: message.to, from: cms.mailFrom, subject: message.subject, text: message.text }); } };
}

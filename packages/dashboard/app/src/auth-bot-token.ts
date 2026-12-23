export function botCheckToken(form: EventTarget | null): string {
  const field = (form as HTMLFormElement | null)?.querySelector?.('input[name="cf-turnstile-response"]') as HTMLInputElement | null | undefined;
  return field?.value ?? '';
}

export const BOT_CHECK_FAILED = 'The check against bots failed. Try again.';

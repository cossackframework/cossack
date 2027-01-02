import { test, expect } from '@playwright/test';

test.describe('/api/hello', () => {
  test('GET answers with JSON, a status and a header', async ({ page }) => {
    const response = (await page.goto('/api/hello'))!;
    expect(response.status()).toBe(201);
    expect(response.headers()['content-type']).toContain('application/json');
    expect(response.headers()['x-custom-header']).toBe('Cossack-Framework');
    expect(await response.json()).toEqual({ success: true, payload: 'Hello from a custom API response!' });
  });

  test('POST checks its input', async ({ request }) => {
    expect(await (await request.post('/api/hello', { data: { message: 'test' } })).json()).toEqual({ mirrored: 'test' });
    const refused = await request.post('/api/hello', { data: { message: 1 } });
    expect(refused.status()).toBe(400);
    expect(await refused.json()).toMatchObject({ code: 'COSSACK_VALIDATION_FAILED', fieldErrors: { 'body.message': expect.any(String) } });
  });

  test('a method without an export answers 405', async ({ request }) => {
    const response = await request.delete('/api/hello');
    expect(response.status()).toBe(405);
    expect(response.headers().allow).toBe('GET, POST, PUT');
  });
});

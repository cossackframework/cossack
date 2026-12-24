import { expect, test } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe('streamed uploads', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/upload-demo');
        await waitForHydration(page);
    });

    test('sends a file over the 32 MiB multipart limit', async ({ page }) => {
        const size = 40 * 1024 * 1024;
        await page.getByLabel('File').setInputFiles({ name: 'large.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(size, 1) });
        await expect(page.getByTestId('upload-result')).toContainText(`large.bin: ${size} bytes`, { timeout: 30_000 });
        await expect(page.getByRole('progressbar', { name: 'Upload progress' })).toHaveAttribute('aria-valuenow', '100');
    });

    test('shows why the server refused the file, and the page still works', async ({ page }) => {
        // Over 32 MiB the server closes the connection, which the local Cloudflare proxy can report as a 500.
        const program = Buffer.alloc(8 * 1024 * 1024, 1);
        program.write('MZ');
        await page.getByLabel('File').setInputFiles({ name: 'setup.exe', mimeType: 'application/octet-stream', buffer: program });
        await expect(page.getByTestId('upload-error')).toContainText('Programs are not accepted.', { timeout: 30_000 });
        await page.getByLabel('File').setInputFiles({ name: 'small.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
        await expect(page.getByTestId('upload-result')).toContainText('small.txt: 5 bytes');
    });
});

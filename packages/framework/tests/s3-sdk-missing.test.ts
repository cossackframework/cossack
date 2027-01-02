import { expect, it, vi } from 'vitest';

it('names the install command when the AWS SDK is not installed', async () => {
  vi.doMock('@aws-sdk/s3-request-presigner', () => { throw new Error('not installed'); });
  const error = await import('../src/storage/s3-provider').catch(reason => reason);
  expect(error.message).toBe('S3 storage needs the AWS SDK. Install it with: pnpm add @aws-sdk/client-s3 @aws-sdk/s3-request-presigner');
  expect(error.cause).toBeInstanceOf(Error);
});

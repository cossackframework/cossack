import { getRequestContext } from '@cossackframework/core';
import { ANONYMOUS, type Principal } from '@cossackframework/cms';
import { currentCms } from './cms/index';

export const avatarUploads = true;

export async function storeAvatar(userId: string, file: File): Promise<string> {
  const principal = (getRequestContext()?.get('principal') as Principal | undefined) ?? ANONYMOUS;
  return currentCms().users.uploadAvatar(userId, { name: file.name, contentType: file.type, size: file.size, body: file.stream() }, { principal });
}

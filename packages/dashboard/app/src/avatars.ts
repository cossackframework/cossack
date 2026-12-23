// The CMS replaces this module and stores pictures in its media library.

export const avatarUploads = false;

export async function storeAvatar(_userId: string, _file: File): Promise<string> {
  throw new Error('Picture uploads need file storage.');
}

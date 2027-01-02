/** Extend this interface in `src/models/User.ts` to type `this.user`. */
export interface User {
    id: string;
}

export type PublicUserProjection = (user: User) => Record<string, unknown>;

let publicUserProjection: PublicUserProjection | undefined;

/** Choose the user fields that the browser gets. Default: only `id`. @internal */
export function setPublicUserProjection(projection: PublicUserProjection | undefined): void {
    publicUserProjection = projection;
}

export function toPublicUser(user: User | undefined): User | undefined {
    if (!user) return undefined;
    return { ...publicUserProjection?.(user), id: user.id } as User;
}

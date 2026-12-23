/** The CMS replaces this module to show its field groups. */
import type { Context } from 'hono';
import { Component, Cossack } from '@cossackframework/core';

export type UserFieldsData = { readonly [key: string]: unknown };

export async function userFields(_c: Context, _userId: string): Promise<UserFieldsData | null> {
    return null;
}

@Component()
export class UserFields extends Cossack {
    declare props: { userId: string; data: UserFieldsData };

    render() {
        return null;
    }
}

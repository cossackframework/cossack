/** The browser sends this header for a page change, and then the server answers with the state only. */
export const NAVIGATION_HEADER = 'X-Cossack-Navigation';
export const NAVIGATION_CONTENT_TYPE = 'application/vnd.cossack.page+json';

export interface NavigationPage {
    state: Record<string, any>;
    build?: string;
    lang: string;
    modulePreloads: string[];
}

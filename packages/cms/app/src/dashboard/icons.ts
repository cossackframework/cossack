import { icon } from '../cms/icons';

export type ShellIcons = Record<'home' | 'light' | 'dark' | 'expand' | 'logout' | 'search' | 'mobile' | 'tablet' | 'desktop', ReturnType<typeof icon>>;

export function shellIcons(): ShellIcons {
    return {
        home: icon('widget-2'), light: icon('sun'), dark: icon('moon'), expand: icon('alt-arrow-right'), logout: icon('logout-3'),
        search: icon('magnifier'), mobile: icon('smartphone'), tablet: icon('tablet'), desktop: icon('monitor'),
    };
}

import type { IconEntry } from '@cossackframework/solar-icons/types';
import { Widget2IconLine } from '@cossackframework/solar-icons/widget-2';
import { SunIconLine } from '@cossackframework/solar-icons/sun';
import { MoonIconLine } from '@cossackframework/solar-icons/moon';
import { AltArrowRightIconLine } from '@cossackframework/solar-icons/alt-arrow-right';
import { Logout3IconLine } from '@cossackframework/solar-icons/logout-3';
import { MagnifierIconLine } from '@cossackframework/solar-icons/magnifier';
import { SmartphoneIconLine } from '@cossackframework/solar-icons/smartphone';
import { TabletIconLine } from '@cossackframework/solar-icons/tablet';
import { MonitorIconLine } from '@cossackframework/solar-icons/monitor';

export type ShellIcons = Record<'home' | 'light' | 'dark' | 'expand' | 'logout' | 'search' | 'mobile' | 'tablet' | 'desktop', IconEntry>;

const SHELL_ICONS: ShellIcons = Object.freeze({
    home: { line: Widget2IconLine }, light: { line: SunIconLine }, dark: { line: MoonIconLine }, expand: { line: AltArrowRightIconLine }, logout: { line: Logout3IconLine },
    search: { line: MagnifierIconLine }, mobile: { line: SmartphoneIconLine }, tablet: { line: TabletIconLine }, desktop: { line: MonitorIconLine },
});

/** A function, because the CMS replaces this module and picks the icon style for each site. */
export function shellIcons(): ShellIcons {
    return SHELL_ICONS;
}

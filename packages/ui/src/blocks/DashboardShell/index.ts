/** The dashboard's frame: sidebar, account menu, theme toggle, command palette and taskbar.
On a phone, a button in a header opens the sidebar over the page. `--dashboard-header-height` is the height of that header, 0 on wide screens.
A page that sets `data-subnav` on its root gets no padding. */
import { Client, ClientState, Component, Cossack, Image } from '@cossackframework/core';
import { component, html, type TemplateResult } from '@cossackframework/renderer';
import type { IconEntry } from '@cossackframework/solar-icons/types';
import { SunIconLine } from '@cossackframework/solar-icons/sun';
import { MoonIconLine } from '@cossackframework/solar-icons/moon';
import { AltArrowRightIconLine } from '@cossackframework/solar-icons/alt-arrow-right';
import { HamburgerMenuIcon } from '@cossackframework/solar-icons/hamburger-menu';
import { Logout3IconLine } from '@cossackframework/solar-icons/logout-3';
import { Avatar } from '../../components/Avatar.js';
import { DropdownMenu } from '../../components/DropdownMenu.js';
import { Sidebar, type SidebarItem } from '../../components/Sidebar.js';
import { Icon } from '../../icons/Icon.js';
import { CommandPalette, type CommandItem } from '../CommandPalette/index.js';
import { notice, type NoticeTone } from '../DashboardPage/index.js';

export interface DashboardShellLink {
    label: string;
    href: string;
    icon?: IconEntry;
}

export interface DashboardShellNotice {
    id: string;
    tone: NoticeTone;
    message: string;
    href?: string;
}

export interface DashboardShellStatus {
    id: string;
    label: string;
    href: string;
    count?: number;
    tone?: 'info' | 'warning' | 'error';
}

export interface DashboardShellLabels {
    navigation?: string;
    expand?: string;
    collapse?: string;
    viewSite?: string;
    toggleTheme?: string;
    lightMode?: string;
    darkMode?: string;
    logOut?: string;
    palette?: string;
    palettePlaceholder?: string;
    taskbar?: string;
    screenOptions?: string;
    help?: string;
}

export interface DashboardShellBrand {
    name: string;
    logo?: string;
    mark?: TemplateResult;
    logoOnly?: boolean;
    href?: string;
}

export type DashboardShellIcons = Partial<Record<'light' | 'dark' | 'expand' | 'logout', IconEntry>>;

export type DashboardShellProps = {
    /** `mark` is markup and wins over `logo`. Set `logoOnly` when the logo already shows the name. */
    brand: DashboardShellBrand;
    /** The signed-in user, in the account menu. */
    account: { name: string; email: string; avatar?: string | null };
    /** The caller marks the active item. */
    navigation: readonly SidebarItem[];
    /** Markup above the theme toggle and the account menu. */
    sidebarFooter?: TemplateResult;
    /** Links in the account menu, above Log out. */
    accountLinks?: readonly DashboardShellLink[];
    /** Shows only icons. The caller stores the value. */
    collapsed: boolean;
    onCollapsedChange(collapsed: boolean): unknown;
    onLogout(): unknown;
    onThemeToggle?(): unknown;
    /** Entries of the command palette. Without them there is no palette. */
    commands?: readonly CommandItem[];
    onCommand?(id: string): unknown;
    onCommandSearch?(text: string): unknown;
    notices?: readonly DashboardShellNotice[];
    /** Statuses in the taskbar. */
    statuses?: readonly DashboardShellStatus[];
    /** Shows the taskbar on wide screens. Default: true. */
    taskbar?: boolean;
    /** Message above the page. */
    error?: string;
    labels?: DashboardShellLabels;
    icons?: DashboardShellIcons;
    /** Width of the open sidebar. Default: 248px. */
    width?: string;
};

const LABELS: Required<DashboardShellLabels> = {
    navigation: 'Dashboard navigation', expand: 'Expand navigation', collapse: 'Collapse navigation', viewSite: 'View site',
    toggleTheme: 'Switch between light and dark mode', lightMode: 'Light mode', darkMode: 'Dark mode', logOut: 'Log out',
    palette: 'Go to', palettePlaceholder: 'Type a screen name or search…', taskbar: 'Dashboard taskbar', screenOptions: 'Screen options', help: 'Help',
};

const ICONS: Required<DashboardShellIcons> = { light: { line: SunIconLine }, dark: { line: MoonIconLine }, expand: { line: AltArrowRightIconLine }, logout: { line: Logout3IconLine } };

function logo(brand: DashboardShellBrand, size: number, className: string, alt = ''): TemplateResult | null {
    if (brand.mark) return alt
        ? html`<span class="inline-flex shrink-0 items-center justify-center" role="img" aria-label=${alt}>${brand.mark}</span>`
        : html`<span class="inline-flex shrink-0 items-center justify-center" aria-hidden="true">${brand.mark}</span>`;
    if (!brand.logo) return null;
    return Image({ src: brand.logo, alt, width: size, height: size, loading: 'eager', class: className });
}

@Component()
export class DashboardShell extends Cossack<DashboardShellProps> {
    @ClientState() private menuOpen = false;
    private menu?: HTMLElement;
    private wide?: MediaQueryList;
    private closeMenu = () => this.menu?.hidePopover();

    @Client()
    private menuToggled(event: ToggleEvent) {
        if (event.target !== event.currentTarget) return;
        this.menu = event.currentTarget as HTMLElement;
        this.menuOpen = event.newState === 'open';
        this.wide?.removeEventListener('change', this.closeMenu);
        if (!this.menuOpen) return;
        this.wide = window.matchMedia('(min-width: 48rem)');
        this.wide.addEventListener('change', this.closeMenu);
    }

    @Client()
    private menuClicked(event: MouseEvent) {
        if (this.menuOpen && (event.target as Element).closest('a[href]')) this.closeMenu();
    }

    onCleanup() {
        this.wide?.removeEventListener('change', this.closeMenu);
        this.menu = undefined;
    }

    render(): TemplateResult {
        const props = this.props;
        const labels = { ...LABELS, ...props.labels };
        const icons = { ...ICONS, ...props.icons };
        const { brand, account } = props;
        const home = brand.href ?? '/';
        const iconClass = 'inline-flex items-center justify-center [&_svg]:size-4';
        const themeIcon = 'items-center justify-center [&_svg]:size-4';
        const statusTone = (tone: DashboardShellStatus['tone']) => tone === 'error' ? 'text-destructive' : tone === 'warning' ? 'text-warning-text' : 'text-muted-foreground';
        const taskbarButton = 'hidden h-7 cursor-pointer items-center gap-1 rounded-md border-none bg-transparent px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground';
        const accountLinks = props.accountLinks ?? [];
        const notices = props.notices ?? [];
        return html`
            <div class="cs-dashboard-shell group/dashboard flex min-h-screen bg-background [--dashboard-header-height:3.5rem] md:[--dashboard-header-height:0px]">
                <div id="dashboard-menu" popover @beforetoggle=${(event: ToggleEvent) => this.menuToggled(event)} @click=${(event: MouseEvent) => this.menuClicked(event)}
                    class="fixed inset-y-0 start-0 end-auto m-0 h-dvh max-h-none max-w-[85vw] overflow-visible border-0 bg-transparent p-0 text-foreground shadow-lg backdrop:bg-black/50 md:contents">
                ${component(Sidebar, {
                    id: 'dashboard-navigation', label: labels.navigation, expandLabel: labels.expand, collapseLabel: labels.collapse,
                    title: brand.name,
                    brand: html`<a href=${home} class="flex items-center gap-2 no-underline" aria-label=${`${brand.name}: ${labels.viewSite}`} title=${labels.viewSite}>
                        ${brand.logoOnly
                            ? logo(brand, 32, 'h-8 w-auto max-w-40 shrink-0 object-contain', brand.name)
                            : html`${logo(brand, 24, 'h-6 w-auto max-w-24 shrink-0 object-contain')}
                        <span class="text-sm font-semibold text-foreground truncate">${brand.name}</span>`}
                    </a>`,
                    width: props.width ?? '248px',
                    collapsible: 'icon',
                    collapsed: props.collapsed && !this.menuOpen,
                    onCollapsedChange: (next: boolean) => this.menuOpen ? this.closeMenu() : props.onCollapsedChange(next),
                    items: props.navigation,
                    // The server does not know the theme, so render both labels and let CSS hide one.
                    footer: html`
                        ${props.sidebarFooter ? html`<div data-sidebar-footer>${props.sidebarFooter}</div>` : null}
                        ${props.onThemeToggle ? html`<div class="flex items-center gap-1">
                            <button type="button" @click=${() => props.onThemeToggle?.()} title=${labels.toggleTheme}
                                class="flex-1 flex items-center justify-center gap-2 px-2 py-1.5 rounded-md text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer border-none bg-transparent group-[.is-collapsed]:px-0">
                                <span class=${`${themeIcon} inline-flex dark:hidden`}>${component(Icon, { entry: icons.light, size: 16 })}</span>
                                <span class=${`${themeIcon} hidden dark:inline-flex`}>${component(Icon, { entry: icons.dark, size: 16 })}</span>
                                <span class="group-[.is-collapsed]:hidden dark:hidden">${labels.lightMode}</span>
                                <span class="hidden group-[.is-collapsed]:hidden dark:inline">${labels.darkMode}</span>
                            </button>
                        </div>
                        <div class="h-px bg-border my-1 group-[.is-collapsed]:hidden"></div>` : null}
                        ${component(DropdownMenu, {
                            id: 'dashboard-account-menu', block: true, side: 'right', align: 'end',
                            trigger: html`
                                <span class="flex items-center gap-2.5 w-full px-1.5 py-1 rounded-md text-left group-[.is-collapsed]:justify-center">
                                    ${component(Avatar, { src: account.avatar ?? '', alt: account.name, size: 32 })}
                                    <span class="flex-1 min-w-0 group-[.is-collapsed]:hidden">
                                        <span class="block text-sm font-medium text-foreground truncate">${account.name}</span>
                                        <span class="block text-xs text-muted-foreground truncate">${account.email}</span>
                                    </span>
                                    <span class="text-muted-foreground group-[.is-collapsed]:hidden ${iconClass}">${component(Icon, { entry: icons.expand, size: 16 })}</span>
                                </span>`,
                        }, html`
                            <div class="px-3 py-2">
                                <div class="text-sm font-medium">${account.name}</div>
                                <div class="text-xs text-muted-foreground">${account.email}</div>
                            </div>
                            ${accountLinks.length ? html`<div class="h-px bg-border my-1"></div>` : null}
                            ${accountLinks.map(link => html`
                                <a role="menuitem" tabindex="-1" href=${link.href} class="w-full flex items-center gap-2 px-3 py-2 text-sm rounded-sm hover:bg-muted text-foreground no-underline">
                                    ${link.icon ? html`<span class=${iconClass}>${component(Icon, { entry: link.icon, size: 16 })}</span>` : null}
                                    ${link.label}
                                </a>`)}
                            <div class="h-px bg-border my-1"></div>
                            <button type="button" role="menuitem" tabindex="-1" @click=${() => props.onLogout()}
                                class="w-full flex items-center gap-2 px-3 py-2 text-sm rounded-sm hover:bg-muted cursor-pointer border-none bg-transparent text-left text-destructive">
                                <span class=${iconClass}>${component(Icon, { entry: icons.logout, size: 16 })}</span>
                                ${labels.logOut}
                            </button>`)}`,
                })}
                </div>
                <div class="flex-1 min-w-0 flex flex-col">
                    <header data-dashboard-header class="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background px-3 md:hidden">
                        <button type="button" popovertarget="dashboard-menu" aria-label=${labels.expand}
                            class="inline-flex size-10 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-foreground hover:bg-muted">
                            ${component(Icon, { entry: HamburgerMenuIcon, size: 20 })}
                        </button>
                        <a href=${home} class="flex min-w-0 items-center gap-2 no-underline" aria-label=${`${brand.name}: ${labels.viewSite}`}>
                            ${brand.logoOnly
                                ? logo(brand, 32, 'h-8 w-auto max-w-40 shrink-0 object-contain', brand.name)
                                : html`${logo(brand, 24, 'h-6 w-auto max-w-24 shrink-0 object-contain')}
                            <span class="truncate text-sm font-semibold text-foreground">${brand.name}</span>`}
                        </a>
                    </header>
                    ${props.commands ? component(CommandPalette, { id: 'dashboard-commands', label: labels.palette, placeholder: labels.palettePlaceholder, shortcut: true,
                        commands: props.commands, onSelect: (id: string) => props.onCommand?.(id), onSearchChange: (text: string) => props.onCommandSearch?.(text) }) : null}
                    <main class="flex-1 p-4 sm:p-8 overflow-x-hidden has-[[data-settings-toolbar]]:overflow-visible has-[[data-subnav]]:grid has-[[data-subnav]]:grid-cols-1 has-[[data-subnav]]:p-0">
                        ${props.error ? html`<p role="alert" class="mb-4 text-sm text-destructive">${props.error}</p>` : null}
                        ${notices.length ? html`<div data-dashboard-notices class="mb-6 space-y-2 group-has-[[data-subnav]]/dashboard:m-4">${notices.map(item => item.href
                            ? html`<a href=${item.href} data-notice-id=${item.id} class="block no-underline">${notice(item.message, item.tone)}</a>`
                            : html`<div data-notice-id=${item.id}>${notice(item.message, item.tone)}</div>`)}</div>` : null}
                        ${this.children}
                    </main>
                    ${props.taskbar === false ? null : html`<footer data-dashboard-taskbar aria-label=${labels.taskbar} class="sticky bottom-0 z-30 hidden h-10 items-center gap-1 border-t border-border bg-background/95 px-3 text-xs text-muted-foreground backdrop-blur md:flex">
                        <a href=${home} class="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-foreground no-underline hover:bg-muted" title=${labels.viewSite}>
                            ${brand.logoOnly
                                ? logo(brand, 24, 'h-6 w-auto max-w-28 shrink-0 object-contain', brand.name)
                                : html`${logo(brand, 16, 'h-4 w-auto max-w-16 shrink-0 object-contain')}
                            <span class="max-w-40 truncate">${brand.name}</span>`}
                        </a>
                        <span aria-hidden="true" class="mx-1 h-4 w-px bg-border"></span>
                        ${(props.statuses ?? []).map(item => html`<a href=${item.href} data-status=${item.id} class=${`inline-flex h-7 items-center gap-1.5 rounded-md px-2 no-underline hover:bg-muted hover:text-foreground ${statusTone(item.tone)}`}>
                            ${item.label}${item.count !== undefined ? html`<span class="rounded-full bg-muted px-1.5 py-px text-[0.7rem] font-semibold tabular-nums text-foreground">${item.count}</span>` : null}</a>`)}
                        <span class="flex-1"></span>
                        <button type="button" popovertarget="screen-options" class=${`${taskbarButton} group-has-[#screen-options]/dashboard:inline-flex`}>${labels.screenOptions}</button>
                        <button type="button" popovertarget="screen-help" class=${`${taskbarButton} group-has-[#screen-help]/dashboard:inline-flex`}>${labels.help}</button>
                        <span class="px-2">&copy; ${new Date().getFullYear()} ${brand.name}</span>
                    </footer>`}
                </div>
            </div>`;
    }
}

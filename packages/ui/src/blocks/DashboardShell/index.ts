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

function logo(brand: DashboardShellBrand, size: number): TemplateResult | null {
    const alt = brand.logoOnly ? brand.name : '';
    if (brand.mark) return alt
        ? html`<span class="cs-dashboard-shell__mark" role="img" aria-label=${alt}>${brand.mark}</span>`
        : html`<span class="cs-dashboard-shell__mark" aria-hidden="true">${brand.mark}</span>`;
    if (!brand.logo) return null;
    return Image({ src: brand.logo, alt, width: size, height: size, loading: 'eager', class: `cs-dashboard-shell__logo${brand.logoOnly ? ' cs-dashboard-shell__logo--only' : ''}` });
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
        const accountLinks = props.accountLinks ?? [];
        const notices = props.notices ?? [];
        return html`
            <div class="cs-dashboard-shell">
                <div id="dashboard-menu" popover @beforetoggle=${(event: ToggleEvent) => this.menuToggled(event)} @click=${(event: MouseEvent) => this.menuClicked(event)}
                    class="cs-dashboard-shell__menu">
                ${component(Sidebar, {
                    id: 'dashboard-navigation', label: labels.navigation, expandLabel: labels.expand, collapseLabel: labels.collapse,
                    title: brand.name,
                    brand: html`<a href=${home} class="cs-dashboard-shell__brand" aria-label=${`${brand.name}: ${labels.viewSite}`} title=${labels.viewSite}>
                        ${brand.logoOnly ? logo(brand, 32) : html`${logo(brand, 24)}<span class="cs-dashboard-shell__name">${brand.name}</span>`}
                    </a>`,
                    width: props.width ?? '248px',
                    collapsible: 'icon',
                    collapsed: props.collapsed && !this.menuOpen,
                    onCollapsedChange: (next: boolean) => this.menuOpen ? this.closeMenu() : props.onCollapsedChange(next),
                    items: props.navigation,
                    // The server does not know the theme, so render both labels and let CSS hide one.
                    footer: html`
                        ${props.sidebarFooter ? html`<div data-sidebar-footer>${props.sidebarFooter}</div>` : null}
                        ${props.onThemeToggle ? html`<button type="button" @click=${() => props.onThemeToggle?.()} title=${labels.toggleTheme} class="cs-dashboard-shell__theme">
                            <span class="cs-dashboard-shell__theme-light"><span class="cs-dashboard-shell__icon">${component(Icon, { entry: icons.light, size: 16 })}</span><span class="cs-dashboard-shell__theme-label">${labels.lightMode}</span></span>
                            <span class="cs-dashboard-shell__theme-dark"><span class="cs-dashboard-shell__icon">${component(Icon, { entry: icons.dark, size: 16 })}</span><span class="cs-dashboard-shell__theme-label">${labels.darkMode}</span></span>
                        </button>
                        <div class="cs-dashboard-shell__divider"></div>` : null}
                        ${component(DropdownMenu, {
                            id: 'dashboard-account-menu', block: true, side: 'right', align: 'end',
                            trigger: html`
                                <span class="cs-dashboard-shell__account">
                                    ${component(Avatar, { src: account.avatar ?? '', alt: account.name, size: 32 })}
                                    <span class="cs-dashboard-shell__account-text">
                                        <span class="cs-dashboard-shell__account-name">${account.name}</span>
                                        <span class="cs-dashboard-shell__account-email">${account.email}</span>
                                    </span>
                                    <span class="cs-dashboard-shell__icon cs-dashboard-shell__account-arrow">${component(Icon, { entry: icons.expand, size: 16 })}</span>
                                </span>`,
                        }, html`
                            <div class="cs-dashboard-shell__account-details">
                                <div class="cs-dashboard-shell__account-name">${account.name}</div>
                                <div class="cs-dashboard-shell__account-email">${account.email}</div>
                            </div>
                            ${accountLinks.length ? html`<div class="cs-dashboard-shell__divider"></div>` : null}
                            ${accountLinks.map(link => html`
                                <a role="menuitem" tabindex="-1" href=${link.href} class="cs-dashboard-shell__menu-item">
                                    ${link.icon ? html`<span class="cs-dashboard-shell__icon">${component(Icon, { entry: link.icon, size: 16 })}</span>` : null}
                                    ${link.label}
                                </a>`)}
                            <div class="cs-dashboard-shell__divider"></div>
                            <button type="button" role="menuitem" tabindex="-1" @click=${() => props.onLogout()}
                                class="cs-dashboard-shell__menu-item cs-dashboard-shell__menu-item--danger">
                                <span class="cs-dashboard-shell__icon">${component(Icon, { entry: icons.logout, size: 16 })}</span>
                                ${labels.logOut}
                            </button>`)}`,
                })}
                </div>
                <div class="cs-dashboard-shell__content">
                    <header data-dashboard-header class="cs-dashboard-shell__header">
                        <button type="button" popovertarget="dashboard-menu" aria-label=${labels.expand}
                            class="cs-dashboard-shell__menu-button">
                            ${component(Icon, { entry: HamburgerMenuIcon, size: 20 })}
                        </button>
                        <a href=${home} class="cs-dashboard-shell__brand" aria-label=${`${brand.name}: ${labels.viewSite}`}>
                            ${brand.logoOnly ? logo(brand, 32) : html`${logo(brand, 24)}<span class="cs-dashboard-shell__name">${brand.name}</span>`}
                        </a>
                    </header>
                    ${props.commands ? component(CommandPalette, { id: 'dashboard-commands', label: labels.palette, placeholder: labels.palettePlaceholder, shortcut: true,
                        commands: props.commands, onSelect: (id: string) => props.onCommand?.(id), onSearchChange: (text: string) => props.onCommandSearch?.(text) }) : null}
                    <main class="cs-dashboard-shell__main">
                        ${props.error ? html`<p role="alert" class="cs-dashboard-shell__error">${props.error}</p>` : null}
                        ${notices.length ? html`<div data-dashboard-notices class="cs-dashboard-shell__notices">${notices.map(item => item.href
                            ? html`<a href=${item.href} data-notice-id=${item.id} class="cs-dashboard-shell__notice">${notice(item.message, item.tone)}</a>`
                            : html`<div data-notice-id=${item.id}>${notice(item.message, item.tone)}</div>`)}</div>` : null}
                        ${this.children}
                    </main>
                    ${props.taskbar === false ? null : html`<footer data-dashboard-taskbar aria-label=${labels.taskbar} class="cs-dashboard-shell__taskbar">
                        <a href=${home} class="cs-dashboard-shell__taskbar-item" title=${labels.viewSite}>
                            ${brand.logoOnly ? logo(brand, 24) : html`${logo(brand, 16)}<span class="cs-dashboard-shell__name">${brand.name}</span>`}
                        </a>
                        <span aria-hidden="true" class="cs-dashboard-shell__taskbar-separator"></span>
                        ${(props.statuses ?? []).map(item => html`<a href=${item.href} data-status=${item.id} class=${`cs-dashboard-shell__taskbar-item cs-dashboard-shell__taskbar-item--${item.tone ?? 'info'}`}>
                            ${item.label}${item.count !== undefined ? html`<span class="cs-dashboard-shell__status-count">${item.count}</span>` : null}</a>`)}
                        <span class="cs-dashboard-shell__taskbar-spacer"></span>
                        <button type="button" popovertarget="screen-options" class="cs-dashboard-shell__taskbar-item">${labels.screenOptions}</button>
                        <button type="button" popovertarget="screen-help" class="cs-dashboard-shell__taskbar-item">${labels.help}</button>
                        <span class="cs-dashboard-shell__copyright">&copy; ${new Date().getFullYear()} ${brand.name}</span>
                    </footer>`}
                </div>
            </div>`;
    }
}

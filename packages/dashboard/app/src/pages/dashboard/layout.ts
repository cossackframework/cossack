import { Cossack, Page, Server, State, Client, server$, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import type { SidebarItem } from '@cossackframework/ui';
import { DashboardShell, type CommandItem } from '@cossackframework/ui/blocks';
import { html, component, type TemplateResult } from '@cossackframework/renderer';
import { getCookie } from 'hono/cookie';
import { dashboardFind, dashboardNotices, dashboardSearch, dashboardStatus, navigation } from '#app/dashboard/access';
import { shellIcons } from '#app/dashboard/icons';
import { dashboardHead } from '#app/dashboard/head';
import { siteHasLogo, siteLogo, siteName } from '#app/brand';
import type { DashboardModule, DashboardNotice, DashboardStatus } from '#app/dashboard/types';
import { logout } from '#app/auth';
import { requireDashboardUser } from '#app/middlewares/auth';
import { themeStore } from '@/stores.client';

@Page({ transport: 'http', middlewares: [requireDashboardUser] })
export default class DashboardLayout extends Cossack {
    appName = server$(() => siteName(), { initial: 'Cossack' });
    appLogo = server$(() => siteLogo(), { initial: '/logo.svg' });
    appLogoOnly = server$(() => siteHasLogo(), { initial: false });
    statuses: DashboardStatus[] = server$(() => dashboardStatus(this.c), { initial: [] });
    notices: DashboardNotice[] = server$(() => dashboardNotices(this.c), { initial: [] });
    @State() sidebarCollapsed = false;
    @State() modules: DashboardModule[] = [];
    @State() commands: { id: string; label: string; group: string; href: string }[] = [];
    @State() found: { id: string; label: string; group: string; href: string }[] = [];
    /** Runs one search at a time, so an old answer cannot replace a newer one. */
    private wanted = '';
    private finding = false;
    private findTimer: ReturnType<typeof setTimeout> | undefined;
    @State() logoutError = '';
    @State() account: { name: string; email: string; avatar: string | null } = {
        name: '',
        email: '',
        avatar: null,
    };

    @Client()
    toggleTheme() {
        const theme = themeStore.get() === 'dark' ? 'light' : 'dark';
        const system = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        document.cookie = theme === system ? 'cs-theme=; Path=/; Max-Age=0; SameSite=Lax' : `cs-theme=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
        themeStore.set(theme);
    }

    @Client()
    go(id: string) {
        const found = [...this.commands, ...this.found].find((entry) => entry.id === id);
        if (found) window.location.assign(found.href);
    }

    @Client()
    onPaletteSearch(text: string) {
        this.wanted = text.trim();
        clearTimeout(this.findTimer);
        if (this.wanted.length < 2) {
            if (this.found.length) this.found = [];
            return;
        }
        this.findTimer = setTimeout(() => void this.findWanted(), 150);
    }

    @Client()
    async findWanted() {
        if (this.finding) return;
        this.finding = true;
        try {
            let text: string;
            do {
                text = this.wanted;
                if (text.length >= 2) await this.find(text);
            } while (text !== this.wanted);
            if (this.wanted.length < 2 && this.found.length) this.found = [];
        } catch {
        } finally {
            this.finding = false;
        }
    }

    @Server({ input: input.args(input.string({ maxLength: 2000 })) })
    async find(text: string) {
        const seen = new Set(this.commands.map((entry) => entry.id));
        this.found = (await dashboardFind(this.c, text.slice(0, 200))).filter((entry) => !seen.has(entry.id));
    }

    @Client()
    onToggleSidebar() {
        this.sidebarCollapsed = !this.sidebarCollapsed;
        try {
            document.cookie = `cs-sidebar-collapsed=${this.sidebarCollapsed}; Path=/; Max-Age=31536000; SameSite=Lax`;
        } catch { }
    }

    @Server()
    async doLogout() {
        this.logoutError = '';
        try {
            const { headers } = await logout(this.c);
            headers.forEach((value, key) => this.c.header(key, value));
            this.redirect(config('auth.redirectAfterLogout'));
        } catch {
            this.logoutError = 'Could not sign out. Try again.';
        }
    }

    async init() {
        const user = this.user;
        if (this.c) {
            this.modules = await navigation(this.c);
            this.commands = await dashboardSearch(this.c);
        }
        this.account = {
            name: user?.name ?? '',
            email: user?.email ?? '',
            avatar: user?.avatar ?? null,
        };

        this.sidebarCollapsed = this.c
            ? getCookie(this.c, 'cs-sidebar-collapsed') === 'true'
            : this.sidebarCollapsed;
    }

    head(): HeadValue {
        return { meta: dashboardHead() };
    }

    render(): TemplateResult {
        const icons = shellIcons();
        const availableModules = this.modules;
        const nested = (module: DashboardModule) => !!module.parent && availableModules.some((other) => other.id === module.parent);
        const navigationModules = availableModules.filter(
            (module) => module.placement !== 'account' && !nested(module),
        );
        const accountModules = availableModules.filter(
            (module) => module.placement === 'account',
        );
        const items: SidebarItem[] = [
            {
                value: 'dashboard',
                label: __('Dashboard'),
                href: '/dashboard',
                icon: icons.home,
                active: this.isActive('/dashboard'),
            },
            ...navigationModules.map((module): SidebarItem => {
                const item = {
                    value: `module:${module.id}`,
                    label: __(module.label), href: module.href, icon: module.icon,
                    active: module.activeFor ? this.isActive(module.activeFor, false) : this.isActive(module.href),
                };
                const children = [
                    ...(module.children ?? []),
                    ...availableModules.filter((other) => other.parent === module.id && nested(other))
                        .flatMap((other) => other.children?.length ? other.children : [{ label: other.label, href: other.href }]),
                ];
                if (!children.length) return item;
                const { href: _href, active: _active, ...group } = item;
                return {
                    ...(children.some((child) => child.href === module.href) ? group : item),
                    children: children.map((child) => ({
                        value: `module:${module.id}:${child.href}`,
                        label: __(child.label), href: child.href,
                        active: this.isActive(child.href),
                    })),
                };
            }),
        ];

        return html`${component(DashboardShell, {
            brand: { name: this.appName, logo: this.appLogo, logoOnly: this.appLogoOnly },
            account: this.account,
            navigation: items,
            accountLinks: accountModules.map((module) => ({ label: __(module.label), href: module.href, icon: module.icon })),
            collapsed: this.sidebarCollapsed,
            onCollapsedChange: () => this.onToggleSidebar(),
            onLogout: () => this.doLogout(),
            onThemeToggle: () => this.toggleTheme(),
            commands: [...this.commands.map((entry): CommandItem => ({ id: entry.id, label: entry.label, group: entry.group })),
                ...this.found.map((entry): CommandItem => ({ id: entry.id, label: entry.label, group: entry.group, matched: true }))],
            onCommand: (id: string) => this.go(id),
            onCommandSearch: (text: string) => this.onPaletteSearch(text),
            notices: this.notices,
            statuses: this.statuses.map((item) => ({ ...item, label: __(item.label) })),
            error: this.logoutError,
            icons: { light: icons.light, dark: icons.dark, expand: icons.expand, logout: icons.logout },
            labels: {
                navigation: __('Dashboard navigation'), expand: __('Expand navigation'), collapse: __('Collapse navigation'), viewSite: __('View site'),
                toggleTheme: __('Switch between light and dark mode'), lightMode: __('Light mode'), darkMode: __('Dark mode'), logOut: __('Log out'),
                palette: __('Go to'), palettePlaceholder: __('Type a screen name or search…'), taskbar: __('Dashboard taskbar'), screenOptions: __('Screen options'), help: __('Help'),
            },
        }, this.children)}`;
    }
}

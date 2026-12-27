import { expect, it } from 'vitest';
import { html, renderToString, component } from '@cossackframework/renderer';
import { DashboardShell } from '../src/blocks/index';

const base = {
    brand: { name: 'Acme', logo: '/logo.svg' },
    account: { name: 'Ada', email: 'ada@example.com' },
    navigation: [{ value: 'home', label: 'Dashboard', href: '/dashboard', active: true }, { value: 'reports', label: 'Reports', href: '/dashboard/reports' }],
    collapsed: false,
    onCollapsedChange: () => {},
    onLogout: () => {},
};
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

it('frames the screen with the navigation, the account menu and the taskbar, from props alone', () => {
    const output = renderToString(component(DashboardShell, { ...base, accountLinks: [{ label: 'Profile', href: '/dashboard/profile' }],
        notices: [{ id: 'n1', tone: 'warning', message: 'Backups are off.', href: '/dashboard/settings' }],
        statuses: [{ id: 'comments', label: 'Comments', href: '/dashboard/comments', count: 3, tone: 'warning' }] }, html`<h1>Reports screen</h1>`));
    expect(output).toContain('id="dashboard-navigation"');
    expect(output).toContain('href="/dashboard/reports"');
    expect(output).toContain('href="/dashboard/profile"');
    expect(output).toContain('ada@example.com');
    expect(output).toContain('Reports screen');
    expect(output).toContain('data-notice-id="n1"');
    expect(output).toContain('data-status="comments"');
    expect(text(output)).toContain('Log out');
    expect(output).toContain('data-dashboard-taskbar');
    expect(output).not.toContain('id="dashboard-commands"');
    expect(output).not.toContain('Switch between light and dark mode');
});

it('adds the palette and the theme toggle when asked, and takes translated labels', () => {
    const output = renderToString(component(DashboardShell, { ...base, onThemeToggle: () => {}, commands: [{ id: '/dashboard/reports', label: 'Reports', group: 'Screens' }],
        taskbar: false, error: 'Could not sign out.', labels: { logOut: 'Abmelden', lightMode: 'Hell' } }, html`<p>Body</p>`));
    expect(output).toContain('id="dashboard-commands"');
    expect(output).toContain('Switch between light and dark mode');
    expect(text(output)).toContain('Abmelden');
    expect(text(output)).toContain('Hell');
    expect(output).not.toContain('data-dashboard-taskbar');
    expect(output).toContain('Could not sign out.');
});

it('has a header with a menu button for phones, that opens the sidebar as a popover', () => {
    const output = renderToString(component(DashboardShell, base, html`<p>Body</p>`));
    const header = output.match(/<header data-dashboard-header[\s\S]*?<\/header>/)![0];
    expect(header).toContain('md:hidden');
    expect(header).toContain('popovertarget="dashboard-menu"');
    expect(header).toContain('aria-label="Expand navigation"');
    expect(header).toContain('Acme');
    expect(output.match(/<div id="dashboard-menu"[^>]*>/)![0]).toMatch(/\spopover[\s=>]/);
    expect(output.match(/id="dashboard-navigation"/g)).toHaveLength(1);
});

it('puts the button to expand in the place of the brand when the sidebar is collapsed', () => {
    const header = (collapsed: boolean) => renderToString(component(DashboardShell, { ...base, collapsed, taskbar: false }, html``)).match(/cs-sidebar__header[\s\S]*?<nav/)![0];
    expect(header(false)).toContain('/logo.svg');
    expect(header(false)).toContain('cs-sidebar__toggle');
    expect(header(true)).not.toContain('/logo.svg');
    expect(header(true)).toContain('aria-label="Expand navigation"');
});

it('takes a brand mark in markup and a slot at the top of the sidebar footer', () => {
    const output = renderToString(component(DashboardShell, { ...base, brand: { name: 'RomeDB Cloud', mark: html`<span class="brand-mark">R</span>` },
        sidebarFooter: html`<div id="organization-switcher">Acme Inc.</div>` }, html`<p>Body</p>`));
    expect(output).not.toContain('<img');
    expect(output.match(/class="brand-mark"/g)?.length).toBe(3);
    expect(output).toContain('RomeDB Cloud');
    const footer = output.indexOf('data-sidebar-footer');
    expect(footer).toBeGreaterThan(-1);
    expect(output.indexOf('id="organization-switcher"')).toBeGreaterThan(footer);
    expect(output.indexOf('id="organization-switcher"')).toBeLessThan(output.indexOf('id="dashboard-account-menu"'));
    expect(renderToString(component(DashboardShell, { ...base, brand: { name: 'Acme', mark: html`<b>A</b>`, logoOnly: true } }, html``))).toContain('role="img" aria-label="Acme"');
});

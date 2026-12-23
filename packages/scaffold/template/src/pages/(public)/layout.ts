import { Cossack, Page, State, Client, HeadContext, HeadValue, OnDocument, server$ } from '@cossackframework/core';
import { NavigationMenu, Sheet, Icon, type NavigationMenuSection } from '@cossackframework/ui';
import { html, component, type TemplateResult } from '@cossackframework/renderer';
import { getCookie } from 'hono/cookie';
import { SunIcon as sunIconSvg } from '@cossackframework/solar-icons/sun/line';
import { MoonIcon as moonIconSvg } from '@cossackframework/solar-icons/moon/line';
import { HamburgerMenuIcon as hamburgerIconSvg } from '@cossackframework/solar-icons/hamburger-menu/line';
import { themeStore } from '../../stores.client';

const sunIcon = { line: sunIconSvg };
const moonIcon = { line: moonIconSvg };
const hamburgerIcon = { line: hamburgerIconSvg };
/** Header and footer of the public pages. `(public)` is not part of the URL. */
@Page({ transport: 'http' })
export default class PublicLayout extends Cossack {
    appName = server$(() => config('app.name'), { initial: 'Cossack' });
    @State() theme: 'light' | 'dark' = 'dark';
    @State() mobileNavOpen = false;
    @State() navSections: NavigationMenuSection[] = [];
    @State() mobileLinks: any[] = [];
    @State() primaryCta: { label: string; href: string } = { label: '', href: '' };

    private _themeUnsub?: () => void;

    public head(context: HeadContext): HeadValue {
        return { title: context.title ? `${this.appName} — ${context.title}` : this.appName };
    }

    onCleanup() {
        this._themeUnsub?.();
    }

    onMount() {
        this._themeUnsub = themeStore.subscribe((value) => {
            this.theme = value;
        });
    }

    async init() {
        const savedTheme = this.c ? getCookie(this.c, 'cs-theme') : undefined;
        if (savedTheme === 'light' || savedTheme === 'dark') {
            this.theme = savedTheme;
        }

        // `this.user` has only public fields in the browser, so build the links on the server.
        const isLoggedIn = !!this.user;
        const docsItems = [{ value: 'docs', label: __('Docs'), href: 'https://cossack.dev/docs', description: __('Guides, API reference, examples') }];
        const starterItems = [
            { value: 'blog', label: __('Blog'), href: '/blog', description: __('Read the starter post') },
            { value: 'contact', label: __('Contact'), href: '/contact', description: __('Send us a message') },
        ];
        const authItems = isLoggedIn
            ? [{ value: 'dashboard', label: __('Dashboard'), href: '/dashboard', description: __('Your account overview') }]
            : [
                { value: 'login', label: __('Login'), href: '/auth/login', description: __('Sign in to your account') },
                { value: 'register', label: __('Register'), href: '/auth/register', description: __('Create a new account') },
            ];
        this.navSections = [
            { value: 'explore', label: __('Explore'), items: starterItems },
            { value: 'docs', label: __('Docs'), items: docsItems },
            { value: 'account', label: isLoggedIn ? __('Account') : __('Get started'), items: authItems },
        ];
        this.mobileLinks = [
            { label: __('Blog'), href: '/blog' },
            { label: __('Contact'), href: '/contact' },
            { label: __('Docs'), href: 'https://cossack.dev/docs' },
            ...(isLoggedIn
                ? [{ label: __('Dashboard'), href: '/dashboard' }]
                : [{ label: __('Login'), href: '/auth/login' }, { label: __('Register'), href: '/auth/register' }]),
        ];
        this.primaryCta = isLoggedIn
            ? { label: __('Dashboard'), href: '/dashboard' }
            : { label: __('Get started'), href: '/auth/register' };
    }

    @Client()
    toggleTheme() {
        const theme = themeStore.get() === 'dark' ? 'light' : 'dark';
        const system = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        document.cookie = theme === system ? 'cs-theme=; Path=/; Max-Age=0; SameSite=Lax' : `cs-theme=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
        themeStore.set(theme);
    }

    @Client()
    openMobileNav() { this.mobileNavOpen = true; }

    @Client()
    closeMobileNav() { this.mobileNavOpen = false; }

    @OnDocument('cossack:before-navigate')
    closeMobileNavBeforeNavigate() { this.mobileNavOpen = false; }

    onNavigateComplete() { this.mobileNavOpen = false; }

    render(): TemplateResult {
        const iconBtn = 'inline-flex items-center justify-center [&_svg]:size-4';

        return html`
            <div class="min-h-screen flex flex-col bg-background text-foreground">
                <header class="border-b border-border sticky top-0 z-30 bg-background/95 backdrop-blur">
                    <div class="mx-auto max-w-6xl px-4 h-16 flex items-center justify-between gap-4">
                        <a href="/" class="flex items-center gap-2 font-semibold text-foreground shrink-0">
                            <img src="/logo.svg" alt=${this.appName} width="28" height="28" />
                            <span>${this.appName}</span>
                        </a>

                        <div class="flex items-center gap-2">
                            <!-- Desktop nav (NavigationMenu) -->
                            <div class="hidden sm:block">
                                ${component(NavigationMenu, {
                                    id: 'public-navigation',
                                    label: __('Main navigation'),
                                    trigger: 'hover',
                                    sections: this.navSections,
                                })}
                            </div>

                            <!-- Theme toggle (all sizes) -->
                            <button
                                type="button"
                                @click=${() => this.toggleTheme()}
                                class="w-9 h-9 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer border-none bg-transparent"
                                title=${this.theme === 'dark' ? __('Switch to light mode') : __('Switch to dark mode')}
                                aria-label=${__('Toggle theme')}
                            >
                                <span class=${iconBtn}>
                                    ${this.theme === 'dark'
                                        ? component(Icon, { entry: sunIcon, size: 18 })
                                        : component(Icon, { entry: moonIcon, size: 18 })}
                                </span>
                            </button>

                            <!-- Desktop primary CTA (auth-aware, from @State) -->
                            <a href=${this.primaryCta.href} class="hidden sm:inline-flex items-center rounded-md bg-primary text-primary-foreground text-sm font-medium px-4 py-2 hover:opacity-90 transition-opacity">${this.primaryCta.label}</a>

                            <!-- Mobile hamburger -->
                            <button
                                type="button"
                                @click=${() => this.openMobileNav()}
                                class="sm:hidden w-9 h-9 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer border-none bg-transparent"
                                aria-label=${__('Open navigation menu')}
                                aria-expanded=${this.mobileNavOpen ? 'true' : 'false'}
                            >
                                <span class=${iconBtn}>${component(Icon, { entry: hamburgerIcon, size: 20 })}</span>
                            </button>
                        </div>
                    </div>
                </header>

                <!-- Mobile nav Sheet -->
                ${component(Sheet, {
                    open: this.mobileNavOpen,
                    side: 'right',
                    onOpenChange: () => this.closeMobileNav(),
                    'aria-label': 'Navigation',
                }, html`
                    <nav class="flex flex-col gap-1 pt-4">
                        ${this.mobileLinks.map((link) => html`
                            <a href=${link.href} class="px-3 py-2.5 rounded-md text-sm font-medium text-foreground hover:bg-muted transition-colors no-underline">${link.label}</a>
                        `)}
                    </nav>
                `)}

                <main class="flex-1">
                    ${this.children}
                </main>

                <footer class="border-t border-border">
                    <div class="mx-auto max-w-6xl px-4 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-muted-foreground">
                        <p>&copy; ${new Date().getFullYear()} ${this.appName}. ${__('All rights reserved.')}</p>
                        <div class="flex items-center gap-4">
                            <a href="https://github.com/cossackframework" class="hover:text-foreground transition-colors">GitHub</a>
                            <a href="https://x.com/cossackframework" class="hover:text-foreground transition-colors">X</a>
                            <a href="https://cossack.dev/docs" class="hover:text-foreground transition-colors">${__('Docs')}</a>
                        </div>
                    </div>
                </footer>
            </div>
        `;
    }
}

import { html, type TemplateResult, component } from '@cossackframework/renderer';
import { Cossack, Page, ClientState, HeadContext, HeadValue } from '@cossackframework/core';

/** E2E page: the client build keeps helpers that onMount() calls. */
@Page()
export class SecurityDemo extends Cossack {
    @ClientState()
    revealReady = false;

    private revealCleanup?: () => void;

    public head(context: HeadContext): HeadValue {
        return { title: 'Security Demo' };
    }

    onMount() {
        setTimeout(() => this.setupReveal(), 0);
    }

    onCleanup() {
        this.revealCleanup?.();
    }

    private async setupReveal() {
        if (typeof document === 'undefined') return;

        this.revealReady = true;
        await this.requestUpdate();

        this.revealCleanup?.();

        const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                this.reveal(entry.target as HTMLElement);
                observer.unobserve(entry.target);
            }
        }, { threshold: 0.1 });

        const observed = new WeakSet<Element>();
        const scan = () => {
            document.querySelectorAll('.reveal').forEach((element) => {
                if (observed.has(element)) return;
                observed.add(element);
                observer.observe(element);
            });
        };

        scan();

        const mutationObserver = new MutationObserver(scan);
        mutationObserver.observe(document.body, { childList: true, subtree: true });

        this.revealCleanup = () => {
            observer.disconnect();
            mutationObserver.disconnect();
        };
    }

    private reveal(el: HTMLElement) {
        el.classList.add('revealed');
    }

    render(): TemplateResult {
        return html`
            <div class="security-demo" ?data-reveal-ready="${this.revealReady}">
                <h1>Security Demo</h1>
                <p>Scroll down to reveal elements. The reveal logic lives in
                   undecorated private helpers that are preserved transitively
                   because <code>onMount()</code> calls them.</p>

                <div style="height: 150vh;"></div>

                <div class="reveal" data-testid="reveal-1">Reveal 1</div>
                <div class="reveal" data-testid="reveal-2">Reveal 2</div>
                <div class="reveal" data-testid="reveal-3">Reveal 3</div>
            </div>
        `;
    }
}

export default SecurityDemo;

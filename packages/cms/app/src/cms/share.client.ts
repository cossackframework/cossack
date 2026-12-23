const enhanced = new WeakSet<HTMLElement>();

export function enhanceShare(root: HTMLElement): void {
    if (enhanced.has(root)) return;
    enhanced.add(root);
    for (const button of root.querySelectorAll<HTMLButtonElement>('button[data-network="copy"]')) {
        button.addEventListener('click', async () => {
            const url = button.dataset.url || location.href;
            try {
                await navigator.clipboard.writeText(url);
                button.setAttribute('data-copied', '');
                setTimeout(() => button.removeAttribute('data-copied'), 2000);
            } catch { }
        });
    }
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a[data-network][target="_blank"]')) {
        link.addEventListener('click', event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
            const popup = window.open(link.href, 'cms-share', 'width=640,height=560,noopener,noreferrer');
            if (popup) event.preventDefault();
        });
    }
}

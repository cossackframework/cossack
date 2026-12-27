const ESCAPES: { readonly [character: string]: string } = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, character => ESCAPES[character]!);
}

export function safeLinkUrl(url: unknown): url is string {
    return typeof url === 'string' && url.length <= 2048 && !/[\s\u0000-\u001f\u007f]/.test(url)
        && !url.includes('\\') && /^(?:https?:\/\/[^/]|mailto:|tel:|\/(?!\/)|#)/i.test(url);
}

export function formatBytes(size: number): string {
    if (size < 1024) return `${size} B`;
    const units = ['KB', 'MB', 'GB'];
    let value = size / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
    return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

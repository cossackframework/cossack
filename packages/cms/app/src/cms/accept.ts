export function wantsMarkdown(request: Request): boolean {
    const url = new URL(request.url);
    if (url.searchParams.get('format') === 'md' || url.searchParams.get('format') === 'markdown') return true;
    const accept = request.headers.get('accept') ?? '';
    if (!/text\/markdown/i.test(accept)) return false;
    const weight = (type: string) => {
        const match = new RegExp(`${type.replace('/', '\\/')}(?:;\\s*q=([0-9.]+))?`, 'i').exec(accept);
        return match ? Number(match[1] ?? 1) : 0;
    };
    return weight('text/markdown') > weight('text/html');
}

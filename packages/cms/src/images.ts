export const IMAGE_WIDTHS = Object.freeze([320, 640, 960, 1280, 1920, 2560] as const);

/** GIF keeps its animation and SVG scales by itself, so both are served as uploaded. */
export const TRANSFORMABLE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);

export interface ImageRect {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/** The crop is in source pixels. The focal point is 0 to 1 in each direction. */
export interface ImageEdits {
    readonly crop?: ImageRect;
    readonly focus?: { readonly x: number; readonly y: number };
}

export interface ImageSource {
    readonly id: string;
    readonly name: string;
    readonly contentType: string;
    readonly width: number | null;
    readonly height: number | null;
    readonly edits?: ImageEdits | null;
    /** Changes with the edits, so browsers do not reuse cached variants. */
    readonly version: number;
}

export function imageEditsProblems(edits: ImageEdits, width: number, height: number): string[] {
    const problems: string[] = [];
    if (edits.crop !== undefined) {
        const { x, y, width: w, height: h } = edits.crop;
        if (![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || w < 16 || h < 16 || x + w > width || y + h > height) problems.push('The crop must lie inside the image and be at least 16 pixels each way.');
    }
    if (edits.focus !== undefined) {
        const { x, y } = edits.focus;
        if (![x, y].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1)) problems.push('The focal point is two numbers from 0 to 1.');
    }
    return problems;
}

export function editedSize(image: Pick<ImageSource, 'width' | 'height' | 'edits'>): { width: number; height: number } | null {
    if (!image.width || !image.height) return null;
    const crop = image.edits?.crop;
    return crop ? { width: crop.width, height: crop.height } : { width: image.width, height: image.height };
}

export function variantWidth(width: number, widths: readonly number[] = IMAGE_WIDTHS): number {
    return widths.find(entry => entry >= width) ?? widths[widths.length - 1]!;
}

export function variantRect(image: Pick<ImageSource, 'width' | 'height' | 'edits'>, aspect?: number): ImageRect | null {
    if (!image.width || !image.height) return null;
    const base = image.edits?.crop ?? { x: 0, y: 0, width: image.width, height: image.height };
    if (!aspect || !Number.isFinite(aspect) || aspect <= 0) return base;
    const focus = image.edits?.focus ?? { x: 0.5, y: 0.5 };
    let width = base.width;
    let height = Math.round(width / aspect);
    if (height > base.height) { height = base.height; width = Math.round(height * aspect); }
    const centre = (start: number, size: number, part: number, at: number) => Math.min(Math.max(Math.round(start + size * at - part / 2), start), start + size - part);
    return { x: centre(base.x, base.width, width, focus.x), y: centre(base.y, base.height, height, focus.y), width, height };
}

export function transformable(contentType: string): boolean {
    return TRANSFORMABLE_TYPES.includes(contentType);
}

export function imageUrl(image: ImageSource, options: { width: number; height?: number }): string {
    const params = new URLSearchParams({ w: String(variantWidth(options.width)) });
    if (options.height) params.set('h', String(Math.max(1, Math.round(options.height * variantWidth(options.width) / options.width))));
    params.set('v', String(image.version));
    return `/media/${image.id}/${encodeURIComponent(image.name)}?${params}`;
}

export function imageSrcset(image: ImageSource, options: { aspect?: number; widths?: readonly number[] } = {}): string {
    const size = editedSize(image);
    if (!size || !transformable(image.contentType)) return '';
    const listed = options.widths?.length ? options.widths : IMAGE_WIDTHS;
    const widths: number[] = listed.filter(width => width < size.width);
    widths.push(Math.min(size.width, listed[listed.length - 1]!));
    return [...new Set(widths.map(width => variantWidth(width, listed)))].map(width => `${imageUrl(image, { width, ...(options.aspect ? { height: Math.round(width / options.aspect) } : {}) })} ${Math.min(width, size.width)}w`).join(', ');
}

export function wideSrcset(srcset: string, aspect = 16 / 9): string {
    return srcset.split(',').map(candidate => candidate.trim()).filter(Boolean).map(candidate => {
        const [url = '', size = ''] = candidate.split(/\s+/);
        const width = Number(/[?&]w=(\d+)/.exec(url)?.[1]);
        if (!width) return candidate;
        return `${url.replace(/([?&]w=\d+)/, `$1&h=${Math.max(1, Math.round(width / aspect))}`)} ${size}`.trim();
    }).join(', ');
}

export function imageWidths(text: string | undefined): readonly number[] {
    const widths = [...new Set((text ?? '').split(',').map(part => Number(part.trim())).filter(width => Number.isSafeInteger(width) && width >= 16 && width <= 8192))].sort((a, b) => a - b).slice(0, 12);
    return widths.length ? widths : IMAGE_WIDTHS;
}

export function blurredPlaceholder(placeholder: string, width: number | null, height: number | null): string {
    const w = width && width > 0 ? width : 16;
    const h = height && height > 0 ? height : 9;
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'><filter id='b' color-interpolation-filters='sRGB'><feGaussianBlur stdDeviation='${Math.max(w, h) / 40}'/><feComponentTransfer><feFuncA type='discrete' tableValues='1 1'/></feComponentTransfer></filter><image width='100%' height='100%' preserveAspectRatio='none' filter='url(#b)' href='${placeholder}'/></svg>`;
    return `url(data:image/svg+xml,${svg.replace(/[%#<>'"()\\\s]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)})`;
}

export function placeholderStyle(placeholder: string | null | undefined, width: number | null, height: number | null): string {
    return placeholder ? `background-image:${blurredPlaceholder(placeholder, width, height)};background-size:cover;background-repeat:no-repeat` : '';
}

/** Image `load` events do not bubble, so the script listens in the capture phase. */
export const PLACEHOLDER_SCRIPT = "addEventListener('load',function(e){var t=e.target;if(t&&t.tagName==='IMG'&&t.style.backgroundImage)t.style.backgroundImage=''},true)";

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Rgb = [number, number, number];

const read = (file: string) => readFileSync(new URL(`../src/theme/${file}`, import.meta.url), 'utf8');

function rgb(L: number, C: number, hue: number): Rgb {
    const a = C * Math.cos(hue * Math.PI / 180), b = C * Math.sin(hue * Math.PI / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map(value => {
        const channel = Math.min(1, Math.max(0, value));
        return channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
    }) as Rgb;
}

const over = (front: Rgb, back: Rgb, alpha: number) => front.map((value, index) => value * alpha + back[index]! * (1 - alpha)) as Rgb;
const luminance = (color: Rgb) => {
    const [r, g, b] = color.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one: Rgb, two: Rgb) => {
    const [light, dark] = [luminance(one), luminance(two)].sort((a, b) => b - a) as [number, number];
    return (light + 0.05) / (dark + 0.05);
};

function tokens(css: string, selector: ':root' | '.dark') {
    const block = css.split(`\n${selector} {`)[1]?.split('}')[0] ?? '';
    return Object.fromEntries([...block.matchAll(/--([\w-]+): oklch\(([\d.]+) ([\d.]+) ([\d.]+)\);/g)]
        .map(([, name, L, C, hue]) => [name!, rgb(Number(L), Number(C), Number(hue))]));
}

const AA = 4.5;

describe.each(['neutral', 'zinc', 'gray', 'slate', 'stone'])('contrast of the %s palette', palette => {
    it.each([':root', '.dark'] as const)('is AA for destructive buttons, badges and alerts in %s', selector => {
        const theme = { ...tokens(read('tokens.css'), selector), ...tokens(read(`themes/${palette}.css`), selector) };
        const color = theme.destructive!;
        for (const surface of ['background', 'card', 'popover']) {
            const back = theme[surface]!, tinted = over(color, back, 0.1);
            expect(contrast(color, back), `text on ${surface}`).toBeGreaterThanOrEqual(AA);
            expect(contrast(color, tinted), `button, badge and alert title on ${surface}`).toBeGreaterThanOrEqual(AA);
            expect(contrast(color, over(color, back, 0.2)), `hovered button on ${surface}`).toBeGreaterThanOrEqual(AA);
            expect(contrast(over(theme.foreground!, tinted, 0.8), tinted), `alert text on ${surface}`).toBeGreaterThanOrEqual(AA);
        }
        expect(contrast(color, over(color, theme.muted!, 0.1)), 'badge on muted').toBeGreaterThanOrEqual(AA);
        expect(contrast(theme['destructive-foreground']!, color), 'text on a solid fill').toBeGreaterThanOrEqual(AA);
    });
});

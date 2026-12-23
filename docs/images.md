---
title: "Image Optimization"
description: "Render responsive images with the Image helper and Cloudflare Image Resizing."
---

# Image Optimization

The `Image` helper renders an `<img>` tag. In production on Cloudflare, it can ask Cloudflare Image Resizing for the size and format that you set.

```typescript
import { Cossack, Page, Image, html } from '@cossackframework/core';

@Page()
export default class Hero extends Cossack {
    protected render() {
        return html`${Image({
            src: '/images/banner.jpg',
            width: 800,
            height: 400,
            fit: 'cover',
            alt: 'Welcome Banner',
            loading: 'eager',
        })}`;
    }
}
```

| Prop | Description |
| :--- | :--- |
| `src` | A path, an `http(s)` URL or an image data URI. Required |
| `width`, `height` | Size in pixels |
| `fit` | `cover`, `contain`, `scale-down`, `crop` or `pad`. See the [fit options](https://developers.cloudflare.com/images/optimization/features/#fit) |
| `quality` | 1 to 100 |
| `format` | `webp` or `avif` |
| `alt`, `class` | Attributes of the tag |
| `loading` | `lazy` (default) or `eager` |

An invalid value throws an error with a code such as `COSSACK_IMAGE_SOURCE_INVALID`. To check props without rendering, call `imageDiagnostics(props, { provider, development })`.

## Cloudflare Image Resizing

1. Enable Image Resizing for your zone in Cloudflare. For remote images, also allow their sources.
2. Set this variable where `vite build` runs, for example in `.env`. A `vars` entry in `wrangler.jsonc` has no effect, because Vite reads the value at build time.

```bash
VITE_COSSACK_IMAGE_PROVIDER=cloudflare
```

The image `/images/banner.jpg` with `width: 800` then loads from `/cdn-cgi/image/width=800/images/banner.jpg`.

Development, and production without this variable, use the original `src`.

## Build Time Optimization

On other hosts, create the resized files with the CLI. It needs ImageMagick (`brew install imagemagick`, `sudo apt-get install imagemagick` or `choco install imagemagick`).

```bash
cossack image optimize
cossack image optimize --format avif --quality 85
cossack image optimize --dry-run
```

The command finds the `Image({ src, width })` calls in `src/` and writes a resized copy of each local file in `public/`:

```
Image({ src: '/img/hero.png', width: 800 })               ->  public/img/hero-800.webp
Image({ src: '/img/hero.png', width: 800, height: 600 })  ->  public/img/hero-800x600.webp
```

`Image` does not switch to the new file. To use it, write its path in `src`.

| Option | Description |
| :--- | :--- |
| `--format <webp\|avif>` | Output format (default: `webp`) |
| `--quality <0-100>` | Output quality (default: `80`) |
| `--dry-run` | Lists the files without writing them |

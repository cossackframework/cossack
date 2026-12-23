import type { MarkdownFrontmatter } from './markdown-frontmatter.js';
import { classifyRoute } from './route-ids.js';
import type { Cossack, PageOptions } from '@cossackframework/core';

export type { PageOptions, SsgOptions } from '@cossackframework/core';

export interface SsgRoute {
  routePath: string;
  filePath: string;
  component: new () => Cossack;
  pageOptions?: PageOptions;
  frontmatter?: MarkdownFrontmatter;
}

export interface SitemapOptions {
  baseUrl: string;
  defaultPriority?: number;
  defaultChangefreq?: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  lastmod?: Date;
}

export interface SitemapEntry {
  loc: string;
  lastmod?: string;
  changefreq?: string;
  priority?: number;
}

function shouldExcludeRoute(routePath: string): boolean {
  let path = routePath;
  if (/^https?:\/\//.test(path)) {
    try { path = new URL(path).pathname; } catch { return false; }
  }
  if (!path.startsWith('/')) path = '/' + path;
  if (path !== '/' && path.endsWith('/')) path = path.replace(/\/+$/, '') || '/';
  return classifyRoute(path) !== 'page';
}

function formatDate(date: Date): string {
  return date.toISOString().split('T')[0];
}

export function generateSitemap(
  routes: SsgRoute[],
  options: SitemapOptions
): string {
  const {
    baseUrl,
    defaultPriority = 0.5,
    defaultChangefreq = 'weekly',
    lastmod = new Date(),
  } = options;

  const lastmodStr = formatDate(lastmod);

  const entries: SitemapEntry[] = routes
    .filter((route) => !shouldExcludeRoute(route.routePath))
    .map((route) => {
      let routePath = route.routePath;
      if (!routePath.startsWith('/')) {
        routePath = '/' + routePath;
      }

      if (routePath !== '/' && routePath.endsWith('/')) {
        routePath = routePath.slice(0, -1);
      }

      return {
        loc: `${baseUrl.replace(/\/$/, '')}${routePath}`,
        lastmod: lastmodStr,
        changefreq: defaultChangefreq,
        priority:
          routePath === '/'
            ? 1.0
            : defaultPriority,
      };
    });

  const urlEntries = entries
    .map(
      (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <lastmod>${entry.lastmod}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries}
</urlset>`;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function generateSitemapIndex(
  sitemaps: { loc: string; lastmod: Date }[],
  options: Pick<SitemapOptions, 'baseUrl'>
): string {
  const lastmodStrs = sitemaps.map((s) => formatDate(s.lastmod));

  const sitemapEntries = sitemaps
    .map(
      (sitemap, i) => `  <sitemap>
    <loc>${escapeXml(sitemap.loc)}</loc>
    <lastmod>${lastmodStrs[i]}</lastmod>
  </sitemap>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapEntries}
</sitemapindex>`;
}

export function generateSitemapFromUrls(
  urls: string[],
  options: SitemapOptions
): string {
  const {
    baseUrl,
    defaultPriority = 0.5,
    defaultChangefreq = 'weekly',
    lastmod = new Date(),
  } = options;

  const lastmodStr = formatDate(lastmod);

  const entries: SitemapEntry[] = urls
    .filter((url) => !shouldExcludeRoute(url))
    .map((url) => {
      if (/^https?:\/\//.test(url)) {
        const canonical = new URL(url);
        if (canonical.username || canonical.password) throw new Error('Sitemap canonical URLs must not contain credentials.');
        return { loc: canonical.href, lastmod: lastmodStr, changefreq: defaultChangefreq, priority: defaultPriority };
      }
      let routePath = url;
      if (!routePath.startsWith('/')) {
        routePath = '/' + routePath;
      }
      if (routePath !== '/' && routePath.endsWith('/')) {
        routePath = routePath.slice(0, -1);
      }

      return {
        loc: `${baseUrl.replace(/\/$/, '')}${routePath}`,
        lastmod: lastmodStr,
        changefreq: defaultChangefreq,
        priority: routePath === '/' ? 1.0 : defaultPriority,
      };
    });

  const urlEntries = entries
    .map(
      (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <lastmod>${entry.lastmod}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries}
</urlset>`;
}

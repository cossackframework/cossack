import fs from 'node:fs/promises';
import path from 'node:path';
import { buildEffectiveRouteModel } from './scan-routes.js';

const LINK = /<a\b[^>]*?\shref="(\/(?!\/)[^"$]*)"/g;
const SOURCE = /\.m?ts$/;
const TEST = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec|d)\.m?ts$/;

const filesIn = async directory => (await fs.readdir(directory, { recursive: true, withFileTypes: true }).catch(() => []))
  .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));

const pattern = route => new RegExp(`^${route.split('/').filter(Boolean).map(part => part === '*' || /\{\.[*+]\}/.test(part) ? '/.*'
  : part.startsWith(':') ? part.endsWith('?') ? '(?:/[^/]+)?' : '/[^/]+'
    : `/${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).join('')}/?$`);

/** Finds links in templates to addresses that no page, endpoint or public file answers. */
export async function checkLinks(root) {
  const sources = (await filesIn(path.join(root, 'src'))).filter(file => SOURCE.test(file) && !TEST.test(path.relative(root, file).split(path.sep).join('/')));
  const texts = await Promise.all(sources.map(file => fs.readFile(file, 'utf8')));
  const links = texts.flatMap((text, index) => [...text.matchAll(LINK)].map(match => ({
    href: match[1], address: match[1].split(/[?#]/)[0], file: path.relative(root, sources[index]).split(path.sep).join('/'),
    line: text.slice(0, match.index + match[0].lastIndexOf('href=')).split('\n').length,
  })));
  if (!links.length) return [];
  const { pages } = await buildEffectiveRouteModel(root);
  const routes = pages.filter(page => page.addressable !== false).map(page => pattern(page.route));
  const publicFiles = new Set((await filesIn(path.join(root, 'public'))).map(file => `/${path.relative(path.join(root, 'public'), file).split(path.sep).join('/')}`));
  // The entry can add routes of its own, such as app.get('/health').
  const entry = texts[sources.indexOf(path.join(root, 'src/index.ts'))] ?? '';
  const locales = (await fs.readdir(path.join(root, 'src/lang')).catch(() => [])).map(name => name.replace(/\.\w+$/, ''));
  const known = address => routes.some(route => route.test(address)) || publicFiles.has(address) || address.startsWith('/@')
    || [`'${address}'`, `"${address}"`].some(text => entry.includes(text)) || locales.includes(address.split('/')[1]);
  return links.filter(link => !known(link.address)).map(({ href, file, line }) => ({
    code: 'COSSACK_LINK_UNKNOWN', severity: 'warning', file, line, message: `No page or public file answers ${href}.`,
  }));
}

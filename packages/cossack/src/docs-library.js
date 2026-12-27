import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COSSACK_PACKAGES, readInstalledPackage } from './installed-packages.js';

/** The published package has a copy of the docs. A workspace reads the originals. */
const FOLDERS = ['../docs/', '../../../docs/'].map(folder => fileURLToPath(new URL(folder, import.meta.url)));
const HIDDEN = new Set(['contributions', 'motivation']);
const RESULTS = 8;

const unknown = (code, message) => Object.assign(new Error(message), { code });
export const sectionId = heading => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');

async function docsFolder() {
  for (const folder of FOLDERS) if (await fs.access(path.join(folder, 'index.md')).then(() => true, () => false)) return folder;
  throw unknown('COSSACK_DOCS_MISSING', 'The documentation of the CLI package is missing. Install the cossack package again.');
}

function parsePage(page, source) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(source);
  const value = name => new RegExp(`^${name}:\\s*(['"]?)(.*?)\\1\\s*$`, 'm').exec(front?.[1] ?? '')?.[2] ?? '';
  return { page, title: value('title') || page, description: value('description'), markdown: source.slice(front?.[0].length ?? 0).trim() };
}

/** The usage guides that come with each installed package, as pages such as `ui/typed-tabs`. */
async function packageGuides(root) {
  const guides = [];
  for (const name of COSSACK_PACKAGES) {
    const installed = await readInstalledPackage(root, name).catch(() => null);
    if (!installed) continue;
    const file = await fs.readFile(path.join(installed.folder, 'agent-docs.json'), 'utf8').then(JSON.parse).catch(() => null);
    for (const guide of Array.isArray(file?.guides) ? file.guides : []) {
      guides.push({ page: `${name.replace('@cossackframework/', '')}/${guide.id}`, title: guide.title, description: guide.summary, guide: true,
        markdown: [`# ${guide.title}`, guide.summary, `Import from ${guide.imports.map(item => `\`${item}\``).join(', ')}.`, guide.markdown,
          ...(guide.examples ?? []).map(example => `\`\`\`ts\n${example.source.trim()}\n\`\`\``)].join('\n\n') });
    }
  }
  return guides;
}

export async function readPages(root) {
  const folder = await docsFolder();
  const files = (await fs.readdir(folder, { recursive: true })).map(name => name.split(path.sep).join('/')).filter(name => name.endsWith('.md')).sort();
  const pages = await Promise.all(files.map(async file => parsePage(file.slice(0, -3), await fs.readFile(path.join(folder, file), 'utf8'))));
  return [...pages.filter(({ page }) => !HIDDEN.has(page)), ...(root ? await packageGuides(root) : [])];
}

export function sectionsOf({ page, title, markdown }) {
  const sections = [{ page, title, section: '', heading: title, level: 1, lines: [] }];
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const match = fenced ? null : /^(#{1,4}) (.+)$/.exec(line);
    if (match && match[1].length > 1) sections.push({ page, title, section: sectionId(match[2]), heading: match[2], level: match[1].length, lines: [line] });
    else sections.at(-1).lines.push(line);
  }
  return sections;
}

export async function readPage(root, target) {
  const [name, section] = target.replace(/^\/?(?:docs\/)?|\.md(?=#|$)/g, '').split('#');
  const pages = await readPages(root);
  const found = pages.find(({ page }) => page === name) ?? pages.find(({ page }) => page === `${name}/index`);
  if (!found) {
    const close = searchPages(pages, name.replace(/[-/]/g, ' ')).map(item => item.page);
    throw unknown('COSSACK_DOCS_PAGE_UNKNOWN', `There is no page '${name}'.${close.length ? ` Similar pages: ${[...new Set(close)].slice(0, 4).join(', ')}.` : ''}`);
  }
  const { page, title, description, markdown } = found;
  if (!section) return { page, title, description, markdown };
  const sections = sectionsOf(found);
  const start = sections.findIndex(item => item.section === section);
  if (start < 0) throw unknown('COSSACK_DOCS_PAGE_UNKNOWN', `The page '${page}' has no section '${section}'. Sections: ${sections.filter(item => item.section).map(item => item.section).join(', ')}.`);
  let end = start + 1;
  while (end < sections.length && sections[end].level > sections[start].level) end++;
  return { page, section, title: sections[start].heading, description, markdown: sections.slice(start, end).flatMap(item => item.lines).join('\n').trim() };
}

const STOP = new Set('a an and are as at be by can do does for from how i in is it of on or the this to use what when with'.split(' '));
const stem = word => word.length > 3 ? word.replace(/(?:ies|y)$/, 'i').replace(/(?:ing|ed|es|s)$/, '') : word;
export const words = text => text.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const terms = text => words(text).map(stem);

function snippet(lines, wanted) {
  let fenced = false;
  const readable = lines.filter(line => {
    const fence = /^\s*```/.test(line);
    if (fence) fenced = !fenced;
    return !fence && !fenced && line.trim() && !/^\s*(?:#|\|?\s*:?-{3})/.test(line);
  });
  const prose = readable.length ? readable : lines.filter(line => line.trim() && !/^\s*(?:```|#)/.test(line));
  const score = line => { const have = new Set(terms(line)); return wanted.filter(term => have.has(term)).length; };
  const best = prose.reduce((top, line) => score(line) > score(top) ? line : top, prose[0] ?? '').trim();
  return best.length > 240 ? `${best.slice(0, 239)}…` : best;
}

/** The sections that fit the words best. */
export function searchPages(pages, query, limit = RESULTS) {
  const wanted = [...new Set(terms(query).filter((_, index) => !STOP.has(words(query)[index])))];
  if (!wanted.length) return [];
  const sections = pages.flatMap(sectionsOf).map(section => {
    const counts = new Map();
    for (const term of terms(section.lines.join('\n'))) counts.set(term, (counts.get(term) ?? 0) + 1);
    return { ...section, counts, heads: new Set(terms(section.heading)), titles: new Set(terms(`${section.title} ${section.page}`)) };
  });
  const rarity = new Map(wanted.map(term => [term, Math.log(1 + sections.length / (1 + sections.filter(item => item.counts.has(term) || item.heads.has(term)).length))]));
  return sections.map(section => {
    let score = 0, matched = 0;
    for (const term of wanted) {
      const count = section.counts.get(term) ?? 0, head = section.heads.has(term), title = section.titles.has(term);
      if (count || head || title) matched++;
      score += rarity.get(term) * (count / (count + 1.2) + (head ? 2 : 0) + (title ? 1.5 : 0));
    }
    // The CMS pages use most words of the framework too.
    const other = section.page.startsWith('cms/') && !wanted.includes('cm') ? 0.6 : section.page.includes('/') ? 0.85 : 1;
    return { section, score: score * other * (matched / wanted.length) ** 2 };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
    .map(({ section }) => ({ page: section.page, ...(section.section ? { section: section.section } : {}), title: section.title,
      ...(section.section ? { heading: section.heading } : {}), text: snippet(section.lines, wanted),
      read: `cossack docs ${section.page}${section.section ? `#${section.section}` : ''}` }));
}

/** What an error code means, where it comes from, and the docs that describe it. */
export async function explainCode(root, value) {
  const codes = JSON.parse(await fs.readFile(new URL('../error-codes.json', import.meta.url), 'utf8'));
  const code = value.trim().toUpperCase().replace(/^\[|\]$/g, '');
  const known = codes[code] ?? codes[`COSSACK_${code}`];
  const name = codes[code] ? code : `COSSACK_${code}`;
  if (!known) {
    if (/^TS\d+$/.test(code)) throw unknown('COSSACK_CODE_UNKNOWN', `${code} is an error of the TypeScript compiler. Its message is in the output of cossack typecheck.`);
    const pairs = text => new Set([...text.replace(/^COSSACK_/, '')].map((letter, index, all) => letter + (all[index + 1] ?? '')));
    const wanted = pairs(code);
    const close = Object.keys(codes).map(item => {
      const have = pairs(item);
      return [item, 2 * [...wanted].filter(pair => have.has(pair)).length / (wanted.size + have.size)];
    }).filter(([, score]) => score > 0.4).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([item]) => item);
    throw unknown('COSSACK_CODE_UNKNOWN', `'${value}' is not a code of this version.${close.length ? ` Similar codes: ${close.join(', ')}.` : ''}`);
  }
  const docs = await Promise.all((known.docs ?? []).slice(0, 3).map(async target => {
    const page = await readPage(root, target).catch(() => null);
    if (!page) return null;
    const lines = page.markdown.split('\n');
    const row = lines.find(line => line.startsWith('|') && line.includes(name));
    return { read: `cossack docs ${target.replace('.md', '')}`, title: page.title,
      ...(row ? { text: row.split('|').map(cell => cell.trim()).filter(cell => cell && !cell.includes(name)).join(' ') } : {}) };
  }));
  return { code: name, packages: known.packages, messages: known.messages, ...(known.help ? { help: known.help } : {}), docs: docs.filter(Boolean) };
}

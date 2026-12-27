import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createClient, isLocalAddress, resolveTarget } from './client.js';
import { mimeType } from './mime.js';
import { contentBlocks } from './wordpress-blocks.js';

export { contentBlocks };

const coded = (code, message) => Object.assign(new Error(message), { code });

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

function tagText(xml, name) {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return match ? decode(match[1]) : '';
}

function decode(text) {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(text);
  const raw = cdata ? cdata[1] : text;
  return raw.replace(/&(amp|lt|gt|quot|apos|#39|#(\d+)|#x([0-9a-fA-F]+));/g, (whole, name, decimal, hex) =>
    decimal ? String.fromCodePoint(Number(decimal)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ENTITIES[name] ?? whole);
}

function all(xml, name) {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'))].map(match => match[0]);
}

function dateOf(text) {
  const parsed = text && !text.startsWith('0000') ? Date.parse(`${text.replace(' ', 'T')}Z`) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseWxr(xml) {
  if (typeof xml !== 'string' || !/<rss[\s>]/.test(xml) || !/xmlns:wp=/.test(xml)) throw coded('COSSACK_CMS_IMPORT_INVALID', 'The file is not a WordPress export (WXR).');
  const channel = xml.replace(/<item>[\s\S]*?<\/item>/g, '');
  const categories = all(channel, 'wp:category').map(entry => ({
    slug: tagText(entry, 'wp:category_nicename'), name: tagText(entry, 'wp:cat_name') || tagText(entry, 'wp:category_nicename'),
    parent: tagText(entry, 'wp:category_parent') || null, description: tagText(entry, 'wp:category_description'),
  })).filter(entry => entry.slug);
  const tags = all(channel, 'wp:tag').map(entry => ({ slug: tagText(entry, 'wp:tag_slug'), name: tagText(entry, 'wp:tag_name') || tagText(entry, 'wp:tag_slug'), parent: null, description: tagText(entry, 'wp:tag_description') })).filter(entry => entry.slug);
  const authors = all(channel, 'wp:author').map(entry => ({ login: tagText(entry, 'wp:author_login'), email: tagText(entry, 'wp:author_email'), name: tagText(entry, 'wp:author_display_name') }));
  const items = all(xml, 'item').map(item => {
    const terms = [...item.matchAll(/<category\s+domain="([^"]+)"\s+nicename="([^"]+)"[^>]*>([\s\S]*?)<\/category>/g)];
    return {
      title: tagText(item, 'title'), slug: tagText(item, 'wp:post_name'), type: tagText(item, 'wp:post_type'), status: tagText(item, 'wp:status'),
      date: dateOf(tagText(item, 'wp:post_date_gmt')) ?? dateOf(tagText(item, 'wp:post_date')), link: tagText(item, 'link'), content: tagText(item, 'content:encoded'), excerpt: tagText(item, 'excerpt:encoded'),
      categories: terms.filter(term => term[1] === 'category').map(term => term[2]), tags: terms.filter(term => term[1] === 'post_tag').map(term => term[2]),
      id: tagText(item, 'wp:post_id'), parent: tagText(item, 'wp:post_parent'), order: Number(tagText(item, 'wp:menu_order')) || 0, attachment: tagText(item, 'wp:attachment_url'),
      password: tagText(item, 'wp:post_password'), author: tagText(item, 'dc:creator'), commentsOpen: tagText(item, 'wp:comment_status') !== 'closed',
      meta: Object.fromEntries(all(item, 'wp:postmeta').map(entry => [tagText(entry, 'wp:meta_key'), tagText(entry, 'wp:meta_value')])),
      comments: all(item, 'wp:comment').map(entry => ({
        id: tagText(entry, 'wp:comment_id'), parent: tagText(entry, 'wp:comment_parent'), author: tagText(entry, 'wp:comment_author'), email: tagText(entry, 'wp:comment_author_email'),
        url: tagText(entry, 'wp:comment_author_url'), date: dateOf(tagText(entry, 'wp:comment_date_gmt') || tagText(entry, 'wp:comment_date')), content: tagText(entry, 'wp:comment_content'),
        approved: tagText(entry, 'wp:comment_approved'), type: tagText(entry, 'wp:comment_type'),
      })),
    };
  });
  return { title: tagText(channel, 'title'), link: tagText(channel, 'link'), authors, categories, tags, items };
}

const STATUS = { publish: 'published', future: 'scheduled', draft: 'draft', 'auto-draft': 'draft', pending: 'pending', private: 'draft' };

const hostOf = url => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return null; } };

/** Finds a library file by its WordPress ID or by any of its addresses, such as a smaller size. */
function mediaLibrary() {
  const ids = new Map();
  const urls = new Map();
  const keys = url => {
    try {
      const { host, pathname } = new URL(url.startsWith('//') ? `https:${url}` : url);
      const key = `${host.replace(/^www\./, '')}${decodeURI(pathname)}`;
      return [key, key.replace(/-\d+x\d+(\.[a-z0-9]+)$/i, '$1'), key.replace(/(?:-\d+x\d+)?(\.[a-z0-9]+)$/i, '-scaled$1'), key.replace(/-scaled(\.[a-z0-9]+)$/i, '$1')];
    } catch { return []; }
  };
  return {
    add(id, url, file) { if (id) ids.set(id, file); const [key] = keys(url); if (key) urls.set(key, file); },
    byId: id => ids.get(String(id)),
    byUrl: url => keys(url ?? '').map(key => urls.get(key)).find(Boolean),
    get size() { return urls.size; },
  };
}

const commentText = html => html.replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#0?39|nbsp|#(\d+));/g, (whole, name, code) => code ? String.fromCodePoint(Number(code)) : { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }[name] ?? "'").trim();
const COMMENT_STATUS = { 1: 'approved', approved: 'approved', 0: 'pending', hold: 'pending' };

function pathOf(link) {
  try { return new URL(link).pathname.replace(/\/+$/, '') || '/'; } catch { return null; }
}

export async function importWxr(data, request, options = {}) {
  const posts = options.posts ?? 'posts';
  const pages = options.pages ?? 'pages';
  const report = { terms: 0, media: 0, entries: 0, comments: 0, redirects: 0, skipped: [], dryRun: options.dryRun === true };
  /** What an earlier run of this import made, so that a second run continues. */
  const done = options.state ?? { media: {}, entries: {}, comments: {} };
  const save = options.save ?? (async () => {});
  const progress = options.progress ?? (() => {});
  const collections = (await request('GET', '/api/cms/collections')).items;
  const collection = name => collections.find(entry => entry.name === name);
  if (!collection(posts)) throw coded('COSSACK_CMS_IMPORT_COLLECTION', `No collection named ${posts}; pass --posts <collection>.`);
  const termIds = { categories: new Map(), tags: new Map() };
  for (const [taxonomy, declared] of [['categories', data.categories], ['tags', data.tags]]) {
    if (!declared.length) continue;
    const existing = await request('GET', `/api/cms/terms/${taxonomy}?perPage=200`).catch(() => ({ items: [] }));
    for (const term of existing.items ?? []) termIds[taxonomy].set(term.slug, term.id);
    const pending = [...declared];
    let moved = true;
    while (pending.length && moved) {
      moved = false;
      for (const term of [...pending]) {
        if (termIds[taxonomy].has(term.slug)) { pending.splice(pending.indexOf(term), 1); moved = true; continue; }
        if (term.parent && !termIds[taxonomy].has(term.parent)) continue;
        if (!report.dryRun) {
          const created = await request('POST', `/api/cms/terms/${taxonomy}`, { name: term.name, slug: term.slug, ...(term.description ? { description: term.description } : {}), ...(term.parent ? { parent: termIds[taxonomy].get(term.parent) } : {}) }).catch(error => { report.skipped.push(`${taxonomy} ${term.slug}: ${error.message}`); return null; });
          if (created) termIds[taxonomy].set(term.slug, created.id ?? created.term?.id ?? term.slug);
        } else termIds[taxonomy].set(term.slug, `dry:${term.slug}`);
        report.terms++;
        pending.splice(pending.indexOf(term), 1);
        moved = true;
      }
    }
    for (const term of pending) report.skipped.push(`${taxonomy} ${term.slug}: its parent ${term.parent} was not found`);
  }
  const media = mediaLibrary();
  const attachments = data.items.filter(item => item.type === 'attachment' && item.attachment);
  if (options.upload && attachments.length) {
    const queue = [...attachments];
    const work = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const key = item.id || item.attachment;
        let file = done.media[key];
        if (!file && !report.dryRun) {
          try { file = await options.upload({ url: item.attachment, title: item.title, alt: item.meta?._wp_attachment_image_alt ?? '', caption: item.excerpt.replace(/<[^>]+>/g, '').trim() }); }
          catch (error) { report.skipped.push(`media ${item.attachment}: ${error.message}`); continue; }
          done.media[key] = file;
          await save();
        }
        media.add(item.id, item.attachment, file ?? { id: `dry-${key}`, url: item.attachment, contentType: mimeType(item.attachment) });
        report.media++;
        if (report.media % 25 === 0) progress(`${report.media} of ${attachments.length} media files`);
      }
    };
    await Promise.all(Array.from({ length: 4 }, work));
  } else if (attachments.length) report.skipped.push(`${attachments.length} media file(s): --no-media; the content links to the old site`);
  const patterns = new Map(data.items.filter(item => item.type === 'wp_block').map(item => [item.id, item.content]));
  const people = new Map();
  if (data.authors.length && (collection(posts).fields ?? []).some(entry => entry.name === 'authors')) {
    for (const author of data.authors) {
      if (!author.email) continue;
      const found = await request('GET', `/api/cms/users?q=${encodeURIComponent(author.email)}&perPage=20`).catch(() => null);
      const user = found?.items?.find(entry => entry.email?.toLowerCase() === author.email.toLowerCase());
      if (user) people.set(author.login, user.id);
      else report.skipped.push(`author ${author.name || author.login}: no user with that email address, so the entries get no author`);
    }
  }
  const origin = hostOf(data.link);
  const entryIds = new Map();
  const hasField = (name, field) => (collection(name)?.fields ?? []).some(entry => entry.name === field);
  const isParent = value => value && value !== '0';
  const importable = [];
  for (const item of data.items) {
    if (item.type === 'attachment' || item.type === 'wp_block') continue;
    const target = item.type === 'post' ? posts : item.type === 'page' ? pages : null;
    if (!target || !collection(target)) { report.skipped.push(`${item.type || 'item'} "${item.title}": not a post or page`); continue; }
    if (!STATUS[item.status]) { report.skipped.push(`${item.type} "${item.title}": status ${item.status}`); continue; }
    importable.push({ item, target, nested: isParent(item.parent) && hasField(target, 'parent') });
  }
  const exported = new Map(importable.map(entry => [entry.item.id, entry]));
  const pending = [...importable];
  for (let moved = true; pending.length && moved;) {
    moved = false;
    for (const entry of [...pending]) {
      const parentEntry = entry.nested ? exported.get(entry.item.parent) : undefined;
      if (parentEntry && parentEntry.target === entry.target && !entryIds.has(entry.item.parent) && pending.includes(parentEntry)) continue;
      pending.splice(pending.indexOf(entry), 1);
      moved = true;
      await importEntry(entry);
    }
  }
  for (const entry of pending) await importEntry(entry);

  async function importEntry({ item, target, nested }) {
    const label = `${item.type} "${item.title}"`;
    const earlier = done.entries[item.id];
    if (earlier) {
      entryIds.set(item.id, earlier);
      await importComments(item, target, earlier);
      return;
    }
    let status = STATUS[item.status];
    const fields = { title: item.title || '(untitled)', slug: item.slug || undefined, status, content: contentBlocks(item.content, { media, origin, patterns, note: text => report.skipped.push(`${label}: ${text}`) }), excerpt: item.excerpt.replace(/<[^>]+>/g, '').trim() };
    if (item.password) {
      if (hasField(target, 'password')) fields.password = item.password;
      else if (status === 'published' || status === 'scheduled') {
        fields.status = status = 'draft';
        report.skipped.push(`${item.type} "${item.title}": password protected in WordPress, and ${target} has no password field; imported as a draft`);
      }
    }
    if (item.date && (status === 'published' || status === 'scheduled')) fields.publishedAt = item.date;
    if (item.type === 'post') {
      const declared = collection(target);
      const taxonomies = (declared.taxonomies ?? []).concat();
      if (taxonomies.includes('categories')) fields.categories = item.categories.map(slug => termIds.categories.get(slug)).filter(Boolean);
      if (taxonomies.includes('tags')) fields.tags = item.tags.map(slug => termIds.tags.get(slug)).filter(Boolean);
    }
    if (item.type === 'page') fields.menuOrder = item.order;
    const image = media.byId(item.meta?._thumbnail_id ?? '');
    if (image && hasField(target, 'featuredImage')) fields.featuredImage = image.id;
    if (!item.commentsOpen && hasField(target, 'commentsOpen')) fields.commentsOpen = false;
    if (people.has(item.author) && hasField(target, 'authors')) fields.authors = [people.get(item.author)];
    const seo = { title: item.meta?._yoast_wpseo_title ?? item.meta?.rank_math_title, description: item.meta?._yoast_wpseo_metadesc ?? item.meta?.rank_math_description };
    // A title with a variable such as %%sitename%% only works in the WordPress plugin.
    const kept = Object.entries(seo).filter(([, value]) => value && !/%/.test(value));
    if (kept.length && hasField(target, 'seo')) fields.seo = Object.fromEntries(kept);
    if (nested) {
      const parent = entryIds.get(item.parent);
      if (parent && exported.get(item.parent)?.target === target) fields.parent = parent;
      else report.skipped.push(`parent of ${item.type} "${item.title}": WordPress item ${item.parent} was not imported into ${target}; the entry is at the top level`);
    }
    let created = null;
    if (!report.dryRun) {
      created = await request('POST', `/api/cms/content/${target}`, fields).catch(error => { report.skipped.push(`${item.type} "${item.title}": ${error.message}`); return null; });
      if (!created) return;
    }
    const id = created?.item?.id ?? `dry:${item.id}`;
    if (item.id) {
      entryIds.set(item.id, id);
      if (created) { done.entries[item.id] = id; await save(); }
    }
    report.entries++;
    if (report.entries % 25 === 0) progress(`${report.entries} of ${importable.length} entries`);
    const oldPath = pathOf(item.link);
    const newUrl = created?.item?.url ?? null;
    const newPath = newUrl ? pathOf(newUrl.startsWith('/') ? `https://x${newUrl}` : newUrl) : null;
    if (oldPath && newPath && oldPath !== newPath && oldPath !== '/' && status === 'published') {
      if (!report.dryRun) await request('POST', '/api/cms/redirects', { source: oldPath, target: newPath, status: 301, note: 'WordPress import' }).catch(error => { report.skipped.push(`redirect ${oldPath}: ${error.message}`); return null; });
      report.redirects++;
    }
    await importComments(item, target, id);
  }

  async function importComments(item, target, entry) {
    if (options.comments === false || !item.comments?.length || done.comments[item.id]?.done) return;
    const comments = item.comments.filter(comment => (!comment.type || comment.type === 'comment') && COMMENT_STATUS[comment.approved]).map(comment => ({
      key: comment.id, parent: comment.parent && comment.parent !== '0' ? comment.parent : null, authorName: comment.author.slice(0, 100), authorEmail: comment.email, authorUrl: comment.url,
      content: [...commentText(comment.content)].slice(0, 5000).join(''), status: COMMENT_STATUS[comment.approved], createdAt: comment.date ?? item.date ?? Date.now(),
    })).filter(comment => comment.content);
    if (!comments.length) return;
    if (!report.dryRun) {
      const { at: from, ids } = done.comments[item.id] ?? { at: 0, ids: {} };
      for (let at = from; at < comments.length; at += 100) {
        const batch = comments.slice(at, at + 100).map(comment => ({ ...comment, parent: comment.parent ? ids[comment.parent] ?? comment.parent : null }));
        const result = await request('POST', '/api/cms/comments/import', { collection: target, entry, comments: batch }).catch(error => { report.skipped.push(`comments of ${item.type} "${item.title}": ${error.message}`); return null; });
        if (!result) return;
        Object.assign(ids, result.ids);
        report.comments += Object.keys(result.ids).length;
        for (const problem of result.errors ?? []) report.skipped.push(`comment on "${item.title}": ${problem}`);
        if (item.id) { done.comments[item.id] = at + 100 < comments.length ? { at: at + 100, ids } : { done: true }; await save(); }
      }
    } else report.comments += comments.length;
  }
  return report;
}

export async function importWxrCommand({ positionals = [], flags, env = process.env, cwd = process.cwd(), out = () => {}, fetch = globalThis.fetch }) {
  const file = positionals[0];
  if (!file) throw coded('COSSACK_CMS_IMPORT_FILE', 'Pass the export file: cossack cms import wxr <file.xml>.');
  const xml = await fs.readFile(path.resolve(cwd, file), 'utf8').catch(() => { throw coded('COSSACK_CMS_IMPORT_FILE', `Cannot read ${file}.`); });
  const data = parseWxr(xml);
  const target = await resolveTarget({ flags, env, cwd, needToken: true });
  const client = createClient({ url: target.url, site: target.site, token: target.token, fetch });
  const request = async (method, requestPath, body) => (await client.request(method, requestPath, body === undefined ? {} : { body })).data;
  const dryRun = flags['dry-run'] === true;
  const stateFile = path.resolve(cwd, `${file}.import.json`);
  const source = createHash('sha256').update(xml).digest('hex');
  const site = `${client.origin}${client.site ? `#${client.site}` : ''}`;
  const stored = await fs.readFile(stateFile, 'utf8').then(JSON.parse).catch(() => null);
  const state = stored?.source === source && stored.site === site ? stored : { source, site, media: {}, entries: {}, comments: {} };
  if (state === stored) out(`Continuing the import that ${path.basename(stateFile)} describes. Delete that file to start again.`);
  let writing = Promise.resolve();
  const save = () => { writing = writing.then(() => fs.writeFile(stateFile, JSON.stringify(state))); return writing; };
  const local = isLocalAddress(data.link || 'http://localhost');
  const upload = async ({ url, title, alt, caption }) => {
    if (!/^https?:\/\//i.test(url) || (!local && isLocalAddress(url))) throw new Error('the address cannot be downloaded');
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) }).catch(error => { throw new Error(`the download failed: ${error?.cause?.message ?? error.message}`); });
    if (!response.ok) throw new Error(`the download answered HTTP ${response.status}`);
    const name = decodeURIComponent(new URL(url).pathname.split('/').at(-1)) || 'file';
    const form = new FormData();
    form.append('file', new File([await response.arrayBuffer()], name, { type: mimeType(name) }));
    const uploaded = (await client.request('POST', '/api/cms/media', { form })).data.files[0];
    const details = Object.fromEntries(Object.entries({ title: title?.slice(0, 200), alt: alt?.slice(0, 500), caption: caption?.slice(0, 1000) }).filter(([, value]) => value));
    if (Object.keys(details).length) await client.request('PATCH', `/api/cms/media/${uploaded.id}`, { body: details });
    return { id: uploaded.id, url: uploaded.url, contentType: uploaded.contentType, alt: details.alt ?? '' };
  };
  out(`Importing ${data.items.length} item(s) and ${data.categories.length + data.tags.length} term(s) from "${data.title}"${dryRun ? ' (dry run)' : ''}…`);
  const report = await importWxr(data, request, { dryRun, posts: flags.posts, pages: flags.pages, state, save, comments: flags['no-comments'] !== true, progress: out, ...(flags['no-media'] === true ? {} : { upload }) });
  out(`${report.dryRun ? 'Would import' : 'Imported'} ${report.entries} entr(ies), ${report.media} media file(s), ${report.comments} comment(s), ${report.terms} term(s) and ${report.redirects} redirect(s).`);
  for (const line of report.skipped) out(`Note: ${line}`);
  return report;
}

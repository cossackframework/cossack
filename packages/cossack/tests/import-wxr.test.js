import { describe, expect, it } from 'vitest';
import { importWxr, parseWxr } from '../src/cms/import-wxr.js';

const WXR = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
  <title>Old Blog</title>
  <link>https://old.example.com</link>
  <wp:author><wp:author_login><![CDATA[ada]]></wp:author_login><wp:author_email><![CDATA[ada@example.com]]></wp:author_email><wp:author_display_name><![CDATA[Ada]]></wp:author_display_name></wp:author>
  <wp:category><wp:term_id>3</wp:term_id><wp:category_nicename><![CDATA[news]]></wp:category_nicename><wp:category_parent><![CDATA[]]></wp:category_parent><wp:cat_name><![CDATA[News &amp; Notes]]></wp:cat_name></wp:category>
  <wp:category><wp:term_id>4</wp:term_id><wp:category_nicename><![CDATA[releases]]></wp:category_nicename><wp:category_parent><![CDATA[news]]></wp:category_parent><wp:cat_name><![CDATA[Releases]]></wp:cat_name></wp:category>
  <wp:tag><wp:term_id>7</wp:term_id><wp:tag_slug><![CDATA[cms]]></wp:tag_slug><wp:tag_name><![CDATA[CMS]]></wp:tag_name></wp:tag>
  <item>
    <title>Hello again</title>
    <link>https://old.example.com/2024/05/hello-again/</link>
    <wp:post_date_gmt><![CDATA[2024-05-01 10:00:00]]></wp:post_date_gmt>
    <content:encoded><![CDATA[<!-- wp:paragraph --><p>Back with <strong>news</strong>.</p><!-- /wp:paragraph -->]]></content:encoded>
    <excerpt:encoded><![CDATA[<p>Short.</p>]]></excerpt:encoded>
    <wp:post_name><![CDATA[hello-again]]></wp:post_name>
    <wp:status><![CDATA[publish]]></wp:status>
    <wp:post_type><![CDATA[post]]></wp:post_type>
    <category domain="category" nicename="releases"><![CDATA[Releases]]></category>
    <category domain="post_tag" nicename="cms"><![CDATA[CMS]]></category>
  </item>
  <item>
    <title>About</title>
    <link>https://old.example.com/about/</link>
    <wp:post_date_gmt><![CDATA[2024-01-01 00:00:00]]></wp:post_date_gmt>
    <content:encoded><![CDATA[Just text.

Two paragraphs.]]></content:encoded>
    <wp:post_name><![CDATA[about]]></wp:post_name>
    <wp:status><![CDATA[draft]]></wp:status>
    <wp:post_type><![CDATA[page]]></wp:post_type>
    <wp:menu_order>2</wp:menu_order>
  </item>
  <item>
    <title>logo.png</title>
    <wp:post_type><![CDATA[attachment]]></wp:post_type>
    <wp:status><![CDATA[inherit]]></wp:status>
    <wp:attachment_url><![CDATA[https://old.example.com/wp-content/uploads/logo.png]]></wp:attachment_url>
  </item>
</channel>
</rss>`;

describe('WordPress import', () => {
  it('parses terms, items and their fields', () => {
    const data = parseWxr(WXR);
    expect(data.title).toBe('Old Blog');
    expect(data.categories).toEqual([{ slug: 'news', name: 'News & Notes', parent: null, description: '' }, { slug: 'releases', name: 'Releases', parent: 'news', description: '' }]);
    expect(data.tags).toEqual([{ slug: 'cms', name: 'CMS', parent: null, description: '' }]);
    expect(data.items.map(item => [item.type, item.slug, item.status])).toEqual([['post', 'hello-again', 'publish'], ['page', 'about', 'draft'], ['attachment', '', 'inherit']]);
    expect(data.items[0]).toMatchObject({ date: Date.UTC(2024, 4, 1, 10), categories: ['releases'], tags: ['cms'], link: 'https://old.example.com/2024/05/hello-again/' });
    expect(() => parseWxr('<html></html>')).toThrow(/WordPress export/);
  });

  it('creates terms (parents first), entries and redirects through the API, and reports the rest', async () => {
    const calls = [];
    const request = async (method, path, body) => {
      calls.push([method, path, body]);
      if (path === '/api/cms/collections') return { items: [{ name: 'posts', taxonomies: ['categories', 'tags'] }, { name: 'pages', taxonomies: [] }] };
      if (method === 'POST' && path.startsWith('/api/cms/terms/')) return { id: `${path.split('/')[4]}-${body.slug}` };
      if (path.startsWith('/api/cms/terms/categories?')) return { items: [{ id: 'cat-news', slug: 'news' }] };
      if (path.startsWith('/api/cms/terms/')) return { items: [] };
      if (method === 'POST' && path === '/api/cms/content/posts') return { item: { id: 'e1', url: '/posts/hello-again' } };
      if (method === 'POST' && path === '/api/cms/content/pages') return { item: { id: 'e2', url: '/about' } };
      if (method === 'POST' && path === '/api/cms/redirects') return { item: { id: 'r1' } };
      throw new Error(`unexpected ${method} ${path}`);
    };
    const report = await importWxr(parseWxr(WXR), request);
    expect(report).toMatchObject({ terms: 2, entries: 2, redirects: 1 });
    expect(report.skipped).toEqual(['1 media file(s): --no-media; the content links to the old site']);
    const posts = calls.filter(([method, path]) => method === 'POST' && path.startsWith('/api/cms/terms/'));
    expect(posts.map(([, path, body]) => [path, body.slug, body.parent])).toEqual([['/api/cms/terms/categories', 'releases', 'cat-news'], ['/api/cms/terms/tags', 'cms', undefined]]);
    const [, , post] = calls.find(([method, path]) => method === 'POST' && path === '/api/cms/content/posts');
    expect(post).toMatchObject({ title: 'Hello again', slug: 'hello-again', status: 'published', publishedAt: Date.UTC(2024, 4, 1, 10), categories: ['categories-releases'], tags: ['tags-cms'], excerpt: 'Short.' });
    expect(post.content).toEqual([{ _id: 'w1', type: 'core/richtext', data: { text: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Back with ' }, { type: 'text', text: 'news', marks: [{ type: 'bold' }] }, { type: 'text', text: '.' }] }] } } }]);
    const [, , page] = calls.find(([method, path]) => method === 'POST' && path === '/api/cms/content/pages');
    expect(page).toMatchObject({ title: 'About', status: 'draft', menuOrder: 2 });
    expect(page.publishedAt).toBeUndefined();
    expect(calls.find(([method, path]) => method === 'POST' && path === '/api/cms/redirects')[2]).toEqual({ source: '/2024/05/hello-again', target: '/posts/hello-again', status: 301, note: 'WordPress import' });
  });

  it('writes nothing on a dry run', async () => {
    const calls = [];
    const request = async (method, path) => {
      calls.push(method);
      if (path === '/api/cms/collections') return { items: [{ name: 'posts', taxonomies: ['categories', 'tags'] }, { name: 'pages' }] };
      return { items: [] };
    };
    const report = await importWxr(parseWxr(WXR), request, { dryRun: true });
    expect(report).toMatchObject({ dryRun: true, terms: 3, entries: 2 });
    expect(calls.filter(method => method !== 'GET')).toEqual([]);
  });

  const item = (fields) => `<item><title>${fields.title}</title><link>https://old.example.com/${fields.slug}/</link><wp:post_id>${fields.id}</wp:post_id><wp:post_name><![CDATA[${fields.slug}]]></wp:post_name>`
    + `<wp:status><![CDATA[publish]]></wp:status><wp:post_type><![CDATA[${fields.type ?? 'page'}]]></wp:post_type><wp:post_parent>${fields.parent ?? 0}</wp:post_parent>`
    + `<wp:post_password><![CDATA[${fields.password ?? ''}]]></wp:post_password><content:encoded><![CDATA[Private words.]]></content:encoded></item>`;
  const document = (...items) => WXR.replace(/<item>[\s\S]*<\/item>/, items.join('\n'));
  const api = (collections) => {
    const calls = [];
    let next = 0;
    const request = async (method, path, body) => {
      if (path === '/api/cms/collections') return { items: collections };
      if (method === 'GET') return { items: [] };
      calls.push([path, body]);
      if (path.startsWith('/api/cms/content/')) return { item: { id: `new-${++next}`, url: `/${body.slug}` } };
      return {};
    };
    return { calls, request };
  };
  function field(name) { return { name }; }

  it('keeps a protected entry\'s password, or keeps the entry unpublished where the collection has no password', async () => {
    const xml = document(item({ id: 5, title: 'Secret', slug: 'secret', type: 'post', password: 'open sesame' }));
    const withPassword = api([{ name: 'posts', taxonomies: [], fields: [field('title'), field('password')] }, { name: 'pages', fields: [] }]);
    await importWxr(parseWxr(xml), withPassword.request);
    expect(withPassword.calls.find(([path]) => path.startsWith('/api/cms/content/'))).toEqual(['/api/cms/content/posts', expect.objectContaining({ status: 'published', password: 'open sesame' })]);
    const without = api([{ name: 'posts', taxonomies: [], fields: [field('title')] }, { name: 'pages', fields: [] }]);
    const report = await importWxr(parseWxr(xml), without.request);
    expect(without.calls.find(([path]) => path.startsWith('/api/cms/content/'))[1]).toMatchObject({ status: 'draft' });
    expect(without.calls.find(([path]) => path.startsWith('/api/cms/content/'))[1]).not.toHaveProperty('password');
    expect(without.calls.some(([path]) => path === '/api/cms/redirects')).toBe(false);
    expect(report.skipped).toContain('post "Secret": password protected in WordPress, and posts has no password field; imported as a draft');
  });

  it('imports parents before their children and gives nested pages their parent', async () => {
    const xml = document(item({ id: 11, title: 'Team', slug: 'team', parent: 10 }), item({ id: 10, title: 'About', slug: 'about' }), item({ id: 12, title: 'Orphan', slug: 'orphan', parent: 99 }));
    const { calls, request } = api([{ name: 'posts', taxonomies: [], fields: [] }, { name: 'pages', hierarchical: true, fields: [field('title'), field('parent')] }]);
    const report = await importWxr(parseWxr(xml), request);
    const pages = calls.filter(([path]) => path === '/api/cms/content/pages').map(([, body]) => [body.slug, body.parent]);
    expect(pages).toEqual([['about', undefined], ['orphan', undefined], ['team', 'new-1']]);
    expect(report.skipped).toContain('parent of page "Orphan": WordPress item 99 was not imported into pages; the entry is at the top level');
    expect(parseWxr(xml).items[0]).toMatchObject({ id: '11', parent: '10' });
  });

  const comment = (id, text, { parent = 0, approved = 1, type = 'comment' } = {}) => `<wp:comment><wp:comment_id>${id}</wp:comment_id><wp:comment_author><![CDATA[Bo]]></wp:comment_author><wp:comment_author_email><![CDATA[bo@example.com]]></wp:comment_author_email>`
    + `<wp:comment_date_gmt><![CDATA[2024-05-02 08:00:00]]></wp:comment_date_gmt><wp:comment_content><![CDATA[${text}]]></wp:comment_content><wp:comment_approved><![CDATA[${approved}]]></wp:comment_approved><wp:comment_type><![CDATA[${type}]]></wp:comment_type><wp:comment_parent>${parent}</wp:comment_parent></wp:comment>`;
  const rich = document(
    item({ id: 20, title: 'With all', slug: 'with-all', type: 'post' }).replace('Private words.', '<!-- wp:image {"id":30} --><figure class="wp-block-image"><img src="https://old.example.com/wp-content/uploads/a-300x200.jpg" class="wp-image-30"/></figure><!-- /wp:image -->')
      .replace('</item>', `<dc:creator><![CDATA[ada]]></dc:creator><wp:comment_status>closed</wp:comment_status><wp:postmeta><wp:meta_key>_thumbnail_id</wp:meta_key><wp:meta_value><![CDATA[30]]></wp:meta_value></wp:postmeta><wp:postmeta><wp:meta_key>_yoast_wpseo_metadesc</wp:meta_key><wp:meta_value><![CDATA[Short words]]></wp:meta_value></wp:postmeta><wp:postmeta><wp:meta_key>_yoast_wpseo_title</wp:meta_key><wp:meta_value><![CDATA[%%title%% now]]></wp:meta_value></wp:postmeta>${comment(1, 'Nice &amp; <b>short</b>')}${comment(2, 'Thanks', { parent: 1, approved: 0 })}${comment(3, 'Buy', { approved: 'spam' })}${comment(4, 'Ping', { type: 'pingback' })}</item>`),
    `<item><title>a</title><wp:post_id>30</wp:post_id><wp:post_type><![CDATA[attachment]]></wp:post_type><wp:status><![CDATA[inherit]]></wp:status><wp:attachment_url><![CDATA[https://old.example.com/wp-content/uploads/a.jpg]]></wp:attachment_url><wp:postmeta><wp:meta_key>_wp_attachment_image_alt</wp:meta_key><wp:meta_value><![CDATA[A hill]]></wp:meta_value></wp:postmeta></item>`);
  const full = [{ name: 'posts', taxonomies: [], fields: ['title', 'featuredImage', 'commentsOpen', 'authors', 'seo'].map(field) }, { name: 'pages', fields: [] }];

  it('imports media, the featured image, the author, SEO text and comments', async () => {
    const { calls, request } = api(full);
    const uploads = [];
    const upload = async file => { uploads.push(file); return { id: 'm1', url: '/media/m1/a.jpg', contentType: 'image/jpeg' }; };
    const report = await importWxr(parseWxr(rich), async (method, path, body) => {
      if (path.startsWith('/api/cms/users?')) return { items: [{ id: 'u1', email: 'Ada@example.com' }] };
      if (path === '/api/cms/comments/import') { calls.push([path, body]); return { ids: Object.fromEntries(body.comments.map(entry => [entry.key, `c${entry.key}`])), errors: [] }; }
      return request(method, path, body);
    }, { upload });
    expect(uploads).toEqual([{ url: 'https://old.example.com/wp-content/uploads/a.jpg', title: 'a', alt: 'A hill', caption: '' }]);
    const [, post] = calls.find(([path]) => path === '/api/cms/content/posts');
    expect(post).toMatchObject({ featuredImage: 'm1', commentsOpen: false, authors: ['u1'], seo: { description: 'Short words' }, content: [{ type: 'core/image', data: { image: 'm1' } }] });
    expect(post.seo).not.toHaveProperty('title');
    const [, sent] = calls.find(([path]) => path === '/api/cms/comments/import');
    expect(sent).toEqual({ collection: 'posts', entry: 'new-1', comments: [
      { key: '1', parent: null, authorName: 'Bo', authorEmail: 'bo@example.com', authorUrl: '', content: 'Nice & short', status: 'approved', createdAt: Date.UTC(2024, 4, 2, 8) },
      { key: '2', parent: '1', authorName: 'Bo', authorEmail: 'bo@example.com', authorUrl: '', content: 'Thanks', status: 'pending', createdAt: Date.UTC(2024, 4, 2, 8) },
    ] });
    expect(report).toMatchObject({ media: 1, entries: 1, comments: 2, skipped: [] });
  });

  it('continues after a stop, without a second copy', async () => {
    const state = { media: {}, entries: {}, comments: {} };
    let uploads = 0;
    const upload = async () => ({ id: `m${++uploads}`, url: '/media/m1/a.jpg', contentType: 'image/jpeg' });
    const first = api(full);
    await importWxr(parseWxr(rich), async (method, path, body) => { if (path === '/api/cms/comments/import') throw new Error('gone'); return first.request(method, path, body); }, { upload, state });
    expect(state).toMatchObject({ media: { 30: { id: 'm1' } }, entries: { 20: 'new-1' }, comments: {} });
    const second = api(full);
    const report = await importWxr(parseWxr(rich), async (method, path, body) => path === '/api/cms/comments/import' ? (second.calls.push([path, body]), { ids: { 1: 'c1', 2: 'c2' } }) : second.request(method, path, body), { upload, state });
    expect(uploads).toBe(1);
    expect(second.calls.map(([path]) => path).filter(path => !path.startsWith('/api/cms/terms/'))).toEqual(['/api/cms/comments/import']);
    expect(report).toMatchObject({ entries: 0, comments: 2 });
    expect(state.comments).toEqual({ 20: { done: true } });
  });
});


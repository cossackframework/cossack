import { describe, expect, it } from 'vitest';
import { contentBlocks } from '../src/cms/wordpress-blocks.js';
import { CORE_BLOCKS, validateBlocks } from '../../cms/src/blocks.ts';

const files = new Map([[7, ['m7', 'image/jpeg', 'hill.jpg']], [8, ['m8', 'image/png', 'lake.png']], [9, ['m9', 'application/pdf', 'plan.pdf']], [10, ['m10', 'video/mp4', 'clip.mp4']]]
  .map(([id, [key, contentType, name]]) => [String(id), { id: key, contentType, url: `/media/${key}/${name}`, name }]));
const media = { byId: id => files.get(id), byUrl: url => [...files.values()].find(file => url?.endsWith(`/uploads/${file.name}`)) };
const types = new Map(CORE_BLOCKS.map(type => [type.name, type]));

function convert(html, options = {}) {
  const notes = [];
  const blocks = contentBlocks(html, { media, origin: 'old.example.com', note: text => notes.push(text), ...options });
  expect(validateBlocks(blocks, types).errors).toEqual({});
  return { blocks, notes };
}
/** The blocks as short text: the type, then its data or its text. */
const short = blocks => blocks.map(({ type, data, children, style }) => {
  const name = type.replace('core/', '');
  if (name === 'richtext') return data.text.content.map(brief);
  return [name, ...(Object.keys(data).length ? [data] : []), ...(style ? [{ style }] : []), ...(children ? [short(children)] : [])];
});
const brief = node => node.type === 'text' ? [node.text, ...(node.marks ?? []).map(mark => mark.attrs?.href ?? mark.type)].join('|')
  : `${node.type}${node.attrs?.level ?? ''}${node.attrs?.src ? `:${node.attrs.src}` : ''}(${(node.content ?? []).map(brief).join(',')})`;

describe('WordPress content', () => {
  it('puts text that follows text in one Rich text block, with its marks and links', () => {
    const { blocks, notes } = convert(`<!-- wp:heading {"level":3} --><h3 class="wp-block-heading">Hi</h3><!-- /wp:heading -->

<!-- wp:paragraph --><p>One <strong>two <em>three</em></strong> <a href="https://www.old.example.com/about/?a=1#b">us</a> <a href="javascript:alert(1)">bad</a><br>next</p><!-- /wp:paragraph -->

<!-- wp:list {"ordered":true} --><ol><!-- wp:list-item --><li>A<!-- wp:list --><ul><!-- wp:list-item --><li>B</li><!-- /wp:list-item --></ul><!-- /wp:list --></li><!-- /wp:list-item --></ol><!-- /wp:list -->

<!-- wp:quote --><blockquote class="wp-block-quote"><!-- wp:paragraph --><p>Q</p><!-- /wp:paragraph --><cite>Who</cite></blockquote><!-- /wp:quote -->

<!-- wp:table --><figure class="wp-block-table"><table><thead><tr><th>H</th></tr></thead><tbody><tr><td>C</td></tr></tbody></table></figure><!-- /wp:table -->`);
    expect(short(blocks)).toEqual([[
      'heading3(Hi)',
      'paragraph(One ,two |bold,three|bold|italic, ,us|/about/?a=1#b, bad,hardBreak(),next)',
      'orderedList(listItem(paragraph(A),bulletList(listItem(paragraph(B)))))',
      'blockquote(paragraph(Q),paragraph(Who|italic))',
      'table(tableRow(tableHeader(paragraph(H))),tableRow(tableCell(paragraph(C))))',
    ]]);
    expect(notes).toEqual([]);
  });

  it('makes blocks of images, galleries, files, players, code and buttons', () => {
    const { blocks, notes } = convert(`<!-- wp:image {"id":7,"align":"wide"} --><figure class="wp-block-image alignwide"><a href="https://shop.example.com/"><img src="https://old.example.com/wp-content/uploads/hill-300x200.jpg" alt="" class="wp-image-7"/></a><figcaption>A <b>hill</b></figcaption></figure><!-- /wp:image -->
<!-- wp:gallery {"linkTo":"none"} --><figure class="wp-block-gallery has-nested-images columns-2"><!-- wp:image {"id":7} --><figure class="wp-block-image"><img src="x" class="wp-image-7"/></figure><!-- /wp:image --><!-- wp:image {"id":8} --><figure class="wp-block-image"><img src="x" class="wp-image-8"/></figure><!-- /wp:image --></figure><!-- /wp:gallery -->
<!-- wp:file {"id":9,"href":"x"} --><div class="wp-block-file"><a href="x">The plan</a><a href="x" class="wp-block-file__button" download>Download</a></div><!-- /wp:file -->
<!-- wp:video {"id":10} --><figure class="wp-block-video"><video controls src="https://old.example.com/wp-content/uploads/clip.mp4"></video></figure><!-- /wp:video -->
<!-- wp:embed {"url":"https://youtu.be/abc","type":"video"} --><figure class="wp-block-embed"><div>https://youtu.be/abc</div></figure><!-- /wp:embed -->
<!-- wp:code --><pre class="wp-block-code"><code class="language-js">if (a &lt; b) {}</code></pre><!-- /wp:code -->
<!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button --><div class="wp-block-button"><a class="wp-block-button__link" href="/go">Go</a></div><!-- /wp:button --><!-- wp:button {"className":"is-style-outline"} --><div class="wp-block-button is-style-outline"><a href="/no">No</a></div><!-- /wp:button --></div><!-- /wp:buttons -->
<!-- wp:separator --><hr class="wp-block-separator"/><!-- /wp:separator --><!-- wp:spacer {"height":"20px"} --><div style="height:20px"></div><!-- /wp:spacer --><!-- wp:more --><!--more--><!-- /wp:more -->
<!-- wp:html --><marquee onclick="x">Old</marquee><!-- /wp:html -->`);
    expect(short(blocks)).toEqual([
      ['image', { image: 'm7', caption: 'A hill', link: 'https://shop.example.com/', align: 'wide' }],
      ['gallery', { images: ['m7', 'm8'], columns: 2 }],
      ['file', { file: 'm9', label: 'The plan' }],
      ['video', { video: 'm10' }],
      ['embed', { url: 'https://youtu.be/abc' }],
      ['code', { code: 'if (a < b) {}', language: 'js' }],
      ['group', { direction: 'row' }, [['button', { label: 'Go', url: '/go' }], ['button', { label: 'No', url: '/no', style: 'outline' }]]],
      ['divider'],
      ['spacer', { size: 'small' }],
      ['html', { html: '<marquee onclick="x">Old</marquee>' }],
    ]);
    expect(notes).toEqual([]);
  });

  it('keeps layouts, and flattens what has none', () => {
    const p = text => `<!-- wp:paragraph --><p>${text}</p><!-- /wp:paragraph -->`;
    const { blocks, notes } = convert(`<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column {"width":"66.66%"} --><div>${p('L')}</div><!-- /wp:column --><!-- wp:column {"width":"33.33%"} --><div>${p('R')}</div><!-- /wp:column --></div><!-- /wp:columns -->
<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group">${p('Flat')}</div><!-- /wp:group -->
<!-- wp:cover {"id":8,"dimRatio":30,"align":"full"} --><div class="wp-block-cover"><img class="wp-image-8" src="x"/><div>${p('Over')}</div></div><!-- /wp:cover -->
<!-- wp:media-text {"mediaId":7,"mediaWidth":25,"mediaPosition":"right"} --><div><figure><img src="x" class="wp-image-7"/></figure><div>${p('Side')}</div></div><!-- /wp:media-text -->
<!-- wp:details --><details><summary>More</summary>${p('Inside')}</details><!-- /wp:details -->
<!-- wp:block {"ref":55} /--><!-- wp:block {"ref":56} /-->
<!-- wp:acme/box {"a":"}"} --><div class="box">${p('Kept')}</div><!-- /wp:acme/box --><!-- wp:latest-posts /-->`, { patterns: new Map([['55', p('Shared')]]) });
    expect(short(blocks)).toEqual([
      ['columns', [['column', { span: 8 }, [['paragraph(L)']]], ['column', { span: 4 }, [['paragraph(R)']]]]],
      ['paragraph(Flat)'],
      ['group', { align: 'full', height: 'medium', valign: 'center' }, { style: { image: 'm8', overlay: '#000000', overlayOpacity: 30, text: '#ffffff' } }, [['paragraph(Over)']]],
      ['columns', [['column', { span: 9, verticalAlign: 'center' }, [['paragraph(Side)']]], ['column', { span: 3, verticalAlign: 'center' }, [['image', { image: 'm7' }]]]]],
      ['accordion', [['accordion-item', { label: 'More' }, [['paragraph(Inside)']]]]],
      ['paragraph(Shared)', 'paragraph(Kept)'],
    ]);
    expect(notes).toEqual(['the reusable block 56 is not in the export', 'the block "latest-posts" has no content of its own']);
  });

  it('reads the classic editor: blank lines, captions, galleries, embeds and shortcodes', () => {
    const { blocks, notes } = convert(`First line
second line

<a href="https://old.example.com/wp-content/uploads/hill.jpg"><img class="alignnone wp-image-7" src="https://old.example.com/wp-content/uploads/hill-300x200.jpg" alt="Hill" /></a>

[caption id="attachment_8" width="300"]<img class="wp-image-8" src="x" /> A lake[/caption]

<strong>Bold</strong> text <img src="http://cdn.example.net/x.gif" alt="x"> after

[gallery ids="7,8" columns="4"]

https://www.youtube.com/watch?v=abc

<pre>a

b</pre>

[contact-form id="3"]

A note [sic] stays.`);
    expect(short(blocks)).toEqual([
      ['paragraph(First line,hardBreak(),second line)'],
      ['image', { image: 'm7' }],
      ['image', { image: 'm8', caption: 'A lake' }],
      ['paragraph(Bold|bold, text)', 'image:https://cdn.example.net/x.gif()', 'paragraph(after)'],
      ['gallery', { images: ['m7', 'm8'], columns: 4 }],
      ['embed', { url: 'https://www.youtube.com/watch?v=abc' }],
      ['code', { code: 'a\n\nb' }],
      ['paragraph([contact-form id="3"])', 'paragraph(A note [sic] stays.)'],
    ]);
    expect(notes).toEqual(['the shortcode [contact-form] stays as text', 'the image https://cdn.example.net/x.gif stays on its server']);
  });

  it('keeps forms and scripts as HTML, and fits very long posts', () => {
    expect(short(convert('<p>A</p><form action="/x"><input name="q"></form><iframe src="https://maps.example.com/x"></iframe>').blocks)).toEqual([
      ['paragraph(A)'], ['html', { html: '<form action="/x"><input name="q"></form>' }], ['html', { html: '<iframe src="https://maps.example.com/x"></iframe>' }],
    ]);
    const long = convert(Array.from({ length: 300 }, (_, index) => `<p>Step ${index}</p><p><img class="wp-image-7" src="x"></p>`).join(''));
    expect(long.blocks).toHaveLength(1);
    expect(long.blocks[0].data.text.content).toHaveLength(600);
    expect(long.notes).toEqual(['it has more than 200 blocks, so its images and code are inside the text']);
    expect(contentBlocks('  ')).toEqual([]);
    const deep = '<!-- wp:group {"align":"full"} --><div>'.repeat(20) + '<p>Deep</p>' + '</div><!-- /wp:group -->'.repeat(20);
    expect(JSON.stringify(convert(deep).blocks)).toContain('Deep');
    expect(short(convert('<!-- wp:cover {"id":8} --><div class="wp-block-cover"><img class="wp-image-8" src="x"/><p>Old title</p></div><!-- /wp:cover --><!-- wp:acme/card --><div><h2>Card</h2><!-- wp:paragraph --><p>Body</p><!-- /wp:paragraph --></div><!-- /wp:acme/card -->').blocks)).toEqual([
      ['group', { height: 'medium', valign: 'center' }, { style: { image: 'm8', overlay: '#000000', overlayOpacity: 50, text: '#ffffff' } }, [['paragraph(Old title)']]],
      ['heading2(Card)', 'paragraph(Body)'],
    ]);
    expect(short(convert('<!-- wp:group --><div class="wp-block-group"><img class="wp-image-7" src="x"><!-- wp:paragraph --><p>Below</p><!-- /wp:paragraph --></div><!-- /wp:group -->').blocks)).toEqual([['image', { image: 'm7' }], ['paragraph(Below)']]);
  });
});

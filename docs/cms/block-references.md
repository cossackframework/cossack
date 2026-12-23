---
title: 'CMS Block References'
description: 'Put blocks and values inside text with {{ }}.'
---

# CMS Block References

A block reference puts a block inside text, like a shortcode in WordPress. A binding puts a value inside text. Both use `{{ }}`:

```text
{{ $.price }}                                              a value of the entry
{{ $site.title }}                                          a site setting
{{ $user.name }}                                           the signed-in user
{{ block core/button label="Buy" url="/cart" /}}           a block without a body
{{ block core/button label="Buy {{ $.title }}" url="/" /}} a value in an attribute
{{ block core/button url="/" }}Price is {{ $.price }}{{ /block }}
{{ block core/group }} …blocks and text… {{ /block }}      a container and its children
{{ pattern hero /}}                                        a synced pattern, by ID or title slug
\{{ … }}                                                   written as is
```

## Where they work

| Place | Bindings | Block references |
| --- | --- | --- |
| Text fields of blocks, widgets included (not code) | Yes | Only in Markdown fields, such as Paragraph |
| Markdown fields of an entry | Yes | Yes |
| Theme options | Yes | No |
| Rich text | Yes, except in code | No. Use the block button of the editor. |
| [Automations](/docs/cms/automations.md) | Yes | No |

## Bindings

| Scope | Values |
| --- | --- |
| `$` | The fields of the entry. Empty where the page shows no entry. |
| `$site` | `title`, `tagline`, `logo`, `icon`, `year` |
| `$user` | `name`. Empty for visitors. A shared cache does not store a signed-in user's page that uses it. |

Use dots to read objects and lists: `{{ $.specs.0.name }}`. Use `field#id` to read a block by its ID: `{{ $.content#hero.title }}`. You set the ID under Style → Advanced → Block ID.

Saving fails if a binding uses another scope, such as `{{ $page.title }}`.

## Block tags

- End a tag without a body with `/}}`. Close any other tag with `{{ /block }}`.
- Attribute values are quoted strings, numbers, `true` or `false`. A name without a value means `true`. Write `\"` for a quote inside a string.
- Attributes cannot hold lists or objects. Use children or a pattern.
- In a container, the body becomes the children, and loose text becomes a Paragraph. This is an error if the container does not allow paragraphs. For example, `core/columns` holds only `core/column`.
- In other blocks, the body fills one text field. For example, it is the `label` of `core/button`.

An unknown block, a missing required field or a wrong attribute is a validation error when you save. References nest up to 8 levels, and one text holds up to 200. A pattern inside a referenced pattern is left out.

## Blocks you can reference

| Body | Core blocks |
| --- | --- |
| Text | Paragraph, Heading, Quote, Quick answer, Notice, Icon list item, Testimonial |
| Label or name | Button, Stat, Pricing plan |
| Children | Group, Columns, Column, Grid |
| None | Image, Gallery, Video, Audio, File, Embed, Map, Card, Divider, Latest entries, Site logo, Navigation, Search, Language switcher, Breadcrumbs |

To allow references to your own block type, set `inline: true`. `body` names the string or text field that the body fills:

```json
{ "name": "acme/badge", "label": "Badge", "inline": true, "body": "text",
  "fields": { "text": { "kind": "string", "max": 40 }, "tone": { "kind": "enum", "values": ["info", "warning"] } } }
```

## In code

These functions come from `@cossackframework/cms`:

| Function | Result |
| --- | --- |
| `parseBlockText(text, types)` | The `parts` of the text and its `problems`. |
| `hasBlockReference(text)` | Whether the text has a reference. |
| `resolveBindings(text, { entry, site, user })` | The text with its values. |
| `bindingRefs(text)`, `bindingProblem(text)` | The bindings of the text, and the error for an unknown scope. |

A Markdown field with references arrives in a block renderer as `block.content.<field>`. Draw it with `helpers.content()`.

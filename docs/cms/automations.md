---
title: 'Automations'
description: 'Send an email when an entry is published, a form is submitted or a payment completes.'
---

# Automations

An automation sends an email when something happens on the site. Create one under Tools → Automations. You need the Manage settings permission. To send events to a URL, use a [webhook](/docs/cms/api.md#webhooks).

```text
Event:   form.submitted
To:      {{ $.values.email }}
Subject: Thanks for writing to {{ $site.title }}
Text:    We received your message and will answer soon.
```

## Events

| Event | When | Condition |
| --- | --- | --- |
| `entry.published` | An entry goes live. | `collection` |
| `entry.created`, `entry.updated`, `entry.deleted` | An entry changes. | `collection` |
| `form.submitted` | Someone submits a form. | `form`, the slug |
| `payment.completed` | A payment completes. | None |

## The email

An email has a recipient (up to ten addresses, separated by commas), a subject (up to 200 characters) and a text. All three can contain [bindings](/docs/cms/block-references.md):

| Binding | Values |
| --- | --- |
| `{{ $.… }}` for entries | `title`, `collection`, `collectionLabel`, `id`, `status`, `path`, `url`, `actor`, `record.<field>` |
| `{{ $.… }}` for forms | `form`, `formTitle`, `submission`, `values.<input>`, `origin` |
| `{{ $.… }}` for payments | `customerEmail`, `amount`, `currency`, `reference` and the other fields of the payment event |
| `{{ $site.… }}` | `title`, `tagline`, `logo`, `icon`, `year` |
| `{{ $user.… }}` | `name` and `email` of the person who acted. Empty for visitors and payments. |

An unknown path becomes empty text.

## Permissions and errors

An automation runs with the current permissions of the user who saved it or last switched it on. Fields that this user may not read are left out. If the user can no longer act, switch the automation on again with another account.

The list shows the number of runs, the last run and the last error. A temporary failure is retried. A missing mail sender or an empty recipient is recorded, but not retried.
